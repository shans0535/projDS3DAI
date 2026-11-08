use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};
use wait_timeout::ChildExt;

const PROTOCOL: &str = "formai.dwg-adapter/1";
const MAX_OUTPUT_BYTES: u64 = 64 * 1024 * 1024;
const MAX_INPUT_BYTES: u64 = 512 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct DwgService {
    jobs: Mutex<HashMap<String, u32>>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdapterConfig {
    pub executable_path: String,
    pub enabled: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdapterStatus {
    available: bool,
    message: String,
    capabilities: Option<Value>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JobManifest<'a> {
    protocol: &'static str,
    job_id: &'a str,
    operation: &'static str,
    input_path: &'a str,
    output_path: &'a str,
    max_output_bytes: u64,
    timeout_ms: u64,
    input_sha256: String,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("dwg");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("adapter.json"))
}
fn jobs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("dwg-jobs");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}
fn load_config_inner(app: &AppHandle) -> Result<Option<AdapterConfig>, String> {
    let path = config_path(app)?;
    if !path.is_file() {
        return Ok(None);
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if bytes.len() > 16 * 1024 {
        return Err("DWG adapter configuration is oversized".into());
    }
    let config: AdapterConfig = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    validate_executable(&config.executable_path)?;
    Ok(Some(config))
}
fn validate_executable(path: &str) -> Result<PathBuf, String> {
    if path.trim().is_empty() || path.len() > 4096 || path.contains('\0') {
        return Err("DWG adapter executable path is invalid".into());
    }
    let result = PathBuf::from(path);
    if !result.is_absolute() || !result.is_file() {
        return Err("DWG adapter executable must be an existing absolute local file".into());
    }
    Ok(result)
}
fn canonical_file(path: &str, extension: &str) -> Result<PathBuf, String> {
    let source = PathBuf::from(path);
    if !source.is_absolute()
        || source
            .extension()
            .and_then(|v| v.to_str())
            .map(|v| !v.eq_ignore_ascii_case(extension))
            .unwrap_or(true)
    {
        return Err(format!("Expected an absolute local .{extension} path"));
    }
    let source = source
        .canonicalize()
        .map_err(|_| "Selected DWG file does not exist".to_string())?;
    let metadata = fs::metadata(&source).map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_INPUT_BYTES {
        return Err("DWG input is not a file or exceeds 512 MiB".into());
    }
    Ok(source)
}
fn sha256(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}
fn read_bounded(path: &Path) -> Result<Vec<u8>, String> {
    let metadata =
        fs::metadata(path).map_err(|_| "DWG adapter did not produce output".to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_OUTPUT_BYTES {
        return Err("DWG adapter output exceeds 64 MiB".into());
    }
    fs::read(path).map_err(|e| e.to_string())
}
fn validate_capabilities(value: &Value) -> Result<(), String> {
    if value.get("protocol").and_then(Value::as_str) != Some(PROTOCOL) {
        return Err("DWG adapter protocol is incompatible".into());
    }
    if value.pointer("/license/state").and_then(Value::as_str) != Some("licensed") {
        return Err("DWG adapter is absent or not licensed".into());
    }
    for key in ["providerId", "adapterVersion"] {
        if value
            .get(key)
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty() && v.len() <= 256)
            .is_none()
        {
            return Err(format!("DWG adapter {key} is invalid"));
        }
    }
    Ok(())
}
fn run_with_timeout(
    mut child: Child,
    timeout: Duration,
) -> Result<std::process::ExitStatus, String> {
    match child.wait_timeout(timeout).map_err(|e| e.to_string())? {
        Some(status) => Ok(status),
        None => {
            let _ = child.kill();
            let _ = child.wait();
            Err("DWG adapter timed out after 60 seconds".into())
        }
    }
}
fn query_capabilities(executable: &Path) -> Result<Value, String> {
    let output = executable.parent().unwrap_or(Path::new(".")).join(format!(
        ".formai-dwg-capabilities-{}.json",
        std::process::id()
    ));
    let _ = fs::remove_file(&output);
    let child = Command::new(executable)
        .arg("capabilities")
        .arg(&output)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Unable to start DWG adapter: {e}"))?;
    let status = run_with_timeout(child, Duration::from_secs(10))?;
    if !status.success() {
        return Err("DWG adapter capability request failed".into());
    }
    let bytes = read_bounded(&output)?;
    let _ = fs::remove_file(output);
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Invalid DWG adapter capabilities: {e}"))?;
    validate_capabilities(&value)?;
    Ok(value)
}
fn clean_job_id(value: &str) -> Result<&str, String> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("DWG job id is invalid".into());
    }
    Ok(value)
}
fn ensure_child(root: &Path, path: &Path) -> Result<(), String> {
    if path.parent() != Some(root) {
        return Err("DWG adapter output path escaped its job directory".into());
    }
    Ok(())
}

