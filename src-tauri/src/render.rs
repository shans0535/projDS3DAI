use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};
use wait_timeout::ChildExt;

const MAX_SCENE_BYTES: usize = 16 * 1024 * 1024;
const RENDER_TIMEOUT: Duration = Duration::from_secs(180);
const RENDER_POLL: Duration = Duration::from_millis(100);

#[derive(Clone, Default)]
pub struct RenderService {
    cancelled: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
}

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
    job_id: String,
    output_path: String,
    job_path: String,
    elapsed_ms: u128,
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

fn drain_bounded(mut reader: impl Read, limit: usize) -> std::io::Result<Vec<u8>> {
    let mut captured = Vec::with_capacity(limit);
    let mut buffer = [0_u8; 8192];
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        let remaining = limit.saturating_sub(captured.len());
        captured.extend_from_slice(&buffer[..read.min(remaining)]);
    }
    Ok(captured)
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
pub fn cancel_render(service: State<'_, RenderService>) -> bool {
    if !service.running.load(Ordering::SeqCst) {
        return false;
    }
    service.cancelled.store(true, Ordering::SeqCst);
    true
}

#[tauri::command]
pub async fn render_scene(
    app: AppHandle,
    service: State<'_, RenderService>,
    scene_json: String,
) -> Result<RenderResult, String> {
    if service.running.swap(true, Ordering::SeqCst) {
        return Err("A render job is already running".into());
    }
    service.cancelled.store(false, Ordering::SeqCst);
    let worker_service = service.inner().clone();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        render_scene_inner(&app, &worker_service, scene_json)
    })
    .await
    .map_err(|error| format!("Render task failed: {error}"));
    service.running.store(false, Ordering::SeqCst);
    outcome?
}

fn render_scene_inner(
    app: &AppHandle,
    service: &RenderService,
    scene_json: String,
) -> Result<RenderResult, String> {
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
    let job_id = format!("{project_id}-{stamp}");
    let job = root.join(&job_id);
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
    let stdout_reader = thread::spawn(move || drain_bounded(stdout, 64 * 1024));
    let stderr_reader = thread::spawn(move || drain_bounded(stderr, 64 * 1024));
    let started = Instant::now();
    let status = loop {
        if service.cancelled.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stdout_reader.join();
            let _ = stderr_reader.join();
            return Err("Render cancelled".into());
        }
        if started.elapsed() >= RENDER_TIMEOUT {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stdout_reader.join();
            let _ = stderr_reader.join();
            return Err("Render timed out after 180 seconds".into());
        }
        if let Some(status) = child
            .wait_timeout(RENDER_POLL)
            .map_err(|error| error.to_string())?
        {
            break status;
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
        job_id,
        output_path: output_path.to_string_lossy().into_owned(),
        job_path: job.to_string_lossy().into_owned(),
        elapsed_ms: started.elapsed().as_millis(),
    })
}

#[cfg(test)]
mod tests {
    use super::{drain_bounded, validate_scene};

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

    #[test]
    fn drains_output_while_bounding_capture() {
        let source = vec![b'x'; 128 * 1024];
        let captured = drain_bounded(source.as_slice(), 64 * 1024).expect("output should drain");
        assert_eq!(captured.len(), 64 * 1024);
    }
}
