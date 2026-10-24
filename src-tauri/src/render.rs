use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State};
use wait_timeout::ChildExt;

const MAX_SCENE_BYTES: usize = 16 * 1024 * 1024;
const MAX_PRIMITIVES: usize = 250_000;
const MAX_VERTICES_PER_MESH: usize = 1_000_000;
const MAX_INDICES_PER_MESH: usize = 3_000_000;
const MAX_SCENE_VERTICES: usize = 2_000_000;
const MAX_SCENE_INDICES: usize = 6_000_000;
const MAX_COORDINATE_MAGNITUDE: f64 = 1_000_000.0;
const MAX_UV_MAGNITUDE: f64 = 1_000_000.0;
const RENDER_TIMEOUT: Duration = Duration::from_secs(180);
const MATERIAL_ASSETS: &[(&str, [&str; 3])] = &[
    (
        "plaster",
        [
            "plaster/albedo.jpg",
            "plaster/normal.jpg",
            "plaster/roughness.jpg",
        ],
    ),
    (
        "concrete",
        [
            "concrete/albedo.jpg",
            "concrete/normal.jpg",
            "concrete/roughness.jpg",
        ],
    ),
    (
        "timber",
        [
            "timber/albedo.jpg",
            "timber/normal.jpg",
            "timber/roughness.jpg",
        ],
    ),
    (
        "landscape",
        [
            "landscape/albedo.jpg",
            "landscape/normal.jpg",
            "landscape/roughness.jpg",
        ],
    ),
];
const ENVIRONMENT_ASSETS: &[(&str, &str)] = &[(
    "farm-field-puresky",
    "environment/farm_field_puresky_1k.hdr",
)];
const RENDER_POLL: Duration = Duration::from_millis(100);