#[tauri::command]
pub fn load_dwg_adapter_config(app: AppHandle) -> Result<Option<AdapterConfig>, String> {
    load_config_inner(&app)
}
#[tauri::command]
pub fn save_dwg_adapter_config(app: AppHandle, config: AdapterConfig) -> Result<(), String> {
    validate_executable(&config.executable_path)?;
    let value = serde_json::to_vec_pretty(&config).map_err(|e| e.to_string())?;
    super::atomic_write(
        &config_path(&app)?,
        &String::from_utf8(value).map_err(|e| e.to_string())?,
        false,
    )
}
#[tauri::command]
pub fn dwg_capabilities(app: AppHandle) -> AdapterStatus {
    match load_config_inner(&app)
        .and_then(|config| {
            config
                .filter(|v| v.enabled)
                .ok_or_else(|| "No enabled DWG adapter is configured".into())
        })
        .and_then(|config| query_capabilities(&PathBuf::from(config.executable_path)))
    {
        Ok(capabilities) => AdapterStatus {
            available: true,
            message: "Licensed DWG adapter ready".into(),
            capabilities: Some(capabilities),
        },
        Err(message) => AdapterStatus {
            available: false,
            message,
            capabilities: None,
        },
    }
}
#[tauri::command]
pub fn import_dwg(
    app: AppHandle,
    service: State<'_, DwgService>,
    path: String,
    job_id: String,
) -> Result<Value, String> {
    clean_job_id(&job_id)?;
    let config = load_config_inner(&app)?
        .filter(|v| v.enabled)
        .ok_or("No enabled DWG adapter is configured")?;
    let executable = validate_executable(&config.executable_path)?;
    let capabilities = query_capabilities(&executable)?;
    let source = canonical_file(&path, "dwg")?;
    let root = jobs_dir(&app)?.join(&job_id);
    if root.exists() {
        fs::remove_dir_all(&root).map_err(|e| e.to_string())?;
    }
    fs::create_dir(&root).map_err(|e| e.to_string())?;
    let manifest_path = root.join("job.json");
    let output_path = root.join("result.json");
    ensure_child(&root, &manifest_path)?;
    ensure_child(&root, &output_path)?;
    let input_path = source.to_string_lossy();
    let output_text = output_path.to_string_lossy();
    let manifest = JobManifest {
        protocol: PROTOCOL,
        job_id: &job_id,
        operation: "import",
        input_path: &input_path,
        output_path: &output_text,
        max_output_bytes: MAX_OUTPUT_BYTES,
        timeout_ms: TIMEOUT.as_millis() as u64,
        input_sha256: sha256(&source)?,
    };
    fs::write(
        &manifest_path,
        serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let started = Instant::now();
    let mut child = Command::new(executable)
        .arg("run")
        .arg(&manifest_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Unable to start DWG adapter: {e}"))?;
    service
        .jobs
        .lock()
        .map_err(|_| "DWG job registry unavailable")?
        .insert(job_id.clone(), child.id());
    let result = match child.wait_timeout(TIMEOUT).map_err(|e| e.to_string())? {
        Some(status) if status.success() => {
            let bytes = read_bounded(&output_path)?;
            let mut value: Value = serde_json::from_slice(&bytes)
                .map_err(|e| format!("Invalid DWG adapter result: {e}"))?;
            if value.get("jobId").and_then(Value::as_str) != Some(&job_id) {
                Err("DWG adapter returned a stale result".into())
            } else if value.pointer("/provenance/providerId") != capabilities.get("providerId")
                || value.pointer("/provenance/adapterVersion") != capabilities.get("adapterVersion")
            {
                Err("DWG adapter result provenance is spoofed".into())
            } else {
                value["outputSha256"] = Value::String(format!("{:x}", Sha256::digest(&bytes)));
                value["provenance"]["durationMs"] =
                    Value::from(started.elapsed().as_millis() as u64);
                Ok(value)
            }
        }
        Some(_) => Err("DWG adapter import failed".into()),
        None => {
            let _ = child.kill();
            let _ = child.wait();
            Err("DWG adapter timed out after 60 seconds".into())
        }
    };
    service
        .jobs
        .lock()
        .map_err(|_| "DWG job registry unavailable")?
        .remove(&job_id);
    result
}
#[tauri::command]
pub fn cancel_dwg_job(service: State<'_, DwgService>, job_id: String) -> Result<(), String> {
    clean_job_id(&job_id)?;
    let pid = service
        .jobs
        .lock()
        .map_err(|_| "DWG job registry unavailable")?
        .get(&job_id)
        .copied()
        .ok_or("DWG job is not active")?;
    #[cfg(windows)]
    {
        Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    {
        Command::new("kill")
            .arg(pid.to_string())
            .status()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_paths_and_stale_ids() {
        assert!(clean_job_id("../x").is_err());
        assert!(canonical_file("relative.dwg", "dwg").is_err());
    }
    #[test]
    fn rejects_unlicensed_and_incompatible_capabilities() {
        assert!(validate_capabilities(&serde_json::json!({"protocol":PROTOCOL,"providerId":"fake","adapterVersion":"1","license":{"state":"unlicensed"}})).is_err());
        assert!(validate_capabilities(&serde_json::json!({"protocol":"other","providerId":"fake","adapterVersion":"1","license":{"state":"licensed"}})).is_err());
    }
    #[test]
    fn blocks_output_traversal() {
        let root = PathBuf::from("jobs").join("id");
        assert!(ensure_child(&root, &root.join("result.json")).is_ok());
        assert!(ensure_child(&root, &root.join("..").join("result.json")).is_err());
    }
}
