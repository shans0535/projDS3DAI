mod ai;
mod documentation_pdf;
mod dwg;
mod geometry;
mod render;
mod runtime_integrity;

use printpdf::{
    BuiltinFont, Line, LinePoint, Mm, Op, PdfDocument, PdfFontHandle, PdfPage, PdfSaveOptions,
    Point, Pt, TextItem,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};

const PROJECT_PATH_GRANT_TTL: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq)]
#[serde(rename_all = "snake_case")]
enum ProjectPathScope {
    Read,
    Write,
    ReadWrite,
}

impl ProjectPathScope {
    fn allows(self, requested: Self) -> bool {
        self == requested || self == Self::ReadWrite
    }
}

#[derive(Debug)]
struct ProjectPathGrant {
    path: PathBuf,
    scope: ProjectPathScope,
    expires_at: Instant,
}

#[derive(Default)]
struct ProjectPathAuthorizations {
    grants: Mutex<Vec<ProjectPathGrant>>,
    durable: Mutex<HashSet<(PathBuf, ProjectPathScope)>>,
}

impl ProjectPathAuthorizations {
    fn grant(&self, path: PathBuf, scope: ProjectPathScope, ttl: Duration) -> Result<(), String> {
        let mut grants = self
            .grants
            .lock()
            .map_err(|_| "Path grant state is unavailable")?;
        grants.retain(|grant| grant.expires_at > Instant::now());
        grants.push(ProjectPathGrant {
            path,
            scope,
            expires_at: Instant::now() + ttl,
        });
        Ok(())
    }

    fn authorize(&self, path: &Path, scope: ProjectPathScope) -> Result<ProjectPathScope, String> {
        if let Some((_, durable_scope)) = self
            .durable
            .lock()
            .map_err(|_| "Path authorization state is unavailable")?
            .iter()
            .find(|(durable_path, durable_scope)| {
                durable_path == path && durable_scope.allows(scope)
            })
        {
            return Ok(*durable_scope);
        }
        let now = Instant::now();
        let mut grants = self
            .grants
            .lock()
            .map_err(|_| "Path grant state is unavailable")?;
        grants.retain(|grant| grant.expires_at > now);
        let index = grants
            .iter()
            .position(|grant| grant.path == path && grant.scope.allows(scope))
            .ok_or("Project path has not been granted for this operation")?;
        Ok(grants.remove(index).scope)
    }

    fn remember(&self, path: PathBuf, scope: ProjectPathScope) -> Result<(), String> {
        self.durable
            .lock()
            .map_err(|_| "Path authorization state is unavailable")?
            .insert((path, scope));
        Ok(())
    }
}

fn canonical_project_path(path: &Path, scope: ProjectPathScope) -> Result<PathBuf, String> {
    if scope != ProjectPathScope::Write || path.exists() {
        let canonical = path.canonicalize().map_err(|error| error.to_string())?;
        if !canonical.is_file() {
            return Err("Project load path must be an existing file".into());
        }
        return Ok(canonical);
    }
    let file_name = path
        .file_name()
        .filter(|name| !name.is_empty())
        .ok_or("Project save path must include a filename")?;
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let canonical_parent = parent.canonicalize().map_err(|error| error.to_string())?;
    if !canonical_parent.is_dir() {
        return Err("Project save parent must be an existing directory".into());
    }
    Ok(canonical_parent.join(file_name))
}

#[tauri::command]
fn grant_project_path(
    authorizations: State<'_, ProjectPathAuthorizations>,
    path: String,
    scope: ProjectPathScope,
) -> Result<String, String> {
    let canonical = canonical_project_path(Path::new(&path), scope)?;
    authorizations.grant(canonical.clone(), scope, PROJECT_PATH_GRANT_TTL)?;
    Ok(canonical.to_string_lossy().into_owned())
}

fn projects_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("projects");
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory)
}

fn project_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(projects_dir(app)?.join("active.formai.json"))
}

fn recovery_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(projects_dir(app)?.join("recovery.formai.json"))
}

const MAX_PROJECT_BYTES: usize = 32 * 1024 * 1024;
const MAX_PROJECT_ITEMS: usize = 250_000;
const PROJECT_COLLECTIONS: &[&str] = &[
    "levels",
    "walls",
    "slabs",
    "roofs",
    "openings",
    "rooms",
    "stairs",
    "grids",
    "columns",
    "beams",
    "directSolids",
    "componentDefinitions",
    "componentInstances",
    "dimensions",
    "annotations",
    "roomTags",
    "sectionCallouts",
    "sheets",
];

fn required_string<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.trim().is_empty() && text.len() <= 1024)
        .ok_or_else(|| format!("Project {key} must be a non-empty bounded string"))
}

