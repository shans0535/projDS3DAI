mod ai;
mod geometry;
mod render;

use printpdf::{
    BuiltinFont, Line, LinePoint, Mm, Op, PdfDocument, PdfFontHandle, PdfPage, PdfSaveOptions,
    Point, Pt, TextItem,
};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::{AppHandle, Manager};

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

fn validate_project_json(project_json: &str) -> Result<Value, String> {
    let project: Value = serde_json::from_str(project_json).map_err(|error| error.to_string())?;
    if !matches!(
        project.get("schemaVersion").and_then(Value::as_u64),
        Some(1 | 2)
    ) {
        return Err("Unsupported project schema version".into());
    }
    if project.get("id").and_then(Value::as_str).is_none()
        || project.get("name").and_then(Value::as_str).is_none()
    {
        return Err("Project must contain string id and name fields".into());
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

#[tauri::command]
fn save_project(
    app: AppHandle,
    project_json: String,
    path: Option<String>,
) -> Result<String, String> {
    validate_project_json(&project_json)?;
    let path = path.map(PathBuf::from).unwrap_or(project_path(&app)?);
    atomic_write(&path, &project_json, true)?;
    let recovery = recovery_path(&app)?;
    if recovery.exists() {
        fs::remove_file(recovery).map_err(|error| error.to_string())?;
    }
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
fn autosave_project(app: AppHandle, project_json: String) -> Result<String, String> {
    validate_project_json(&project_json)?;
    let path = recovery_path(&app)?;
    atomic_write(&path, &project_json, false)?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
fn load_project(app: AppHandle, path: Option<String>) -> Result<Option<String>, String> {
    let path = path.map(PathBuf::from).unwrap_or(project_path(&app)?);
    if !path.exists() {
        return Ok(None);
    }
    let contents = fs::read_to_string(path).map_err(|error| error.to_string())?;
    validate_project_json(&contents)?;
    Ok(Some(contents))
}

#[tauri::command]
fn load_recovery(app: AppHandle) -> Result<Option<String>, String> {
    let path = recovery_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let contents = fs::read_to_string(path).map_err(|error| error.to_string())?;
    validate_project_json(&contents)?;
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

#[tauri::command]
fn export_ifc(app: AppHandle, project_json: String) -> Result<String, String> {
    let source = project_path(&app)?;
    save_project(app.clone(), project_json, None)?;
    let output = source.with_extension("ifc");
    let repository = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or("Unable to locate repository root")?
        .to_path_buf();
    let script = repository
        .join("services")
        .join("bim")
        .join("export_ifc.py");
    let venv_python = repository.join(".venv").join("Scripts").join("python.exe");
    let python = if venv_python.exists() {
        venv_python
    } else {
        PathBuf::from("python")
    };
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

fn create_pdf(project: &Value) -> Result<Vec<u8>, String> {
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
    save_project(app, project_json, None)?;
    let output = source.with_extension("pdf");
    fs::write(&output, create_pdf(&project)?).map_err(|error| error.to_string())?;
    Ok(output.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let worker = geometry::resolve_worker(app.handle()).map_err(std::io::Error::other)?;
            app.manage(geometry::GeometryService::new(worker));
            app.manage(render::RenderService::default());
            app.manage(ai::AiService::new().map_err(std::io::Error::other)?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save_project,
            autosave_project,
            load_project,
            load_recovery,
            discard_recovery,
            export_ifc,
            export_pdf,
            geometry::geometry_request,
            render::render_capabilities,
            render::render_scene,
            render::cancel_render,
            ai::ai_capabilities,
            ai::load_ai_settings,
            ai::save_ai_settings,
            ai::set_ai_credential,
            ai::delete_ai_credential,
            ai::propose_ai_transaction,
            ai::cancel_ai_request
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::create_pdf;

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
            "roomTags": [], "rooms": [], "sectionCallouts": [],
            "sheets": [{
                "number": "A-101", "name": "General arrangement", "revision": "01",
                "views": [{
                    "name": "Ground floor plan", "kind": "plan", "levelId": "ground",
                    "scale": 100, "position": [20, 20], "size": [270, 220]
                }]
            }]
        });
        let bytes = create_pdf(&project).expect("PDF should render");
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(bytes.len() > 1_000);
        assert!(bytes.windows(5).any(|window| window == b"%%EOF"));
        assert!(bytes.windows(4).any(|window| window == b"xref"));
    }
}
