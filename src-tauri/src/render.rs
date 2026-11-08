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

use crate::runtime_integrity::{executable_overrides_allowed, verify_packaged_executable};

const MAX_SCENE_BYTES: usize = 32 * 1024 * 1024;
const MAX_PRIMITIVES: usize = 250_000;
const MAX_VERTICES_PER_MESH: usize = 1_000_000;
const MAX_INDICES_PER_MESH: usize = 3_000_000;
const MAX_SCENE_VERTICES: usize = 2_000_000;
const MAX_SCENE_INDICES: usize = 6_000_000;
const MAX_COORDINATE_MAGNITUDE: f64 = 1_000_000.0;
const MAX_UV_MAGNITUDE: f64 = 1_000_000.0;
const RENDER_TIMEOUT: Duration = Duration::from_secs(180);
const RENDER_PRESET_CATALOG: &str = include_str!("../../src/render-presets.json");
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
const IES_ASSETS: &[(&str, &str)] = &[(
    "formai-symmetric-downlight",
    "lighting/formai_symmetric_downlight.ies",
)];
const MAX_LIGHTS: usize = 4096;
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
    aov_paths: serde_json::Map<String, Value>,
    actual_backend: String,
    fallback_reason: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkerResult {
    actual_backend: String,
    fallback_reason: Option<String>,
    aov_paths: serde_json::Map<String, Value>,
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

#[derive(Clone)]
struct RenderWorker {
    path: PathBuf,
    packaged: bool,
}

impl RenderWorker {
    fn verify_before_launch(&self) -> Result<(), String> {
        if self.packaged {
            verify_packaged_executable(&self.path, "render/formai-render-worker.exe")
        } else if executable_overrides_allowed() {
            Ok(())
        } else {
            Err("Custom render executable overrides are disabled by release policy".into())
        }
    }
}

fn worker_candidates(app: &AppHandle) -> Vec<RenderWorker> {
    let mut candidates = Vec::new();
    if let Ok(resource) = app.path().resource_dir() {
        candidates.push(RenderWorker {
            path: resource.join("render").join("formai-render-worker.exe"),
            packaged: true,
        });
    }
    candidates.push(RenderWorker {
        path: PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("render")
            .join("formai-render-worker.exe"),
        packaged: true,
    });
    if executable_overrides_allowed()
        && let Some(path) = std::env::var_os("FORMAI_RENDER_WORKER")
    {
        candidates.push(RenderWorker {
            path: PathBuf::from(path),
            packaged: false,
        });
    }
    candidates
}

fn resolve_worker(app: &AppHandle) -> Option<RenderWorker> {
    worker_candidates(app)
        .into_iter()
        .find(|worker| worker.path.is_file())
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

fn bounded_number(
    object: &serde_json::Map<String, Value>,
    name: &str,
    minimum: f64,
    maximum: f64,
) -> Result<f64, String> {
    object
        .get(name)
        .and_then(Value::as_f64)
        .filter(|value| value.is_finite() && *value >= minimum && *value <= maximum)
        .ok_or_else(|| format!("Render material {name} is outside the supported range"))
}

fn bounded_color(object: &serde_json::Map<String, Value>, name: &str) -> Result<(), String> {
    let values = object
        .get(name)
        .and_then(Value::as_array)
        .filter(|values| values.len() == 3)
        .ok_or_else(|| format!("Render material {name} must contain three channels"))?;
    if values.iter().any(|value| {
        value
            .as_f64()
            .is_none_or(|channel| !channel.is_finite() || !(0.0..=1.0).contains(&channel))
    }) {
        return Err(format!(
            "Render material {name} contains an unsupported channel"
        ));
    }
    Ok(())
}

fn validate_asset_contract(value: &Value, schema: u64) -> Result<(), String> {
    let materials = value
        .get("materials")
        .and_then(Value::as_object)
        .ok_or("Render scene materials are missing")?;
    if materials.len() > 4096 {
        return Err("Render materials exceed the supported limit".into());
    }
    for (material_id, material) in materials {
        let object = material
            .as_object()
            .ok_or("Render material must be an object")?;
        if schema >= 5 {
            bounded_identifier(
                object.get("id").ok_or("Render material ID is missing")?,
                &format!("materials.{material_id}.id"),
            )?;
            bounded_color(object, "baseColor")?;
            bounded_color(object, "sheenColor")?;
            bounded_color(object, "emissiveColor")?;
            for name in [
                "roughness",
                "metallic",
                "normalStrength",
                "ambientOcclusionStrength",
                "opacity",
                "transmission",
                "clearcoat",
                "clearcoatRoughness",
                "sheen",
            ] {
                bounded_number(object, name, 0.0, 1.0)?;
            }
            bounded_number(object, "displacementScale", 0.0, 1.0)?;
            bounded_number(object, "ior", 1.0, 3.0)?;
            bounded_number(object, "emissiveIntensity", 0.0, 100_000.0)?;
            bounded_number(object, "densityKgM3", 1.0, 100_000.0)?;
            object
                .get("doubleSided")
                .and_then(Value::as_bool)
                .ok_or("Render material doubleSided must be boolean")?;
        }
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
        object
            .get("scaleMeters")
            .and_then(Value::as_f64)
            .filter(|value| value.is_finite() && (0.05..=100.0).contains(value))
            .ok_or("Render texture scale is outside the supported range")?;
        if schema >= 5 {
            object
                .get("rotation")
                .and_then(Value::as_f64)
                .filter(|value| {
                    value.is_finite()
                        && (-std::f64::consts::TAU..=std::f64::consts::TAU).contains(value)
                })
                .ok_or("Render texture rotation is outside the supported range")?;
            let offset = object
                .get("offset")
                .ok_or("Render texture offset is missing")?;
            finite_vec2(offset, "texture.offset")?;
            if !matches!(
                object.get("resolutionTier").and_then(Value::as_str),
                Some("1k" | "2k" | "4k")
            ) {
                return Err("Render texture resolution tier is unsupported".into());
            }
        }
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
            ("rotation", -std::f64::consts::TAU, std::f64::consts::TAU),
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

fn preset_catalog() -> Result<Value, String> {
    serde_json::from_str(RENDER_PRESET_CATALOG)
        .map_err(|error| format!("Bundled render preset catalog is invalid: {error}"))
}

fn catalog_bound(catalog: &Value, name: &str, edge: &str) -> Result<u64, String> {
    catalog
        .pointer(&format!("/bounds/{name}/{edge}"))
        .and_then(Value::as_u64)
        .ok_or_else(|| format!("Render preset catalog bound is missing: {name}.{edge}"))
}

fn validate_lights(value: &Value) -> Result<(), String> {
    let lights = value
        .get("lights")
        .and_then(Value::as_array)
        .ok_or("Render scene lights are missing")?;
    if lights.len() > MAX_LIGHTS {
        return Err("Render lights exceed the supported limit".into());
    }
    let mut ids = HashSet::new();
    for (index, light) in lights.iter().enumerate() {
        let object = light.as_object().ok_or("Render light must be an object")?;
        if object
            .keys()
            .any(|key| key.to_ascii_lowercase().contains("path"))
        {
            return Err("Render light asset paths may not be supplied by the client".into());
        }
        let id = bounded_identifier(
            object.get("id").ok_or("Render light ID is missing")?,
            &format!("lights[{index}].id"),
        )?;
        if !ids.insert(id) {
            return Err("Render light IDs must be unique".into());
        }
        let kind = object.get("kind").and_then(Value::as_str);
        if !matches!(kind, Some("point" | "spot" | "area")) {
            return Err("Render light kind is unsupported".into());
        }
        finite_vec3(
            object
                .get("position")
                .ok_or("Render light position is missing")?,
            "light.position",
        )?;
        finite_vec3(
            object
                .get("target")
                .ok_or("Render light target is missing")?,
            "light.target",
        )?;
        for (name, minimum, maximum) in [
            ("colorTemperature", 1_000.0, 20_000.0),
            ("luminousPower", 0.0, 10_000_000.0),
            ("efficacy", 1.0, 500.0),
            ("coneAngle", f64::EPSILON, std::f64::consts::PI),
            ("coneBlend", 0.0, 1.0),
            ("width", f64::EPSILON, 100.0),
            ("height", f64::EPSILON, 100.0),
        ] {
            object
                .get(name)
                .and_then(Value::as_f64)
                .filter(|number| number.is_finite() && *number >= minimum && *number <= maximum)
                .ok_or_else(|| format!("Render light {name} is outside the supported range"))?;
        }
        for name in ["enabled", "castShadow"] {
            object
                .get(name)
                .and_then(Value::as_bool)
                .ok_or_else(|| format!("Render light {name} must be boolean"))?;
        }
        if let Some(ies_id) = object.get("iesAssetId") {
            let ies_id = bounded_identifier(ies_id, &format!("lights[{index}].iesAssetId"))?;
            if !IES_ASSETS.iter().any(|(known, _)| *known == ies_id) {
                return Err(format!("Unknown render IES asset ID: {ies_id}"));
            }
        }
        if let Some(fixture_id) = object.get("fixtureId") {
            bounded_identifier(fixture_id, &format!("lights[{index}].fixtureId"))?;
        }
    }
    Ok(())
}

fn validate_renderer_contract(value: &Value, schema: u64) -> Result<(), String> {
    bounded_identifier(
        value
            .pointer("/session/id")
            .ok_or("Render session ID is missing")?,
        "session.id",
    )?;
    if value.pointer("/units/length").and_then(Value::as_str) != Some("meter")
        || value.pointer("/units/angle").and_then(Value::as_str) != Some("radian")
    {
        return Err("Render renderer-contract units must be meter and radian".into());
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
    if schema == 4 {
        let (expected_samples, expected_depth, expected_interval) = if quality == "preview" {
            (16, 6, 750)
        } else {
            (96, 10, 1500)
        };
        if preset.get("sampleLimit").and_then(Value::as_u64) != Some(expected_samples)
            || preset.get("maxPathDepth").and_then(Value::as_u64) != Some(expected_depth)
            || preset.get("denoise").and_then(Value::as_bool) != Some(true)
            || preset.get("progressiveIntervalMs").and_then(Value::as_u64)
                != Some(expected_interval)
        {
            return Err("Render preset does not match a supported renderer-neutral preset".into());
        }
    } else {
        let catalog = preset_catalog()?;
        if preset.get("catalogVersion").and_then(Value::as_u64)
            != catalog.get("schemaVersion").and_then(Value::as_u64)
            || catalog.pointer(&format!("/presets/{quality}")).is_none()
        {
            return Err("Render preset catalog version or ID is unsupported".into());
        }
        let settings = preset
            .get("settings")
            .and_then(Value::as_object)
            .ok_or("Render preset settings are missing")?;
        for name in [
            "width",
            "height",
            "sampleLimit",
            "maxPathDepth",
            "progressiveIntervalMs",
        ] {
            let number = settings
                .get(name)
                .and_then(Value::as_u64)
                .ok_or_else(|| format!("Render preset setting is invalid: {name}"))?;
            let minimum = catalog_bound(&catalog, name, "minimum")?;
            let maximum = catalog_bound(&catalog, name, "maximum")?;
            if !(minimum..=maximum).contains(&number) {
                return Err(format!(
                    "Render preset setting is outside the supported range: {name}"
                ));
            }
        }
        settings
            .get("denoise")
            .and_then(Value::as_bool)
            .ok_or("Render preset denoise setting is invalid")?;
        let backend = settings
            .get("backend")
            .and_then(Value::as_str)
            .ok_or("Render preset backend is missing")?;
        if !catalog
            .pointer("/bounds/backends")
            .and_then(Value::as_array)
            .is_some_and(|backends| backends.iter().any(|item| item.as_str() == Some(backend)))
        {
            return Err("Render preset backend is unsupported".into());
        }
        if settings.get("width") != value.get("width")
            || settings.get("height") != value.get("height")
        {
            return Err("Render preset dimensions must match scene dimensions".into());
        }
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
        return Err("Render scene exceeds the 32 MiB limit".into());
    }
    let value: Value = serde_json::from_str(scene).map_err(|error| error.to_string())?;
    let schema = value
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .ok_or("Render scene schemaVersion is missing")?;
    if !matches!(schema, 1..=5) {
        return Err("Unsupported render scene schema".into());
    }
    if schema >= 3 {
        validate_asset_contract(&value, schema)?;
    }
    if schema >= 4 {
        validate_renderer_contract(&value, schema)?;
    }
    if schema >= 5 {
        validate_lights(&value)?;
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
    if let Some(lights) = scene.get_mut("lights").and_then(Value::as_array_mut) {
        for light in lights {
            let Some(object) = light.as_object_mut() else {
                continue;
            };
            let Some(id) = object.get("iesAssetId").and_then(Value::as_str) else {
                continue;
            };
            let file = IES_ASSETS
                .iter()
                .find(|(known, _)| *known == id)
                .map(|(_, file)| *file)
                .ok_or_else(|| format!("Unknown render IES asset ID: {id}"))?;
            object.insert(
                "resolvedIesPath".into(),
                Value::String(resolved_asset(&root, file)?),
            );
        }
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

fn is_exr(path: &Path) -> Result<bool, String> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    Ok(bytes.len() > 4 && bytes[..4] == [0x76, 0x2f, 0x31, 0x01])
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
        Some(worker) => RenderCapabilities {
            available: true,
            adapter: Some(worker.path.to_string_lossy().into_owned()),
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
    if let Ok(mut active) = service.active_job.lock()
        && active.as_deref() == Some(job_id.as_str())
    {
        *active = None;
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
    let worker = resolve_worker(app).ok_or(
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
    let backend = scene
        .pointer("/preset/settings/backend")
        .and_then(Value::as_str)
        .unwrap_or("auto");
    worker.verify_before_launch()?;
    let mut child = Command::new(&worker.path)
        .arg("--scene")
        .arg(&scene_path)
        .arg("--output")
        .arg(&output_path)
        .arg("--backend")
        .arg(backend)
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
    let output = stdout_reader
        .join()
        .map_err(|_| "Render output reader failed".to_string())?
        .map_err(|error| error.to_string())?;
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
    let worker_result = String::from_utf8_lossy(&output)
        .lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .find(|event| event.get("type").and_then(Value::as_str) == Some("result"))
        .ok_or("Render adapter did not report execution metadata")?;
    let worker_result: WorkerResult = serde_json::from_value(worker_result)
        .map_err(|error| format!("Invalid render execution metadata: {error}"))?;
    if !matches!(worker_result.actual_backend.as_str(), "gpu" | "cpu") {
        return Err("Render adapter reported an unsupported backend".into());
    }
    let preset = scene
        .pointer("/preset/id")
        .or_else(|| scene.get("quality"))
        .and_then(Value::as_str)
        .unwrap_or("preview")
        .to_owned();
    let aovs: Vec<String> = scene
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
    let mut aov_paths = serde_json::Map::new();
    for aov in &aovs {
        let path = if aov == "beauty" {
            output_path.clone()
        } else {
            job.join("luxcore-job").join(format!("aov-{aov}.exr"))
        };
        let valid = if aov == "beauty" {
            is_png(&path)?
        } else {
            is_exr(&path)?
        };
        if !valid {
            return Err(format!("Render adapter did not produce a valid {aov} AOV"));
        }
        aov_paths.insert(
            aov.clone(),
            Value::String(path.to_string_lossy().into_owned()),
        );
    }
    if worker_result.aov_paths.len() != aov_paths.len() {
        return Err("Render adapter reported incomplete AOV metadata".into());
    }
    Ok(RenderResult {
        job_id,
        output_path: output_path.to_string_lossy().into_owned(),
        job_path: job.to_string_lossy().into_owned(),
        elapsed_ms: started.elapsed().as_millis(),
        renderer: "luxcore".into(),
        preset,
        aovs,
        aov_paths,
        actual_backend: worker_result.actual_backend,
        fallback_reason: worker_result.fallback_reason,
    })
}

#[cfg(test)]
mod tests {
    use super::{drain_bounded, validate_scene};
    use serde_json::{Value, json};

    fn schema_v5_scene() -> Value {
        json!({
            "schemaVersion": 5,
            "session": {"id": "session-1"},
            "quality": "preview",
            "units": {"length": "meter", "angle": "radian"},
            "colorManagement": {
                "workingSpace": "linear-srgb",
                "display": "srgb",
                "toneMapping": "reinhard",
                "exposure": 1.25
            },
            "preset": {
                "catalogVersion": 1,
                "id": "preview",
                "settings": {
                    "width": 1280,
                    "height": 720,
                    "sampleLimit": 48,
                    "maxPathDepth": 12,
                    "denoise": false,
                    "progressiveIntervalMs": 900,
                    "backend": "cpu"
                }
            },
            "aovs": ["beauty", "albedo", "normal", "depth"],
            "assetProvenance": {"policy": "packaged-trusted", "catalogVersion": 1},
            "width": 1280,
            "height": 720,
            "materials": {},
            "lights": [],
            "primitives": []
        })
    }

    fn validate_value(value: &Value) -> Result<Value, String> {
        validate_scene(&serde_json::to_string(value).expect("test scene should serialize"))
    }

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
    fn validates_custom_schema_v5_renderer_settings() {
        assert!(validate_value(&schema_v5_scene()).is_ok());
    }

    #[test]
    fn rejects_invalid_schema_v5_catalog_dimensions_and_bounds() {
        let mut invalid_catalog = schema_v5_scene();
        invalid_catalog["preset"]["catalogVersion"] = json!(2);
        assert!(validate_value(&invalid_catalog).is_err());

        let mut mismatched_dimensions = schema_v5_scene();
        mismatched_dimensions["preset"]["settings"]["width"] = json!(1279);
        assert!(validate_value(&mismatched_dimensions).is_err());

        for (setting, invalid_value) in [
            ("width", json!(319)),
            ("height", json!(8193)),
            ("sampleLimit", json!(0)),
            ("maxPathDepth", json!(65)),
            ("progressiveIntervalMs", json!(99)),
        ] {
            let mut scene = schema_v5_scene();
            scene["preset"]["settings"][setting] = invalid_value;
            assert!(
                validate_value(&scene).is_err(),
                "accepted invalid {setting}"
            );
        }

        let mut invalid_exposure = schema_v5_scene();
        invalid_exposure["colorManagement"]["exposure"] = json!(20.1);
        assert!(validate_value(&invalid_exposure).is_err());
    }

    #[test]
    fn rejects_invalid_schema_v5_backend_and_aovs() {
        let mut invalid_backend = schema_v5_scene();
        invalid_backend["preset"]["settings"]["backend"] = json!("network");
        assert!(validate_value(&invalid_backend).is_err());

        let mut unsupported_aov = schema_v5_scene();
        unsupported_aov["aovs"] = json!(["beauty", "object-id"]);
        assert!(validate_value(&unsupported_aov).is_err());

        let mut duplicate_aov = schema_v5_scene();
        duplicate_aov["aovs"] = json!(["beauty", "beauty"]);
        assert!(validate_value(&duplicate_aov).is_err());
    }

    #[test]
    fn validates_physical_lights_and_rejects_untrusted_ies_data() {
        let physical_light = json!({
            "id": "downlight-1",
            "kind": "spot",
            "position": [0, 3, 0],
            "target": [0, 0, 0],
            "colorTemperature": 3000,
            "luminousPower": 1200,
            "efficacy": 100,
            "coneAngle": 1.047,
            "coneBlend": 0.15,
            "width": 0.2,
            "height": 0.2,
            "enabled": true,
            "castShadow": true,
            "fixtureId": "fixture-1",
            "iesAssetId": "formai-symmetric-downlight"
        });
        let mut valid = schema_v5_scene();
        valid["lights"] = json!([physical_light]);
        assert!(validate_value(&valid).is_ok());

        let mut unknown_ies = valid.clone();
        unknown_ies["lights"][0]["iesAssetId"] = json!("unknown-ies");
        assert!(validate_value(&unknown_ies).is_err());

        let mut untrusted_path = valid.clone();
        untrusted_path["lights"][0]["resolvedIesPath"] = json!("C:\\untrusted\\fixture.ies");
        assert!(validate_value(&untrusted_path).is_err());

        let mut duplicate = valid.clone();
        duplicate["lights"] = json!([
            duplicate["lights"][0].clone(),
            duplicate["lights"][0].clone()
        ]);
        assert!(validate_value(&duplicate).is_err());

        let mut excessive_power = valid.clone();
        excessive_power["lights"][0]["luminousPower"] = json!(10_000_001);
        assert!(validate_value(&excessive_power).is_err());
    }

    #[test]
    fn validates_schema_v5_material_fields_and_texture_controls() {
        let mut scene = schema_v5_scene();
        scene["materials"] = json!({
            "plaster": {
                "id": "plaster",
                "label": "Warm plaster",
                "category": "finish",
                "baseColor": [0.7, 0.6, 0.5],
                "roughness": 0.8,
                "metallic": 0,
                "normalStrength": 1,
                "ambientOcclusionStrength": 1,
                "displacementScale": 0.01,
                "opacity": 1,
                "transmission": 0,
                "ior": 1.5,
                "clearcoat": 0,
                "clearcoatRoughness": 0.5,
                "sheen": 0,
                "sheenColor": [1, 1, 1],
                "emissiveColor": [0, 0, 0],
                "emissiveIntensity": 0,
                "doubleSided": false,
                "densityKgM3": 900,
                "textures": {
                    "id": "plaster",
                    "scaleMeters": 2,
                    "rotation": 0.5,
                    "offset": [0.1, -0.2],
                    "resolutionTier": "1k"
                }
            }
        });
        assert!(validate_value(&scene).is_ok());

        for (field, invalid) in [
            ("roughness", json!(1.1)),
            ("ior", json!(0.9)),
            ("emissiveIntensity", json!(100_001)),
        ] {
            let mut malformed = scene.clone();
            malformed["materials"]["plaster"][field] = invalid;
            assert!(
                validate_value(&malformed).is_err(),
                "accepted invalid {field}"
            );
        }
        let mut invalid_rotation = scene.clone();
        invalid_rotation["materials"]["plaster"]["textures"]["rotation"] = json!(7);
        assert!(validate_value(&invalid_rotation).is_err());
        let mut invalid_tier = scene.clone();
        invalid_tier["materials"]["plaster"]["textures"]["resolutionTier"] = json!("8k");
        assert!(validate_value(&invalid_tier).is_err());
    }

    #[test]
    fn rejects_client_supplied_schema_v5_asset_paths() {
        let mut material_path = schema_v5_scene();
        material_path["materials"] = json!({
            "plaster": {
                "textures": {
                    "id": "plaster",
                    "scaleMeters": 2,
                    "albedoPath": "C:\\untrusted\\albedo.jpg"
                }
            }
        });
        assert!(validate_value(&material_path).is_err());

        let mut environment_path = schema_v5_scene();
        environment_path["environment"] = json!({
            "image": {
                "id": "farm-field-puresky",
                "rotation": 0,
                "intensity": 1,
                "resolvedPath": "C:\\untrusted\\environment.hdr"
            }
        });
        assert!(validate_value(&environment_path).is_err());
    }

    #[test]
    fn drains_output_while_bounding_capture() {
        let source = vec![b'x'; 128 * 1024];
        let captured = drain_bounded(source.as_slice(), 64 * 1024).expect("output should drain");
        assert_eq!(captured.len(), 64 * 1024);
    }
}