fn validate_project_json(project_json: &str, require_current: bool) -> Result<Value, String> {
    if project_json.len() > MAX_PROJECT_BYTES {
        return Err("Project exceeds the 32 MiB size limit".into());
    }
    let project: Value = serde_json::from_str(project_json).map_err(|error| error.to_string())?;
    let schema = project
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .filter(|version| matches!(version, 1..=3))
        .ok_or("Unsupported project schema version")?;
    if require_current && schema != 3 {
        return Err("Project writes require schema version 3".into());
    }
    required_string(&project, "id")?;
    required_string(&project, "name")?;
    if project.get("units").and_then(Value::as_str) != Some("metric") {
        return Err("Project units must be metric".into());
    }

    let mut total_items = 0usize;
    for key in PROJECT_COLLECTIONS {
        match project.get(*key).and_then(Value::as_array) {
            Some(items) => {
                total_items = total_items.saturating_add(items.len());
                if items.len() > MAX_PROJECT_ITEMS || total_items > MAX_PROJECT_ITEMS {
                    return Err("Project exceeds the supported entity limit".into());
                }
            }
            None if schema >= 2 => return Err(format!("Project collection {key} is missing")),
            None => {}
        }
    }

    if schema >= 2 {
        let levels = project["levels"].as_array().expect("validated collection");
        if levels.is_empty() {
            return Err("Project must contain at least one level".into());
        }
        let mut level_ids = HashSet::new();
        for level in levels {
            let id = required_string(level, "id")?;
            if !level_ids.insert(id) {
                return Err(format!("Project contains duplicate level id {id}"));
            }
            let elevation = level
                .get("elevation")
                .and_then(Value::as_f64)
                .filter(|number| number.is_finite() && number.abs() <= 1_000_000.0)
                .ok_or("Project level elevation is invalid")?;
            let _ = elevation;
        }
        let active_level = required_string(&project, "activeLevelId")?;
        if !level_ids.contains(active_level) {
            return Err("Project activeLevelId does not reference a level".into());
        }
        for key in PROJECT_COLLECTIONS
            .iter()
            .filter(|key| !matches!(**key, "levels" | "componentDefinitions" | "sheets"))
        {
            for entity in project[*key].as_array().expect("validated collection") {
                required_string(entity, "id")?;
                let level_id = required_string(entity, "levelId")?;
                if !level_ids.contains(level_id) {
                    return Err(format!("Project {key} entity references an unknown level"));
                }
            }
        }
        let wall_ids: HashSet<&str> = project["walls"]
            .as_array()
            .expect("validated collection")
            .iter()
            .filter_map(|wall| wall.get("id").and_then(Value::as_str))
            .collect();
        for opening in project["openings"]
            .as_array()
            .expect("validated collection")
        {
            let host = required_string(opening, "hostWallId")?;
            if !wall_ids.contains(host) {
                return Err("Project opening references an unknown host wall".into());
            }
        }
    }
    if schema == 3 {
        let visualization = project
            .get("visualization")
            .and_then(Value::as_object)
            .ok_or("Schema-v3 visualization settings are required")?;
        for key in [
            "cameras",
            "renderProfiles",
            "materialBindings",
            "lights",
            "assetInstances",
        ] {
            let items = visualization
                .get(key)
                .and_then(Value::as_array)
                .ok_or_else(|| format!("Visualization collection {key} is missing"))?;
            if items.len() > MAX_PROJECT_ITEMS {
                return Err(format!(
                    "Visualization collection {key} exceeds the entity limit"
                ));
            }
        }
        let cameras = visualization["cameras"]
            .as_array()
            .expect("validated visualization collection");
        if cameras.is_empty() {
            return Err("At least one visualization camera is required".into());
        }
        let active_camera = visualization
            .get("activeCameraId")
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
            .ok_or("Active visualization camera id is required")?;
        let mut camera_ids = HashSet::new();
        for camera in cameras {
            let id = required_string(camera, "id")?;
            if !camera_ids.insert(id) {
                return Err(format!("Duplicate visualization camera id {id}"));
            }
            let field_of_view = camera
                .get("fieldOfView")
                .and_then(Value::as_f64)
                .filter(|value| value.is_finite() && (5.0..=150.0).contains(value))
                .ok_or("Visualization camera field of view is invalid")?;
            let _ = field_of_view;
            for key in ["position", "target"] {
                let vector = camera
                    .get(key)
                    .and_then(Value::as_array)
                    .filter(|values| {
                        values.len() == 3
                            && values.iter().all(|value| {
                                value.as_f64().is_some_and(|number| number.is_finite())
                            })
                    })
                    .ok_or("Visualization camera vector is invalid")?;
                let _ = vector;
            }
        }
        if !camera_ids.contains(active_camera) {
            return Err("Active visualization camera does not exist".into());
        }
        let environment = visualization
            .get("environment")
            .and_then(Value::as_object)
            .ok_or("Visualization environment is required")?;
        environment
            .get("environmentAssetId")
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
            .ok_or("Visualization environment asset id is required")?;
        for key in [
            "rotation",
            "intensity",
            "sunIntensity",
            "skyIntensity",
            "exposure",
        ] {
            environment
                .get(key)
                .and_then(Value::as_f64)
                .filter(|value| value.is_finite())
                .ok_or_else(|| format!("Visualization environment {key} is invalid"))?;
        }
        environment
            .get("sunDirection")
            .and_then(Value::as_array)
            .filter(|values| {
                values.len() == 3
                    && values
                        .iter()
                        .all(|value| value.as_f64().is_some_and(|number| number.is_finite()))
            })
            .ok_or("Visualization sun direction is invalid")?;
        let profiles = visualization["renderProfiles"]
            .as_array()
            .expect("validated visualization collection");
        if profiles.is_empty() {
            return Err("At least one visualization render profile is required".into());
        }
        let active_profile = visualization
            .get("activeRenderProfileId")
            .and_then(Value::as_str)
            .filter(|value| !value.trim().is_empty())
            .ok_or("Active visualization render profile id is required")?;
        let mut profile_ids = HashSet::new();
        for profile in profiles {
            let id = required_string(profile, "id")?;
            if !profile_ids.insert(id) {
                return Err(format!("Duplicate visualization render profile id {id}"));
            }
            for key in [
                "width",
                "height",
                "sampleLimit",
                "maxPathDepth",
                "progressiveIntervalMs",
            ] {
                profile
                    .get(key)
                    .and_then(Value::as_u64)
                    .filter(|value| *value > 0)
                    .ok_or_else(|| format!("Visualization render profile {key} is invalid"))?;
            }
            profile
                .get("denoise")
                .and_then(Value::as_bool)
                .ok_or("Visualization render profile denoise setting is invalid")?;
            profile
                .get("backend")
                .and_then(Value::as_str)
                .filter(|value| matches!(*value, "auto" | "gpu" | "cpu"))
                .ok_or("Visualization render profile backend is invalid")?;
        }
        if !profile_ids.contains(active_profile) {
            return Err("Active visualization render profile does not exist".into());
        }
    }
    Ok(project)
}

