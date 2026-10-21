use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager};
use wait_timeout::ChildExt;

const MAX_SCENE_BYTES: usize = 16 * 1024 * 1024;
const RENDER_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderCapabilities {
    available: bool,
    adapter: Option<String>,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderResult {
    output_path: String,
    job_path: String,
}

fn candidate_paths(app: &AppHandle) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(resource) = app.path().resource_dir() {
        candidates.push(resource.join("render").join("formai-render-worker.exe"));
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("render")
            .join("formai-render-worker.exe"),
    );
    if let Some(path) = std::env::var_os("FORMAI_RENDER_WORKER") {
        candidates.push(PathBuf::from(path));
    }
    candidates
}

fn resolve_worker(app: &AppHandle) -> Option<PathBuf> {
    candidate_paths(app).into_iter().find(|path| path.is_file())
}

fn validate_scene(scene: &str) -> Result<Value, String> {
    if scene.len() > MAX_SCENE_BYTES {
        return Err("Render scene exceeds the 16 MiB limit".into());
    }
    let value: Value = serde_json::from_str(scene).map_err(|error| error.to_string())?;
    if value.get("schemaVersion").and_then(Value::as_u64) != Some(1) {
        return Err("Unsupported render scene schema".into());
    }
    let width = value
        .get("width")
        .and_then(Value::as_u64)
        .unwrap_or_default();
    let height = value
        .get("height")
        .and_then(Value::as_u64)
        .unwrap_or_default();
    if !(320..=8192).contains(&width) || !(240..=8192).contains(&height) {
        return Err("Render dimensions are outside the supported range".into());
    }
    let primitives = value
        .get("primitives")
        .and_then(Value::as_array)
        .ok_or("Render scene primitives are missing")?;
    if primitives.len() > 250_000 {
        return Err("Render scene exceeds the primitive limit".into());
    }
    Ok(value)
}

fn is_png(path: &Path) -> Result<bool, String> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    Ok(bytes.len() > 8 && bytes[..8] == [137, 80, 78, 71, 13, 10, 26, 10])
}

#[tauri::command]
pub fn render_capabilities(app: AppHandle) -> RenderCapabilities {
    match resolve_worker(&app) {
        Some(path) => RenderCapabilities {
            available: true,
            adapter: Some(path.to_string_lossy().into_owned()),
            message: "LuxCore/OIDN render adapter available".into(),
        },
        None => RenderCapabilities {
            available: false,
            adapter: None,
            message: "Install or stage formai-render-worker.exe with LuxCoreRender and OIDN".into(),
        },
    }
}

#[tauri::command]
pub fn render_scene(app: AppHandle, scene_json: String) -> Result<RenderResult, String> {
    let scene = validate_scene(&scene_json)?;
    let worker = resolve_worker(&app).ok_or(
        "Photoreal renderer unavailable. Stage formai-render-worker.exe with LuxCoreRender and OIDN.",
    )?;
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("renders");
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    let project_id = scene
        .get("projectId")
        .and_then(Value::as_str)
        .unwrap_or("project")
        .replace(
            |character: char| !character.is_ascii_alphanumeric() && character != '-',
            "_",
        );
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis();
    let job = root.join(format!("{project_id}-{stamp}"));
    fs::create_dir_all(&job).map_err(|error| error.to_string())?;
    let scene_path = job.join("scene.json");
    let output_path = job.join("render.png");
    fs::write(&scene_path, scene_json).map_err(|error| error.to_string())?;
    let mut child = Command::new(worker)
        .arg("--scene")
        .arg(&scene_path)
        .arg("--output")
        .arg(&output_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Unable to start render adapter: {error}"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Unable to capture render output")?;
    let stderr = child
        .stderr
        .take()
        .ok_or("Unable to capture render errors")?;
    let stdout_reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout
            .take(64 * 1024)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let stderr_reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        stderr
            .take(64 * 1024)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let status = match child
        .wait_timeout(RENDER_TIMEOUT)
        .map_err(|error| error.to_string())?
    {
        Some(status) => status,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stdout_reader.join();
            let _ = stderr_reader.join();
            return Err("Render timed out after 180 seconds".into());
        }
    };
    let _ = stdout_reader.join();
    let errors = stderr_reader
        .join()
        .map_err(|_| "Render error reader failed".to_string())?
        .map_err(|error| error.to_string())?;
    if !status.success() {
        return Err(format!(
            "Render adapter exited with {status}: {}",
            String::from_utf8_lossy(&errors).trim()
        ));
    }
    if !output_path.is_file() || !is_png(&output_path)? {
        return Err("Render adapter did not produce a valid PNG image".into());
    }
    Ok(RenderResult {
        output_path: output_path.to_string_lossy().into_owned(),
        job_path: job.to_string_lossy().into_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::validate_scene;

    #[test]
    fn validates_render_bounds() {
        assert!(
            validate_scene(r#"{"schemaVersion":1,"width":960,"height":540,"primitives":[]}"#)
                .is_ok()
        );
        assert!(
            validate_scene(r#"{"schemaVersion":1,"width":100,"height":100,"primitives":[]}"#)
                .is_err()
        );
    }
}