#[derive(Clone, Default)]
pub struct RenderService {
    cancelled: Arc<AtomicBool>,
    active_job: Arc<Mutex<Option<String>>>,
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
    renderer: String,
    preset: String,
    aovs: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct RenderProgress {
    job_id: String,
    stage: String,
    progress: f64,
    message: String,
    image_path: Option<String>,
    sample_count: Option<u64>,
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

fn finite_vec3(value: &Value, path: &str) -> Result<(), String> {
    let values = value
        .as_array()
        .filter(|values| values.len() == 3)
        .ok_or_else(|| format!("Render {path} must contain three numbers"))?;
    if values.iter().any(|value| {
        value
            .as_f64()
            .is_none_or(|number| !number.is_finite() || number.abs() > MAX_COORDINATE_MAGNITUDE)
    }) {
        return Err(format!(
            "Render {path} contains a coordinate outside the supported range"
        ));
    }
    Ok(())
}

fn finite_vec2(value: &Value, path: &str) -> Result<(), String> {
    let values = value
        .as_array()
        .filter(|values| values.len() == 2)
        .ok_or_else(|| format!("Render {path} must contain two numbers"))?;
    if values.iter().any(|value| {
        value
            .as_f64()
            .is_none_or(|number| !number.is_finite() || number.abs() > MAX_UV_MAGNITUDE)
    }) {
        return Err(format!(
            "Render {path} contains a value outside the supported range"
        ));
    }
    Ok(())
}

fn validate_mesh(
    primitive: &Value,
    schema: u64,
    scene_vertices: &mut usize,
    scene_indices: &mut usize,
) -> Result<(), String> {
    let vertices = primitive
        .get("vertices")
        .and_then(Value::as_array)
        .filter(|vertices| (3..=MAX_VERTICES_PER_MESH).contains(&vertices.len()))
        .ok_or("Render mesh vertices are missing or exceed the per-mesh limit")?;
    for (index, vertex) in vertices.iter().enumerate() {
        finite_vec3(vertex, &format!("mesh.vertices[{index}]"))?;
    }
    let indices = primitive
        .get("indices")
        .and_then(Value::as_array)
        .filter(|indices| {
            !indices.is_empty() && indices.len() % 3 == 0 && indices.len() <= MAX_INDICES_PER_MESH
        })
        .ok_or("Render mesh indices must be a bounded triangle array")?;
    if indices.iter().any(|index| {
        index
            .as_u64()
            .is_none_or(|index| index as usize >= vertices.len())
    }) {
        return Err("Render mesh index is outside the vertex array".into());
    }
    if schema >= 3 {
        let uvs = primitive
            .get("uvs")
            .and_then(Value::as_array)
            .filter(|uvs| uvs.len() == vertices.len())
            .ok_or("Render schema v3 mesh UV count must match its vertices")?;
        for (index, uv) in uvs.iter().enumerate() {
            finite_vec2(uv, &format!("mesh.uvs[{index}]"))?;
        }
    }
    *scene_vertices = scene_vertices
        .checked_add(vertices.len())
        .filter(|count| *count <= MAX_SCENE_VERTICES)
        .ok_or("Aggregate render mesh vertices exceed the supported limit")?;
    *scene_indices = scene_indices
        .checked_add(indices.len())
        .filter(|count| *count <= MAX_SCENE_INDICES)
        .ok_or("Aggregate render mesh indices exceed the supported limit")?;
    Ok(())
}

fn validate_asset_contract(value: &Value) -> Result<(), String> {
    let materials = value
        .get("materials")
        .and_then(Value::as_object)
        .ok_or("Render scene materials are missing")?;
    if materials.len() > 4096 {
        return Err("Render materials exceed the supported limit".into());
    }
    for material in materials.values() {
        let Some(textures) = material.get("textures") else {
            continue;
        };
        let object = textures
            .as_object()
            .ok_or("Render material textures must be an object")?;
        if object
            .keys()
            .any(|key| key.to_ascii_lowercase().contains("path"))
        {
            return Err("Render asset paths may not be supplied by the client".into());
        }
        let id = object
            .get("id")
            .and_then(Value::as_str)
            .ok_or("Render texture ID is missing")?;
        if !MATERIAL_ASSETS.iter().any(|(known, _)| *known == id) {
            return Err(format!("Unknown render texture asset ID: {id}"));
        }
        let scale = object
            .get("scaleMeters")
            .and_then(Value::as_f64)
            .filter(|value| value.is_finite() && (0.05..=100.0).contains(value))
            .ok_or("Render texture scale is outside the supported range")?;
        let _ = scale;
    }
    if let Some(image) = value.pointer("/environment/image") {
        let object = image
            .as_object()
            .ok_or("Render environment image must be an object")?;
        if object
            .keys()
            .any(|key| key.to_ascii_lowercase().contains("path"))
        {
            return Err("Render environment paths may not be supplied by the client".into());
        }
        let id = object
            .get("id")
            .and_then(Value::as_str)
            .ok_or("Render environment ID is missing")?;
        if !ENVIRONMENT_ASSETS.iter().any(|(known, _)| *known == id) {
            return Err(format!("Unknown render environment asset ID: {id}"));
        }
        for (name, minimum, maximum) in [
            ("rotation", -6.283_185_307, 6.283_185_307),
            ("intensity", 0.0, 100.0),
        ] {
            object
                .get(name)
                .and_then(Value::as_f64)
                .filter(|value| value.is_finite() && *value >= minimum && *value <= maximum)
                .ok_or_else(|| {
                    format!("Render environment {name} is outside the supported range")
                })?;
        }
    }
    Ok(())
}

fn bounded_identifier(value: &Value, path: &str) -> Result<String, String> {
    let identifier = value
        .as_str()
        .filter(|text| !text.is_empty() && text.len() <= 128)
        .ok_or_else(|| format!("Render {path} must be a non-empty bounded identifier"))?;
    if identifier
        .chars()
        .any(|character| !character.is_ascii_alphanumeric() && character != '-' && character != '_')
    {
        return Err(format!("Render {path} contains unsupported characters"));
    }
    Ok(identifier.into())
}

fn validate_v4_contract(value: &Value) -> Result<(), String> {
    bounded_identifier(
        value
            .pointer("/session/id")
            .ok_or("Render session ID is missing")?,
        "session.id",
    )?;
    if value.pointer("/units/length").and_then(Value::as_str) != Some("meter")
        || value.pointer("/units/angle").and_then(Value::as_str) != Some("radian")
    {
        return Err("Render schema v4 units must be meter and radian".into());
    }
    if value
        .pointer("/colorManagement/workingSpace")
        .and_then(Value::as_str)
        != Some("linear-srgb")
        || value
            .pointer("/colorManagement/display")
            .and_then(Value::as_str)
            != Some("srgb")
        || value
            .pointer("/colorManagement/toneMapping")
            .and_then(Value::as_str)
            != Some("reinhard")
    {
        return Err("Unsupported render color-management contract".into());
    }
    value
        .pointer("/colorManagement/exposure")
        .and_then(Value::as_f64)
        .filter(|number| number.is_finite() && (-20.0..=20.0).contains(number))
        .ok_or("Render exposure is outside the supported range")?;
    let quality = value
        .get("quality")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let preset = value
        .get("preset")
        .and_then(Value::as_object)
        .ok_or("Render preset is missing")?;
    if preset.get("id").and_then(Value::as_str) != Some(quality)
        || !matches!(quality, "preview" | "final")
    {
        return Err("Render preset must match preview or final quality".into());
    }
    let (expected_samples, expected_depth, expected_interval) = if quality == "preview" {
        (16, 6, 750)
    } else {
        (96, 10, 1500)
    };
    if preset.get("sampleLimit").and_then(Value::as_u64) != Some(expected_samples)
        || preset.get("maxPathDepth").and_then(Value::as_u64) != Some(expected_depth)
        || preset.get("denoise").and_then(Value::as_bool) != Some(true)
        || preset.get("progressiveIntervalMs").and_then(Value::as_u64) != Some(expected_interval)
    {
        return Err("Render preset does not match a supported renderer-neutral preset".into());
    }
    let aovs = value
        .get("aovs")
        .and_then(Value::as_array)
        .ok_or("Render AOVs are missing")?;
    if aovs.is_empty() || aovs.len() > 4 {
        return Err("Render AOV list is outside the supported range".into());
    }
    let supported = HashSet::from(["beauty", "albedo", "normal", "depth"]);
    let mut seen = HashSet::new();
    for aov in aovs {
        let name = aov.as_str().ok_or("Render AOV must be a string")?;
        if !supported.contains(name) || !seen.insert(name) {
            return Err(format!("Unsupported or duplicate render AOV: {name}"));
        }
    }
    if !seen.contains("beauty") {
        return Err("Render AOVs must include beauty".into());
    }
    if value
        .pointer("/assetProvenance/policy")
        .and_then(Value::as_str)
        != Some("packaged-trusted")
        || value
            .pointer("/assetProvenance/catalogVersion")
            .and_then(Value::as_u64)
            != Some(1)
    {
        return Err("Unsupported render asset provenance contract".into());
    }
    Ok(())
}

fn validate_scene(scene: &str) -> Result<Value, String> {
    if scene.len() > MAX_SCENE_BYTES {
        return Err("Render scene exceeds the 16 MiB limit".into());
    }
    let value: Value = serde_json::from_str(scene).map_err(|error| error.to_string())?;
    let schema = value
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .ok_or("Render scene schemaVersion is missing")?;
    if !matches!(schema, 1 | 2 | 3 | 4) {
        return Err("Unsupported render scene schema".into());
    }
    if schema >= 3 {
        validate_asset_contract(&value)?;
    }
    if schema == 4 {
        validate_v4_contract(&value)?;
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
    if primitives.len() > MAX_PRIMITIVES {
        return Err("Render scene exceeds the primitive limit".into());
    }
    let mut scene_vertices = 0;
    let mut scene_indices = 0;
    for primitive in primitives {
        match primitive.get("kind").and_then(Value::as_str) {
            Some("box") => {
                finite_vec3(
                    primitive.get("size").ok_or("Render box size is missing")?,
                    "box.size",
                )?;
                finite_vec3(
                    primitive
                        .get("position")
                        .ok_or("Render box position is missing")?,
                    "box.position",
                )?;
            }
            Some("mesh") if schema >= 2 => {
                validate_mesh(primitive, schema, &mut scene_vertices, &mut scene_indices)?
            }
            Some("mesh") => return Err("Render schema v1 does not support mesh primitives".into()),
            _ => return Err("Render scene contains an unsupported primitive".into()),
        }
    }
    Ok(value)
}

fn visual_asset_roots(app: &AppHandle) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Ok(resource) = app.path().resource_dir() {
        roots.push(resource.join("visual"));
    }
    roots.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("public")
            .join("assets")
            .join("visual"),
    );
    roots
}

fn resolve_visual_root(app: &AppHandle) -> Result<PathBuf, String> {
    visual_asset_roots(app)
        .into_iter()
        .find_map(|root| root.canonicalize().ok().filter(|path| path.is_dir()))
        .ok_or("Packaged visual assets are unavailable".into())
}

fn resolved_asset(root: &Path, relative: &str) -> Result<String, String> {
    let path = root
        .join(relative)
        .canonicalize()
        .map_err(|_| format!("Packaged visual asset is missing: {relative}"))?;
    if !path.starts_with(root) || !path.is_file() {
        return Err(format!(
            "Packaged visual asset escaped its trusted root: {relative}"
        ));
    }
    Ok(path.to_string_lossy().into_owned())
}

fn resolve_scene_assets(app: &AppHandle, scene: &mut Value) -> Result<(), String> {
    if scene
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .is_none_or(|schema| schema < 3)
    {
        return Ok(());
    }
    let root = resolve_visual_root(app)?;
    let materials = scene
        .get_mut("materials")
        .and_then(Value::as_object_mut)
        .ok_or("Render scene materials are missing")?;
    for material in materials.values_mut() {
        let Some(textures) = material.get_mut("textures").and_then(Value::as_object_mut) else {
            continue;
        };
        let id = textures
            .get("id")
            .and_then(Value::as_str)
            .ok_or("Render texture ID is missing")?;
        let files = MATERIAL_ASSETS
            .iter()
            .find(|(known, _)| *known == id)
            .map(|(_, files)| files)
            .ok_or_else(|| format!("Unknown render texture asset ID: {id}"))?;
        textures.insert(
            "albedoPath".into(),
            Value::String(resolved_asset(&root, files[0])?),
        );
        textures.insert(
            "normalPath".into(),
            Value::String(resolved_asset(&root, files[1])?),
        );
        textures.insert(
            "roughnessPath".into(),
            Value::String(resolved_asset(&root, files[2])?),
        );
    }
    if let Some(image) = scene
        .pointer_mut("/environment/image")
        .and_then(Value::as_object_mut)
    {
        let id = image
            .get("id")
            .and_then(Value::as_str)
            .ok_or("Render environment ID is missing")?;
        let file = ENVIRONMENT_ASSETS
            .iter()
            .find(|(known, _)| *known == id)
            .map(|(_, file)| *file)
            .ok_or_else(|| format!("Unknown render environment asset ID: {id}"))?;
        image.insert(
            "resolvedPath".into(),
            Value::String(resolved_asset(&root, file)?),
        );
    }
    Ok(())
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
pub fn cancel_render(service: State<'_, RenderService>, job_id: String) -> bool {
    let active = service
        .active_job
        .lock()
        .ok()
        .and_then(|active| active.clone());
    if active.as_deref() != Some(job_id.as_str()) {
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
    let scene = validate_scene(&scene_json)?;
    let job_id = scene
        .pointer("/session/id")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .unwrap_or_else(|| {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis();
            format!("legacy-{stamp}")
        });
    {
        let mut active = service
            .active_job
            .lock()
            .map_err(|_| "Render service state is unavailable")?;
        if active.is_some() {
            return Err("A render job is already running".into());
        }
        *active = Some(job_id.clone());
    }
    service.cancelled.store(false, Ordering::SeqCst);
    let worker_service = service.inner().clone();
    let job_for_worker = job_id.clone();
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        render_scene_inner(&app, &worker_service, scene, job_for_worker)
    })
    .await
    .map_err(|error| format!("Render task failed: {error}"));
    if let Ok(mut active) = service.active_job.lock() {
        if active.as_deref() == Some(job_id.as_str()) {
            *active = None;
        }
    }
    outcome?
}

fn render_scene_inner(
    app: &AppHandle,
    service: &RenderService,
    mut scene: Value,
    job_id: String,
) -> Result<RenderResult, String> {
    resolve_scene_assets(app, &mut scene)?;
    let worker = resolve_worker(&app).ok_or(
        "Photoreal renderer unavailable. Stage formai-render-worker.exe with LuxCoreRender and OIDN.",
    )?;
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("renders");
    fs::create_dir_all(&root).map_err(|error| error.to_string())?;
    let job = root.join(&job_id);
    fs::create_dir_all(&job).map_err(|error| error.to_string())?;
    let scene_path = job.join("scene.json");
    let output_path = job.join("render.png");
    fs::write(
        &scene_path,
        serde_json::to_vec(&scene).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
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
    let progress_app = app.clone();
    let progress_job = job_id.clone();
    let stdout_reader = thread::spawn(move || {
        let mut captured = Vec::new();
        for line in BufReader::new(stdout).lines() {
            let line = line?;
            if captured.len() < 64 * 1024 {
                captured.extend_from_slice(line.as_bytes());
                captured.push(b'\n');
            }
            let Ok(mut progress) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if progress.get("type").and_then(Value::as_str) != Some("progress") {
                continue;
            }
            progress["jobId"] = Value::String(progress_job.clone());
            if let Ok(event) = serde_json::from_value::<RenderProgress>(progress) {
                let _ = progress_app.emit("render-progress", event);
            }
        }
        Ok::<_, std::io::Error>(captured)
    });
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
    let preset = scene
        .pointer("/preset/id")
        .or_else(|| scene.get("quality"))
        .and_then(Value::as_str)
        .unwrap_or("preview")
        .to_owned();
    let aovs = scene
        .get("aovs")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_else(|| vec!["beauty".into()]);
    Ok(RenderResult {
        job_id,
        output_path: output_path.to_string_lossy().into_owned(),
        job_path: job.to_string_lossy().into_owned(),
        elapsed_ms: started.elapsed().as_millis(),
        renderer: "luxcore".into(),
        preset,
        aovs,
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
    fn validates_schema_v2_meshes_and_rejects_invalid_indices() {
        let valid = r#"{
            "schemaVersion":2,"width":960,"height":540,
            "primitives":[{"kind":"mesh","vertices":[[0,0,0],[1,0,0],[0,1,0]],"indices":[0,1,2]}]
        }"#;
        assert!(validate_scene(valid).is_ok());
        let invalid = r#"{
            "schemaVersion":2,"width":960,"height":540,
            "primitives":[{"kind":"mesh","vertices":[[0,0,0],[1,0,0],[0,1,0]],"indices":[0,1,3]}]
        }"#;
        assert!(validate_scene(invalid).is_err());
    }

    #[test]
    fn rejects_malformed_and_out_of_range_schema_v2_meshes() {
        let malformed = r#"{
            "schemaVersion":2,"width":960,"height":540,
            "primitives":[{"kind":"mesh","vertices":[[0,0,0],[1,0,0]],"indices":[0,1,1]}]
        }"#;
        assert!(validate_scene(malformed).is_err());
        let fractional_index = r#"{
            "schemaVersion":2,"width":960,"height":540,
            "primitives":[{"kind":"mesh","vertices":[[0,0,0],[1,0,0],[0,1,0]],"indices":[0,1,1.5]}]
        }"#;
        assert!(validate_scene(fractional_index).is_err());
        let out_of_range_coordinate = r#"{
            "schemaVersion":2,"width":960,"height":540,
            "primitives":[{"kind":"mesh","vertices":[[1000001,0,0],[1,0,0],[0,1,0]],"indices":[0,1,2]}]
        }"#;
        assert!(validate_scene(out_of_range_coordinate).is_err());
    }

    #[test]
    fn rejects_meshes_in_schema_v1() {
        let scene = r#"{
            "schemaVersion":1,"width":960,"height":540,
            "primitives":[{"kind":"mesh","vertices":[[0,0,0],[1,0,0],[0,1,0]],"indices":[0,1,2]}]
        }"#;
        assert!(validate_scene(scene).is_err());
    }

    #[test]
    fn validates_schema_v4_contract_and_rejects_backend_specific_values() {
        let valid = r#"{
            "schemaVersion":4,"session":{"id":"session-1"},"quality":"preview",
            "units":{"length":"meter","angle":"radian"},
            "colorManagement":{"workingSpace":"linear-srgb","display":"srgb","toneMapping":"reinhard","exposure":0},
            "preset":{"id":"preview","sampleLimit":16,"maxPathDepth":6,"denoise":true,"progressiveIntervalMs":750},
            "aovs":["beauty","albedo","normal","depth"],
            "assetProvenance":{"policy":"packaged-trusted","catalogVersion":1},
            "width":960,"height":540,"materials":{},"primitives":[]
        }"#;
        assert!(validate_scene(valid).is_ok());
        let invalid = valid.replace("\"beauty\"", "\"RGB_IMAGEPIPELINE\"");
        assert!(validate_scene(&invalid).is_err());
        let missing_beauty = valid.replace("\"beauty\",", "");
        assert!(validate_scene(&missing_beauty).is_err());
    }

    #[test]
    fn drains_output_while_bounding_capture() {
        let source = vec![b'x'; 128 * 1024];
        let captured = drain_bounded(source.as_slice(), 64 * 1024).expect("output should drain");
        assert_eq!(captured.len(), 64 * 1024);
    }
}