fn backup_path(path: &Path, index: usize) -> PathBuf {
    PathBuf::from(format!("{}.bak{index}", path.to_string_lossy()))
}

fn rotate_backups(path: &Path) -> Result<(), String> {
    for index in (1..=3).rev() {
        let destination = backup_path(path, index);
        let source = if index == 1 {
            path.to_path_buf()
        } else {
            backup_path(path, index - 1)
        };
        if source.exists() {
            if destination.exists() {
                fs::remove_file(&destination).map_err(|error| error.to_string())?;
            }
            fs::copy(source, destination).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn atomic_write(path: &Path, contents: &str, keep_backups: bool) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    if keep_backups && path.exists() {
        rotate_backups(path)?;
    }
    let temporary = PathBuf::from(format!("{}.tmp", path.to_string_lossy()));
    fs::write(&temporary, contents).map_err(|error| error.to_string())?;
    if path.exists() {
        fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    fs::rename(&temporary, path).map_err(|error| error.to_string())
}

fn persist_project(app: &AppHandle, project_json: &str, path: &Path) -> Result<String, String> {
    validate_project_json(project_json, true)?;
    atomic_write(path, project_json, true)?;
    let recovery = recovery_path(app)?;
    if recovery.exists() {
        fs::remove_file(recovery).map_err(|error| error.to_string())?;
    }
    Ok(path.to_string_lossy().into_owned())
}

fn save_default_project(app: &AppHandle, project_json: &str) -> Result<String, String> {
    persist_project(app, project_json, &project_path(app)?)
}

#[tauri::command]
fn save_project(
    app: AppHandle,
    authorizations: State<'_, ProjectPathAuthorizations>,
    project_json: String,
    path: Option<String>,
) -> Result<String, String> {
    let Some(path) = path else {
        return save_default_project(&app, &project_json);
    };
    validate_project_json(&project_json, true)?;
    let path = canonical_project_path(Path::new(&path), ProjectPathScope::Write)?;
    let authorized_scope = authorizations.authorize(&path, ProjectPathScope::Write)?;
    let saved_path = persist_project(&app, &project_json, &path)?;
    authorizations.remember(path, authorized_scope)?;
    Ok(saved_path)
}

#[tauri::command]
fn autosave_project(app: AppHandle, project_json: String) -> Result<String, String> {
    validate_project_json(&project_json, true)?;
    let path = recovery_path(&app)?;
    atomic_write(&path, &project_json, false)?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
fn load_project(
    app: AppHandle,
    authorizations: State<'_, ProjectPathAuthorizations>,
    path: Option<String>,
) -> Result<Option<String>, String> {
    let custom_path = path.is_some();
    let path = match path {
        Some(path) => canonical_project_path(Path::new(&path), ProjectPathScope::Read)?,
        None => project_path(&app)?,
    };
    if !path.exists() {
        return Ok(None);
    }
    let authorized_scope = if custom_path {
        Some(authorizations.authorize(&path, ProjectPathScope::Read)?)
    } else {
        None
    };
    let contents = fs::read_to_string(&path).map_err(|error| error.to_string())?;
    validate_project_json(&contents, false)?;
    if let Some(scope) = authorized_scope {
        authorizations.remember(path, scope)?;
    }
    Ok(Some(contents))
}

#[tauri::command]
fn load_recovery(app: AppHandle) -> Result<Option<String>, String> {
    let path = recovery_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let contents = fs::read_to_string(path).map_err(|error| error.to_string())?;
    validate_project_json(&contents, false)?;
    Ok(Some(contents))
}

#[tauri::command]
fn discard_recovery(app: AppHandle) -> Result<(), String> {
    let path = recovery_path(&app)?;
    if path.exists() {
        fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BimCapabilities {
    available: bool,
    message: String,
}

fn bim_worker_paths() -> Result<(PathBuf, PathBuf, Vec<PathBuf>), String> {
    let repository = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or("Unable to locate repository root")?
        .to_path_buf();
    let bim_directory = repository.join("services").join("bim");
    let export_script = bim_directory.join("export_ifc.py");
    let import_script = bim_directory.join("import_ifc.py");
    let candidates = vec![
        repository.join(".venv").join("Scripts").join("python.exe"),
        PathBuf::from("python"),
    ];
    Ok((export_script, import_script, candidates))
}

fn resolve_bim_worker() -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let (export_script, import_script, candidates) = bim_worker_paths()?;
    if !export_script.is_file() || !import_script.is_file() {
        return Err("IFC service scripts are unavailable in this installation".into());
    }
    for python in candidates {
        let available = if python.is_absolute() && !python.is_file() {
            false
        } else {
            Command::new(&python)
                .args(["-c", "import ifcopenshell"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .is_ok_and(|status| status.success())
        };
        if available {
            return Ok((python, export_script, import_script));
        }
    }
    Err("IFC export requires Python with IfcOpenShell 0.8.4".into())
}

#[tauri::command]
fn bim_capabilities() -> BimCapabilities {
    match resolve_bim_worker() {
        Ok(_) => BimCapabilities {
            available: true,
            message: "IFC4 import and export available through IfcOpenShell".into(),
        },
        Err(message) => BimCapabilities {
            available: false,
            message,
        },
    }
}

#[tauri::command]
fn export_ifc(app: AppHandle, project_json: String) -> Result<String, String> {
    let (python, script, _) = resolve_bim_worker()?;
    let source = project_path(&app)?;
    save_default_project(&app, &project_json)?;
    let output = source.with_extension("ifc");
    let result = Command::new(python)
        .arg(script)
        .arg(&source)
        .arg(&output)
        .output()
        .map_err(|error| format!("Unable to start BIM worker: {error}"))?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr).trim().to_owned());
    }
    Ok(output.to_string_lossy().into_owned())
}

#[tauri::command]
fn import_ifc(path: String) -> Result<String, String> {
    let (python, _, script) = resolve_bim_worker()?;
    let source = PathBuf::from(path);
    if !source.is_file() {
        return Err("IFC file does not exist".into());
    }
    let output = source.with_extension("formai.import.json");
    let result = Command::new(python)
        .arg(script)
        .arg(&source)
        .arg(&output)
        .output()
        .map_err(|error| format!("Unable to start BIM worker: {error}"))?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr).trim().to_owned());
    }
    let contents = fs::read_to_string(&output).map_err(|error| error.to_string())?;
    validate_project_json(&contents, true)?;
    Ok(contents)
}

fn number(value: &Value, key: &str) -> f32 {
    value.get(key).and_then(Value::as_f64).unwrap_or_default() as f32
}

fn vector(value: &Value, key: &str) -> [f32; 3] {
    let items = value.get(key).and_then(Value::as_array);
    [
        items
            .and_then(|v| v.first())
            .and_then(Value::as_f64)
            .unwrap_or_default() as f32,
        items
            .and_then(|v| v.get(1))
            .and_then(Value::as_f64)
            .unwrap_or_default() as f32,
        items
            .and_then(|v| v.get(2))
            .and_then(Value::as_f64)
            .unwrap_or_default() as f32,
    ]
}

fn text_op(text: impl Into<String>, x: f32, y: f32, size: f32) -> Vec<Op> {
    vec![
        Op::StartTextSection,
        Op::SetTextCursor {
            pos: Point::new(Mm(x), Mm(y)),
        },
        Op::SetFont {
            font: PdfFontHandle::Builtin(BuiltinFont::Helvetica),
            size: Pt(size),
        },
        Op::ShowText {
            items: vec![TextItem::Text(text.into())],
        },
        Op::EndTextSection,
    ]
}

fn line_op(x1: f32, y1: f32, x2: f32, y2: f32) -> Op {
    Op::DrawLine {
        line: Line {
            points: vec![
                LinePoint {
                    p: Point::new(Mm(x1), Mm(y1)),
                    bezier: false,
                },
                LinePoint {
                    p: Point::new(Mm(x2), Mm(y2)),
                    bezier: false,
                },
            ],
            is_closed: false,
        },
    }
}

fn project_array<'a>(project: &'a Value, key: &str) -> &'a [Value] {
    project
        .get(key)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

