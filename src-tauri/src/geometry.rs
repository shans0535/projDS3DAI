use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager};
use wait_timeout::ChildExt;

const MAX_REQUEST_BYTES: usize = 64 * 1024;
const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const MAX_STDERR_BYTES: usize = 64 * 1024;
const WORKER_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeometryBox {
    pub origin: [f64; 3],
    pub size: [f64; 3],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeometryRequest {
    pub protocol_version: u32,
    pub operation: String,
    pub base: GeometryBox,
    pub cutter: GeometryBox,
    pub linear_deflection: f64,
    pub angular_deflection: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeometryTimings {
    pub boolean: f64,
    pub tessellation: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeometryStats {
    pub faces: usize,
    pub triangles: usize,
    pub volume: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeometryResponse {
    pub ok: bool,
    pub protocol_version: u32,
    pub kernel_version: String,
    pub timings_ms: GeometryTimings,
    pub positions: Vec<f64>,
    pub normals: Vec<f64>,
    pub indices: Vec<u32>,
    pub bounds: [f64; 6],
    pub stats: GeometryStats,
}

#[derive(Debug, Deserialize)]
struct WorkerErrorEnvelope {
    error: WorkerError,
}

#[derive(Debug, Deserialize)]
struct WorkerError {
    code: String,
    message: String,
}

fn finite(values: impl IntoIterator<Item = f64>) -> bool {
    values.into_iter().all(f64::is_finite)
}

fn validate_request(request: &GeometryRequest) -> Result<(), String> {
    if request.protocol_version != 1 {
        return Err("Geometry protocolVersion must be 1".into());
    }
    if request.operation != "boxCut" {
        return Err("Geometry operation must be boxCut".into());
    }
    for (name, geometry_box) in [("base", &request.base), ("cutter", &request.cutter)] {
        if !finite(geometry_box.origin) || !finite(geometry_box.size) {
            return Err(format!("Geometry {name} values must be finite"));
        }
        if geometry_box.size.iter().any(|dimension| *dimension <= 1e-7) {
            return Err(format!("Geometry {name} dimensions must be positive"));
        }
    }
    if !request.linear_deflection.is_finite()
        || !request.angular_deflection.is_finite()
        || request.linear_deflection <= 0.0
        || request.angular_deflection <= 0.0
    {
        return Err("Geometry deflections must be finite and positive".into());
    }
    Ok(())
}

fn validate_response(response: GeometryResponse) -> Result<GeometryResponse, String> {
    if !response.ok || response.protocol_version != 1 {
        return Err("Geometry worker returned an unsupported response".into());
    }
    if response.positions.is_empty()
        || !response.positions.len().is_multiple_of(3)
        || response.normals.len() != response.positions.len()
        || response.indices.is_empty()
        || !response.indices.len().is_multiple_of(3)
    {
        return Err("Geometry worker returned malformed mesh arrays".into());
    }
    if response.stats.triangles != response.indices.len() / 3
        || response.stats.faces == 0
        || !response.stats.volume.is_finite()
        || response.stats.volume <= 0.0
    {
        return Err("Geometry worker returned inconsistent mesh statistics".into());
    }
    if !finite(response.positions.iter().copied())
        || !finite(response.normals.iter().copied())
        || !finite(response.bounds)
        || !finite([
            response.timings_ms.boolean,
            response.timings_ms.tessellation,
        ])
    {
        return Err("Geometry worker returned non-finite values".into());
    }
    let vertex_count = response.positions.len() / 3;
    if response
        .indices
        .iter()
        .any(|index| *index as usize >= vertex_count)
    {
        return Err("Geometry worker returned an out-of-bounds index".into());
    }
    Ok(response)
}

fn worker_candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(
            resource_dir
                .join("geometry-occt")
                .join("formai-geometry-occt.exe"),
        );
    }
    if let Some(repository) = Path::new(env!("CARGO_MANIFEST_DIR")).parent() {
        candidates.push(
            repository
                .join("native")
                .join("geometry-occt")
                .join("build")
                .join("Release")
                .join("formai-geometry-occt.exe"),
        );
    }
    candidates
}

fn resolve_worker(app: &AppHandle) -> Result<PathBuf, String> {
    let candidates = worker_candidates(app);
    candidates
        .iter()
        .find(|path| path.is_file())
        .cloned()
        .ok_or_else(|| {
            format!(
                "OCCT geometry worker not found; checked {}",
                candidates
                    .iter()
                    .map(|path| path.display().to_string())
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        })
}

fn read_bounded<R: Read>(reader: R, limit: usize) -> std::io::Result<Vec<u8>> {
    let mut output = Vec::new();
    reader.take((limit + 1) as u64).read_to_end(&mut output)?;
    Ok(output)
}

fn execute_worker(worker: &Path, request: &GeometryRequest) -> Result<GeometryResponse, String> {
    validate_request(request)?;
    let payload = serde_json::to_vec(request).map_err(|error| error.to_string())?;
    if payload.len() > MAX_REQUEST_BYTES {
        return Err("Geometry request exceeds the size limit".into());
    }

    let mut child = Command::new(worker)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Unable to start OCCT geometry worker: {error}"))?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or("Geometry worker stdin unavailable")?;
    stdin
        .write_all(&payload)
        .and_then(|_| stdin.write_all(b"\n"))
        .map_err(|error| format!("Unable to write geometry request: {error}"))?;
    drop(stdin);

    let stdout = child
        .stdout
        .take()
        .ok_or("Geometry worker stdout unavailable")?;
    let stderr = child
        .stderr
        .take()
        .ok_or("Geometry worker stderr unavailable")?;
    let stdout_reader = thread::spawn(move || read_bounded(stdout, MAX_RESPONSE_BYTES));
    let stderr_reader = thread::spawn(move || read_bounded(stderr, MAX_STDERR_BYTES));

    let status = child
        .wait_timeout(WORKER_TIMEOUT)
        .map_err(|error| format!("Unable to wait for geometry worker: {error}"))?;
    let status = match status {
        Some(status) => status,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("OCCT geometry worker timed out after 10 seconds".into());
        }
    };
    let stdout = stdout_reader
        .join()
        .map_err(|_| "Geometry worker stdout reader panicked")?
        .map_err(|error| format!("Unable to read geometry response: {error}"))?;
    let stderr = stderr_reader
        .join()
        .map_err(|_| "Geometry worker stderr reader panicked")?
        .map_err(|error| format!("Unable to read geometry diagnostics: {error}"))?;
    if stdout.len() > MAX_RESPONSE_BYTES || stderr.len() > MAX_STDERR_BYTES {
        return Err("Geometry worker output exceeded its size limit".into());
    }

    if !status.success() {
        if let Ok(envelope) = serde_json::from_slice::<WorkerErrorEnvelope>(&stdout) {
            return Err(format!(
                "OCCT geometry error {}: {}",
                envelope.error.code, envelope.error.message
            ));
        }
        let diagnostics = String::from_utf8_lossy(&stderr);
        return Err(format!(
            "OCCT geometry worker exited with {status}: {}",
            diagnostics.trim()
        ));
    }
    let response: GeometryResponse = serde_json::from_slice(&stdout)
        .map_err(|error| format!("Invalid geometry worker response: {error}"))?;
    validate_response(response)
}

#[tauri::command]
pub async fn occt_box_cut(
    app: AppHandle,
    request: GeometryRequest,
) -> Result<GeometryResponse, String> {
    let worker = resolve_worker(&app)?;
    tauri::async_runtime::spawn_blocking(move || execute_worker(&worker, &request))
        .await
        .map_err(|error| format!("Geometry task failed: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_request() -> GeometryRequest {
        GeometryRequest {
            protocol_version: 1,
            operation: "boxCut".into(),
            base: GeometryBox {
                origin: [0.0, 0.0, 0.0],
                size: [4.0, 3.0, 2.0],
            },
            cutter: GeometryBox {
                origin: [1.0, 1.0, -0.5],
                size: [2.0, 1.0, 3.0],
            },
            linear_deflection: 0.004,
            angular_deflection: 0.35,
        }
    }

    #[test]
    fn validates_geometry_requests() {
        assert!(validate_request(&valid_request()).is_ok());
        let mut request = valid_request();
        request.base.size[1] = 0.0;
        assert!(validate_request(&request).is_err());
        let mut request = valid_request();
        request.cutter.origin[0] = f64::NAN;
        assert!(validate_request(&request).is_err());
    }

    #[test]
    fn executes_built_occt_worker_when_available() {
        let repository = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("repository root");
        let worker = repository
            .join("native")
            .join("geometry-occt")
            .join("build")
            .join("Release")
            .join("formai-geometry-occt.exe");
        if !worker.is_file() {
            eprintln!("skipping OCCT integration test; build the worker first");
            return;
        }
        let response = execute_worker(&worker, &valid_request()).expect("worker should respond");
        assert_eq!(response.kernel_version, "OCCT 8.0.1");
        assert_eq!(response.stats.volume, 20.0);
        assert_eq!(response.stats.triangles, response.indices.len() / 3);
    }

    #[test]
    fn validates_mesh_indices_and_statistics() {
        let response = GeometryResponse {
            ok: true,
            protocol_version: 1,
            kernel_version: "OCCT 8.0.1".into(),
            timings_ms: GeometryTimings {
                boolean: 1.0,
                tessellation: 1.0,
            },
            positions: vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0],
            normals: vec![0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0],
            indices: vec![0, 1, 2],
            bounds: [0.0, 0.0, 0.0, 1.0, 1.0, 0.0],
            stats: GeometryStats {
                faces: 1,
                triangles: 1,
                volume: 1.0,
            },
        };
        assert!(validate_response(response.clone()).is_ok());
        let mut invalid = response;
        invalid.indices[2] = 3;
        assert!(validate_response(invalid).is_err());
    }
}