#[allow(dead_code)]
fn create_pdf_legacy(project: &Value) -> Result<Vec<u8>, String> {
    let project_name = project
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("FORM AI Project");
    let default_sheet = serde_json::json!({
        "number": "A-101",
        "name": "Plans and sections",
        "revision": "00",
        "views": []
    });
    let sheet = project_array(project, "sheets")
        .first()
        .unwrap_or(&default_sheet);
    let sheet_name = sheet
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Plans and sections");
    let sheet_number = sheet
        .get("number")
        .and_then(Value::as_str)
        .unwrap_or("A-101");
    let revision = sheet
        .get("revision")
        .and_then(Value::as_str)
        .unwrap_or("00");
    let active_level = project
        .get("activeLevelId")
        .and_then(Value::as_str)
        .or_else(|| {
            project
                .get("level")
                .and_then(|v| v.get("id"))
                .and_then(Value::as_str)
        })
        .unwrap_or("level-ground");

    let mut ops = vec![
        Op::SetOutlineThickness { pt: Pt(0.7) },
        line_op(10.0, 10.0, 410.0, 10.0),
        line_op(410.0, 10.0, 410.0, 287.0),
        line_op(410.0, 287.0, 10.0, 287.0),
        line_op(10.0, 287.0, 10.0, 10.0),
        line_op(260.0, 10.0, 260.0, 45.0),
        line_op(260.0, 45.0, 410.0, 45.0),
        line_op(350.0, 10.0, 350.0, 45.0),
    ];
    ops.extend(text_op(project_name, 265.0, 34.0, 12.0));
    ops.extend(text_op(sheet_name, 265.0, 20.0, 9.0));
    ops.extend(text_op(sheet_number, 355.0, 29.0, 18.0));
    ops.extend(text_op(format!("REV {revision}"), 355.0, 17.0, 8.0));

    let views = project_array(sheet, "views");
    let default_view = serde_json::json!({
        "name": "Ground floor plan",
        "kind": "plan",
        "levelId": active_level,
        "scale": 100,
        "position": [20, 20],
        "size": [270, 220]
    });
    let view_list: Vec<&Value> = if views.is_empty() {
        vec![&default_view]
    } else {
        views.iter().collect()
    };
    for view in view_list {
        let level_id = view
            .get("levelId")
            .and_then(Value::as_str)
            .unwrap_or(active_level);
        let position = vector(view, "position");
        let size = vector(view, "size");
        let vx = if position[0] == 0.0 {
            20.0
        } else {
            position[0]
        };
        let vy_top = if position[1] == 0.0 {
            20.0
        } else {
            position[1]
        };
        let vw = if size[0] == 0.0 { 270.0 } else { size[0] };
        let vh = if size[1] == 0.0 { 220.0 } else { size[1] };
        let vy = 297.0 - vy_top - vh;
        ops.extend([
            line_op(vx, vy, vx + vw, vy),
            line_op(vx + vw, vy, vx + vw, vy + vh),
            line_op(vx + vw, vy + vh, vx, vy + vh),
            line_op(vx, vy + vh, vx, vy),
        ]);
        let view_name = view.get("name").and_then(Value::as_str).unwrap_or("Plan");
        let scale = view.get("scale").and_then(Value::as_u64).unwrap_or(100);
        ops.extend(text_op(view_name, vx + 3.0, vy + vh - 7.0, 8.0));
        ops.extend(text_op(format!("1:{scale}"), vx + vw - 20.0, vy + 4.0, 6.0));

        let on_level = |item: &&Value| {
            item.get("levelId")
                .and_then(Value::as_str)
                .unwrap_or(active_level)
                == level_id
        };
        let walls: Vec<&Value> = project_array(project, "walls")
            .iter()
            .filter(|wall| {
                wall.get("levelId")
                    .and_then(Value::as_str)
                    .unwrap_or(active_level)
                    == level_id
            })
            .collect();
        let grids: Vec<&Value> = project_array(project, "grids")
            .iter()
            .filter(on_level)
            .collect();
        let beams: Vec<&Value> = project_array(project, "beams")
            .iter()
            .filter(on_level)
            .collect();
        let columns: Vec<&Value> = project_array(project, "columns")
            .iter()
            .filter(on_level)
            .collect();
        let points: Vec<[f32; 3]> = walls
            .iter()
            .flat_map(|wall| [vector(wall, "start"), vector(wall, "end")])
            .chain(
                grids
                    .iter()
                    .flat_map(|grid| [vector(grid, "start"), vector(grid, "end")]),
            )
            .chain(
                beams
                    .iter()
                    .flat_map(|beam| [vector(beam, "start"), vector(beam, "end")]),
            )
            .chain(columns.iter().map(|column| vector(column, "position")))
            .collect();
        let min_x = points.iter().map(|p| p[0]).fold(-5.0, f32::min);
        let max_x = points.iter().map(|p| p[0]).fold(5.0, f32::max);
        let min_z = points.iter().map(|p| p[2]).fold(-5.0, f32::min);
        let max_z = points.iter().map(|p| p[2]).fold(5.0, f32::max);
        let factor =
            ((vw - 16.0) / (max_x - min_x).max(1.0)).min((vh - 22.0) / (max_z - min_z).max(1.0));
        let map = |point: [f32; 3]| {
            (
                vx + 8.0 + (point[0] - min_x) * factor,
                vy + 8.0 + (point[2] - min_z) * factor,
            )
        };
        ops.push(Op::SetOutlineThickness { pt: Pt(1.4) });
        for wall in walls {
            let (x1, y1) = map(vector(wall, "start"));
            let (x2, y2) = map(vector(wall, "end"));
            ops.push(line_op(x1, y1, x2, y2));
        }
        ops.push(Op::SetOutlineThickness { pt: Pt(0.35) });
        for grid in grids {
            let (x1, y1) = map(vector(grid, "start"));
            let (x2, y2) = map(vector(grid, "end"));
            ops.push(line_op(x1, y1, x2, y2));
            ops.extend(text_op(
                grid.get("name").and_then(Value::as_str).unwrap_or("Grid"),
                x1,
                y1 + 1.0,
                5.0,
            ));
        }
        ops.push(Op::SetOutlineThickness { pt: Pt(1.0) });
        for beam in beams {
            let (x1, y1) = map(vector(beam, "start"));
            let (x2, y2) = map(vector(beam, "end"));
            ops.push(line_op(x1, y1, x2, y2));
        }
        for column in columns {
            let position = vector(column, "position");
            let width = number(column, "width") / 2.0;
            let depth = number(column, "depth") / 2.0;
            let (x1, y1) = map([position[0] - width, 0.0, position[2] - depth]);
            let (x2, y2) = map([position[0] + width, 0.0, position[2] + depth]);
            ops.extend([
                line_op(x1, y1, x2, y1),
                line_op(x2, y1, x2, y2),
                line_op(x2, y2, x1, y2),
                line_op(x1, y2, x1, y1),
            ]);
        }
        ops.push(Op::SetOutlineThickness { pt: Pt(0.55) });
        for dimension in project_array(project, "dimensions").iter().filter(|item| {
            item.get("levelId")
                .and_then(Value::as_str)
                .unwrap_or(active_level)
                == level_id
        }) {
            let start = vector(dimension, "start");
            let end = vector(dimension, "end");
            let length = ((end[0] - start[0]).powi(2) + (end[2] - start[2]).powi(2)).sqrt();
            let (x1, y1) = map(start);
            let (x2, y2) = map(end);
            let model_length = length.max(0.001);
            let nx = -(end[2] - start[2]) / model_length;
            let ny = (end[0] - start[0]) / model_length;
            let offset = number(dimension, "offset") * factor;
            ops.extend([
                line_op(x1, y1, x1 + nx * offset, y1 + ny * offset),
                line_op(x2, y2, x2 + nx * offset, y2 + ny * offset),
                line_op(
                    x1 + nx * offset,
                    y1 + ny * offset,
                    x2 + nx * offset,
                    y2 + ny * offset,
                ),
            ]);
            ops.extend(text_op(
                format!("{length:.2} m"),
                (x1 + x2) / 2.0 + nx * offset,
                (y1 + y2) / 2.0 + ny * offset + 1.0,
                6.0,
            ));
        }
        for annotation in project_array(project, "annotations").iter().filter(|item| {
            item.get("levelId")
                .and_then(Value::as_str)
                .unwrap_or(active_level)
                == level_id
        }) {
            let (x, y) = map(vector(annotation, "position"));
            let text = annotation
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("Note");
            ops.extend(text_op(text, x, y, 7.0));
        }
        for tag in project_array(project, "roomTags").iter().filter(|item| {
            item.get("levelId")
                .and_then(Value::as_str)
                .unwrap_or(active_level)
                == level_id
        }) {
            let room_id = tag
                .get("roomId")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if let Some(room) = project_array(project, "rooms")
                .iter()
                .find(|room| room.get("id").and_then(Value::as_str) == Some(room_id))
            {
                let (x, y) = map(vector(tag, "position"));
                let room_name = room.get("name").and_then(Value::as_str).unwrap_or("Room");
                let area = room.get("area").and_then(Value::as_f64).unwrap_or_default();
                ops.extend(text_op(format!("{room_name} {area:.1} m2"), x, y, 6.0));
            }
        }
        for callout in project_array(project, "sectionCallouts")
            .iter()
            .filter(|item| {
                item.get("levelId")
                    .and_then(Value::as_str)
                    .unwrap_or(active_level)
                    == level_id
            })
        {
            let (x1, y1) = map(vector(callout, "start"));
            let (x2, y2) = map(vector(callout, "end"));
            ops.push(line_op(x1, y1, x2, y2));
            ops.extend(text_op(
                callout
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("Section"),
                x1,
                y1 + 2.0,
                7.0,
            ));
        }
    }

    let mut document = PdfDocument::new(project_name);
    let page = PdfPage::new(Mm(420.0), Mm(297.0), ops);
    Ok(document
        .with_pages(vec![page])
        .save(&PdfSaveOptions::default(), &mut Vec::new()))
}

#[tauri::command]
fn export_pdf(app: AppHandle, project_json: String) -> Result<String, String> {
    let project: Value = serde_json::from_str(&project_json).map_err(|error| error.to_string())?;
    let source = project_path(&app)?;
    save_default_project(&app, &project_json)?;
    let output = source.with_extension("pdf");
    fs::write(&output, documentation_pdf::create_pdf(&project)?)
        .map_err(|error| error.to_string())?;
    Ok(output.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let worker = geometry::resolve_worker(app.handle());
            if let Err(error) = &worker {
                eprintln!("{error}");
            }
            app.manage(ProjectPathAuthorizations::default());
            app.manage(geometry::GeometryService::new(worker.ok()));
            app.manage(render::RenderService::default());
            app.manage(dwg::DwgService::default());
            app.manage(ai::AiService::new().map_err(std::io::Error::other)?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            grant_project_path,
            save_project,
            autosave_project,
            load_project,
            load_recovery,
            discard_recovery,
            bim_capabilities,
            export_ifc,
            import_ifc,
            export_pdf,
            dwg::load_dwg_adapter_config,
            dwg::save_dwg_adapter_config,
            dwg::dwg_capabilities,
            dwg::import_dwg,
            dwg::cancel_dwg_job,
            geometry::geometry_capabilities,
            geometry::geometry_request,
            render::render_capabilities,
            render::render_scene,
            render::cancel_render,
            ai::ai_capabilities,
            ai::load_ai_settings,
            ai::save_ai_settings,
            ai::set_ai_credential,
            ai::delete_ai_credential,
            ai::install_ai_model,
            ai::import_ai_model,
            ai::remove_ai_model,
            ai::propose_ai_transaction,
            ai::cancel_ai_request
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{
        MAX_PROJECT_BYTES, ProjectPathAuthorizations, ProjectPathScope, canonical_project_path,
        documentation_pdf::create_pdf, validate_project_json,
    };
    use std::{fs, path::PathBuf, time::Duration};

    fn test_directory(name: &str) -> PathBuf {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("formai-path-grants-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn valid_project() -> serde_json::Value {
        serde_json::json!({
            "schemaVersion": 3,
            "id": "project-1",
            "name": "Validation test",
            "units": "metric",
            "level": { "id": "ground", "name": "Ground", "elevation": 0 },
            "levels": [{ "id": "ground", "name": "Ground", "elevation": 0 }],
            "activeLevelId": "ground",
            "walls": [], "slabs": [], "roofs": [], "openings": [], "rooms": [],
            "stairs": [], "grids": [], "columns": [], "beams": [], "directSolids": [],
            "componentDefinitions": [], "componentInstances": [], "dimensions": [],
            "annotations": [], "roomTags": [], "sectionCallouts": [], "sheets": [],
            "visualization": {
                "activeCameraId": "camera-default",
                "cameras": [{
                    "id": "camera-default", "name": "Default perspective",
                    "position": [12.5, 7.4, 14.5], "target": [0, 2.45, 0.15],
                    "fieldOfView": 44
                }],
                "environment": {
                    "environmentAssetId": "farm-field-puresky", "rotation": 1.068,
                    "intensity": 0.85, "sunDirection": [-0.52, -0.78, -0.34],
                    "sunIntensity": 2.2, "skyIntensity": 0.85, "exposure": 0
                },
                "renderProfiles": [{
                    "id": "preview", "name": "Preview", "width": 960, "height": 540,
                    "sampleLimit": 16, "maxPathDepth": 6, "denoise": true,
                    "progressiveIntervalMs": 750, "backend": "auto"
                }],
                "activeRenderProfileId": "preview", "materialBindings": [],
                "lights": [], "assetInstances": []
            },
            "updatedAt": "2026-01-01T00:00:00Z"
        })
    }

    #[test]
    fn rejects_unauthorized_and_wrong_scope_paths() {
        let directory = test_directory("scope");
        let path = canonical_project_path(
            &directory.join("project.formai.json"),
            ProjectPathScope::Write,
        )
        .unwrap();
        let authorizations = ProjectPathAuthorizations::default();

        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Write)
                .is_err()
        );
        authorizations
            .grant(path.clone(), ProjectPathScope::Read, Duration::from_secs(1))
            .unwrap();
        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Write)
                .is_err()
        );
        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Read)
                .is_ok()
        );
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn canonicalizes_existing_loads_and_new_save_targets() {
        let directory = test_directory("canonical");
        let nested = directory.join("nested");
        fs::create_dir(&nested).unwrap();
        let file = nested.join("existing.formai.json");
        fs::write(&file, "{}").unwrap();

        let read = canonical_project_path(
            &directory
                .join("nested")
                .join("..")
                .join("nested")
                .join("existing.formai.json"),
            ProjectPathScope::Read,
        )
        .unwrap();
        let write = canonical_project_path(
            &directory
                .join("nested")
                .join("..")
                .join("nested")
                .join("new.formai.json"),
            ProjectPathScope::Write,
        )
        .unwrap();
        assert_eq!(read, file.canonicalize().unwrap());
        assert_eq!(
            write,
            nested.canonicalize().unwrap().join("new.formai.json")
        );
        assert!(
            canonical_project_path(&nested.join("missing.formai.json"), ProjectPathScope::Read)
                .is_err()
        );
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn durable_read_authorization_never_allows_write() {
        let directory = test_directory("durable-read");
        let file = directory.join("project.formai.json");
        fs::write(&file, "{}").unwrap();
        let path = canonical_project_path(&file, ProjectPathScope::Read).unwrap();
        let authorizations = ProjectPathAuthorizations::default();
        authorizations
            .grant(path.clone(), ProjectPathScope::Read, Duration::from_secs(1))
            .unwrap();
        let scope = authorizations
            .authorize(&path, ProjectPathScope::Read)
            .unwrap();
        authorizations.remember(path.clone(), scope).unwrap();

        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Read)
                .is_ok()
        );
        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Write)
                .is_err()
        );
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn read_write_grant_supports_load_then_subsequent_save() {
        let directory = test_directory("read-write");
        let file = directory.join("project.formai.json");
        fs::write(&file, "{}").unwrap();
        let path = canonical_project_path(&file, ProjectPathScope::ReadWrite).unwrap();
        let authorizations = ProjectPathAuthorizations::default();
        authorizations
            .grant(
                path.clone(),
                ProjectPathScope::ReadWrite,
                Duration::from_secs(1),
            )
            .unwrap();
        let scope = authorizations
            .authorize(&path, ProjectPathScope::Read)
            .unwrap();
        assert_eq!(scope, ProjectPathScope::ReadWrite);
        authorizations.remember(path.clone(), scope).unwrap();

        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Write)
                .is_ok()
        );
        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Read)
                .is_ok()
        );
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn consumes_write_only_grants() {
        let directory = test_directory("consume-write");
        let path = canonical_project_path(
            &directory.join("project.formai.json"),
            ProjectPathScope::Write,
        )
        .unwrap();
        let authorizations = ProjectPathAuthorizations::default();
        authorizations
            .grant(
                path.clone(),
                ProjectPathScope::Write,
                Duration::from_secs(1),
            )
            .unwrap();
        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Write)
                .is_ok()
        );
        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Write)
                .is_err()
        );
        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Read)
                .is_err()
        );
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn expires_short_lived_grants() {
        let directory = test_directory("expiry");
        let path = canonical_project_path(
            &directory.join("project.formai.json"),
            ProjectPathScope::Write,
        )
        .unwrap();
        let authorizations = ProjectPathAuthorizations::default();
        authorizations
            .grant(path.clone(), ProjectPathScope::Write, Duration::ZERO)
            .unwrap();
        assert!(
            authorizations
                .authorize(&path, ProjectPathScope::Write)
                .is_err()
        );
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn validates_bounded_project_structure_and_references() {
        assert!(validate_project_json(&valid_project().to_string(), true).is_ok());

        let mut missing = valid_project();
        missing.as_object_mut().unwrap().remove("walls");
        assert!(validate_project_json(&missing.to_string(), true).is_err());

        let mut stale_level = valid_project();
        stale_level["activeLevelId"] = serde_json::json!("missing");
        assert!(validate_project_json(&stale_level.to_string(), true).is_err());

        let mut orphan = valid_project();
        orphan["openings"] = serde_json::json!([{
            "id": "door-1", "levelId": "ground", "hostWallId": "missing"
        }]);
        assert!(validate_project_json(&orphan.to_string(), true).is_err());
    }

    #[test]
    fn reads_legacy_projects_but_requires_schema_v3_for_writes() {
        let mut legacy = valid_project();
        legacy["schemaVersion"] = serde_json::json!(2);
        legacy.as_object_mut().unwrap().remove("visualization");

        assert!(validate_project_json(&legacy.to_string(), false).is_ok());
        assert!(validate_project_json(&legacy.to_string(), true).is_err());

        let mut malformed = valid_project();
        malformed["visualization"]["cameras"] = serde_json::json!("invalid");
        assert!(validate_project_json(&malformed.to_string(), true).is_err());
    }

    #[test]
    fn rejects_oversized_projects_before_parsing() {
        let oversized = " ".repeat(MAX_PROJECT_BYTES + 1);
        assert!(validate_project_json(&oversized, false).is_err());
    }

    #[test]
    fn creates_vector_a3_documentation_pdf() {
        let project = serde_json::json!({
            "name": "Documentation Test",
            "activeLevelId": "ground",
            "level": { "id": "ground" },
            "walls": [{
                "id": "w1", "levelId": "ground",
                "start": [0, 0, 0], "end": [6, 0, 0], "thickness": 0.2
            }],
            "grids": [{
                "id": "g1", "name": "1", "levelId": "ground",
                "start": [0, 0, -2], "end": [0, 0, 6]
            }],
            "columns": [{
                "id": "c1", "levelId": "ground", "position": [0, 0, 0],
                "width": 0.4, "depth": 0.4
            }],
            "beams": [{
                "id": "b1", "levelId": "ground", "start": [0, 0, 0],
                "end": [6, 0, 0], "width": 0.3, "depth": 0.5
            }],
            "dimensions": [{
                "id": "d1", "levelId": "ground",
                "start": [0, 0, 0], "end": [3, 0, 4], "offset": 0.6
            }],
            "annotations": [{
                "id": "n1", "levelId": "ground",
                "position": [1, 0, 1], "text": "Verify clearance"
            }],
            "roomTags": [], "rooms": [],
            "sectionCallouts": [{
                "id": "section-a", "name": "Section A-A", "levelId": "ground",
                "start": [3, 0, -3], "end": [3, 0, 3]
            }],
            "sheets": [{
                "number": "A-101", "name": "General arrangement", "revision": "01",
                "views": [{
                    "name": "Ground floor plan", "kind": "plan", "levelId": "ground",
                    "scale": 100, "position": [20, 20], "size": [270, 220]
                }]
            }, {
                "number": "A-201", "name": "Building sections", "revision": "01",
                "views": [{
                    "name": "Section A-A", "kind": "section", "levelId": "ground",
                    "scale": 100, "position": [20, 20], "size": [360, 150],
                    "sectionCalloutId": "section-a"
                }]
            }, {
                "number": "A-301", "name": "Quantity schedule", "revision": "01",
                "views": [{
                    "name": "Project quantity takeoff", "kind": "schedule", "levelId": "ground",
                    "scale": 100, "position": [20, 20], "size": [360, 210],
                    "scheduleScope": "project"
                }]
            }]
        });
        let bytes = create_pdf(&project).expect("PDF should render");
        let second = create_pdf(&project).expect("PDF should render deterministically");
        assert_eq!(bytes, second);
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(bytes.len() > 2_000);
        assert!(bytes.windows(5).any(|window| window == b"%%EOF"));
        assert!(bytes.windows(4).any(|window| window == b"xref"));
        let mut warnings = Vec::new();
        let parsed = printpdf::PdfDocument::parse(
            &bytes,
            &printpdf::PdfParseOptions::default(),
            &mut warnings,
        )
        .expect("Generated package should be a readable PDF");
        assert_eq!(parsed.pages.len(), 3);
        let page_text = parsed.extract_text();
        assert!(page_text[0].iter().any(|text| text.contains("A-101")));
        assert!(page_text[1].iter().any(|text| text.contains("A-201")));
        assert!(page_text[2].iter().any(|text| text.contains("A-301")));
        assert!(
            page_text[2]
                .iter()
                .any(|text| text.contains("Project quantity takeoff"))
        );
    }
}
