use printpdf::{
    BuiltinFont, Line, LinePoint, Mm, Op, PdfDocument, PdfFontHandle, PdfPage, PdfSaveOptions,
    Point, Pt, TextItem,
};
use serde_json::Value;
use sha2::{Digest, Sha256};

fn array<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value
        .get(key)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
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

fn pair(value: &Value, key: &str, fallback: [f32; 2]) -> [f32; 2] {
    let items = value.get(key).and_then(Value::as_array);
    [
        items
            .and_then(|v| v.first())
            .and_then(Value::as_f64)
            .map(|v| v as f32)
            .unwrap_or(fallback[0]),
        items
            .and_then(|v| v.get(1))
            .and_then(Value::as_f64)
            .map(|v| v as f32)
            .unwrap_or(fallback[1]),
    ]
}

fn text(text: impl Into<String>, x: f32, y: f32, size: f32) -> Vec<Op> {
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

fn line(x1: f32, y1: f32, x2: f32, y2: f32) -> Op {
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

fn frame(ops: &mut Vec<Op>, x: f32, y: f32, width: f32, height: f32) {
    ops.extend([
        line(x, y, x + width, y),
        line(x + width, y, x + width, y + height),
        line(x + width, y + height, x, y + height),
        line(x, y + height, x, y),
    ]);
}

fn on_level(item: &&Value, level_id: &str) -> bool {
    item.get("levelId").and_then(Value::as_str) == Some(level_id)
}

fn render_plan(project: &Value, view: &Value, bounds: [f32; 4], ops: &mut Vec<Op>) {
    let level_id = view
        .get("levelId")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let [x, y, width, height] = bounds;
    let walls: Vec<&Value> = array(project, "walls")
        .iter()
        .filter(|item| on_level(item, level_id))
        .collect();
    let grids: Vec<&Value> = array(project, "grids")
        .iter()
        .filter(|item| on_level(item, level_id))
        .collect();
    let columns: Vec<&Value> = array(project, "columns")
        .iter()
        .filter(|item| on_level(item, level_id))
        .collect();
    let points: Vec<[f32; 3]> = walls
        .iter()
        .flat_map(|item| [vector(item, "start"), vector(item, "end")])
        .chain(
            grids
                .iter()
                .flat_map(|item| [vector(item, "start"), vector(item, "end")]),
        )
        .chain(columns.iter().map(|item| vector(item, "position")))
        .collect();
    let min_x = points.iter().map(|p| p[0]).fold(-5.0, f32::min);
    let max_x = points.iter().map(|p| p[0]).fold(5.0, f32::max);
    let min_z = points.iter().map(|p| p[2]).fold(-5.0, f32::min);
    let max_z = points.iter().map(|p| p[2]).fold(5.0, f32::max);
    let scale = view
        .get("scale")
        .and_then(Value::as_u64)
        .unwrap_or(100)
        .max(1) as f32;
    let factor = 1000.0 / scale;
    let crop_center = view
        .get("cropCenter")
        .and_then(Value::as_array)
        .filter(|values| values.len() == 2);
    let center_x = crop_center
        .and_then(|values| values[0].as_f64())
        .map(|value| value as f32)
        .unwrap_or((min_x + max_x) / 2.0);
    let center_z = crop_center
        .and_then(|values| values[1].as_f64())
        .map(|value| value as f32)
        .unwrap_or((min_z + max_z) / 2.0);
    let map = |point: [f32; 3]| {
        (
            x + width / 2.0 + (point[0] - center_x) * factor,
            y + height / 2.0 + (point[2] - center_z) * factor,
        )
    };
    ops.push(Op::SetOutlineThickness { pt: Pt(1.4) });
    for wall in walls {
        let (x1, y1) = map(vector(wall, "start"));
        let (x2, y2) = map(vector(wall, "end"));
        ops.push(line(x1, y1, x2, y2));
    }
    ops.push(Op::SetOutlineThickness { pt: Pt(0.35) });
    for grid in grids {
        let (x1, y1) = map(vector(grid, "start"));
        let (x2, y2) = map(vector(grid, "end"));
        ops.push(line(x1, y1, x2, y2));
    }
    for column in columns {
        let position = vector(column, "position");
        let half_width = number(column, "width") / 2.0;
        let half_depth = number(column, "depth") / 2.0;
        let (x1, y1) = map([position[0] - half_width, 0.0, position[2] - half_depth]);
        let (x2, y2) = map([position[0] + half_width, 0.0, position[2] + half_depth]);
        frame(ops, x1, y1, x2 - x1, y2 - y1);
    }
    for annotation in array(project, "annotations")
        .iter()
        .filter(|item| on_level(item, level_id))
    {
        let (tx, ty) = map(vector(annotation, "position"));
        ops.extend(text(
            annotation
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("Note"),
            tx,
            ty,
            6.0,
        ));
    }
}

fn render_section(project: &Value, view: &Value, bounds: [f32; 4], ops: &mut Vec<Op>) {
    let [x, y, width, height] = bounds;
    let callout = view
        .get("sectionCalloutId")
        .and_then(Value::as_str)
        .and_then(|id| {
            array(project, "sectionCallouts")
                .iter()
                .find(|item| item.get("id").and_then(Value::as_str) == Some(id))
        });
    let section_x = number(view, "sectionX");
    let start = callout
        .map(|item| vector(item, "start"))
        .unwrap_or([section_x, 0.0, -10.0]);
    let end = callout
        .map(|item| vector(item, "end"))
        .unwrap_or([section_x, 0.0, 10.0]);
    let length = ((end[0] - start[0]).powi(2) + (end[2] - start[2]).powi(2))
        .sqrt()
        .max(0.001);
    let direction = [(end[0] - start[0]) / length, (end[2] - start[2]) / length];
    let levels = array(project, "levels");
    let mut cuts = Vec::new();
    for wall in array(project, "walls") {
        let a = vector(wall, "start");
        let b = vector(wall, "end");
        let denominator = (a[0] - b[0]) * (start[2] - end[2]) - (a[2] - b[2]) * (start[0] - end[0]);
        if denominator.abs() < 0.000_001 {
            continue;
        }
        let t = ((a[0] - start[0]) * (start[2] - end[2]) - (a[2] - start[2]) * (start[0] - end[0]))
            / denominator;
        let u =
            -((a[0] - b[0]) * (a[2] - start[2]) - (a[2] - b[2]) * (a[0] - start[0])) / denominator;
        if !(0.0..=1.0).contains(&t) || !(0.0..=1.0).contains(&u) {
            continue;
        }
        let ix = a[0] + t * (b[0] - a[0]);
        let iz = a[2] + t * (b[2] - a[2]);
        let offset = (ix - start[0]) * direction[0] + (iz - start[2]) * direction[1];
        let elevation = wall
            .get("levelId")
            .and_then(Value::as_str)
            .and_then(|id| {
                levels
                    .iter()
                    .find(|level| level.get("id").and_then(Value::as_str) == Some(id))
            })
            .map(|level| number(level, "elevation"))
            .unwrap_or_default();
        cuts.push((
            offset,
            elevation,
            number(wall, "height"),
            number(wall, "thickness").max(0.1),
        ));
    }
    let maximum = cuts
        .iter()
        .map(|(_, elevation, wall_height, _)| elevation + wall_height)
        .fold(4.0, f32::max);
    let factor = ((width - 16.0) / length).min((height - 22.0) / maximum.max(1.0));
    let base_y = y + 8.0;
    ops.push(Op::SetOutlineThickness { pt: Pt(0.7) });
    ops.push(line(x + 8.0, base_y, x + 8.0 + length * factor, base_y));
    ops.push(Op::SetOutlineThickness { pt: Pt(2.2) });
    for (offset, elevation, wall_height, thickness) in cuts {
        let left = x + 8.0 + (offset - thickness / 2.0) * factor;
        frame(
            ops,
            left,
            base_y + elevation * factor,
            thickness * factor,
            wall_height * factor,
        );
    }
}

#[derive(Clone)]
struct QuantityRow {
    level: String,
    category: &'static str,
    count: usize,
    area: f64,
    volume: f64,
    mass: f64,
}

fn quantity_rows(project: &Value, level_filter: Option<&str>) -> Vec<QuantityRow> {
    let mut rows = Vec::new();
    let level_name = |id: &str| {
        array(project, "levels")
            .iter()
            .find(|item| item.get("id").and_then(Value::as_str) == Some(id))
            .and_then(|item| item.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("Unknown")
            .to_owned()
    };
    for (key, category) in [
        ("walls", "Walls"),
        ("slabs", "Slabs"),
        ("roofs", "Roofs"),
        ("openings", "Openings"),
        ("rooms", "Rooms"),
        ("columns", "Columns"),
        ("beams", "Beams"),
    ] {
        for item in array(project, key) {
            let level_id = item
                .get("levelId")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if level_filter.is_some_and(|filter| filter != level_id) {
                continue;
            }
            let (area, volume) = match key {
                "walls" => {
                    let a = vector(item, "start");
                    let b = vector(item, "end");
                    let length = ((b[0] - a[0]).powi(2) + (b[2] - a[2]).powi(2)).sqrt() as f64;
                    let area = length * number(item, "height") as f64;
                    (area, area * number(item, "thickness") as f64)
                }
                "slabs" => {
                    let a = vector(item, "start");
                    let b = vector(item, "end");
                    let area = ((b[0] - a[0]) * (b[2] - a[2])).abs() as f64;
                    (area, area * number(item, "thickness") as f64)
                }
                "openings" => ((number(item, "width") * number(item, "height")) as f64, 0.0),
                "rooms" => (
                    item.get("area").and_then(Value::as_f64).unwrap_or_default(),
                    0.0,
                ),
                "columns" => (
                    0.0,
                    (number(item, "width") * number(item, "depth") * number(item, "height")) as f64,
                ),
                "beams" => {
                    let a = vector(item, "start");
                    let b = vector(item, "end");
                    let length = ((b[0] - a[0]).powi(2) + (b[2] - a[2]).powi(2)).sqrt();
                    (
                        0.0,
                        (length * number(item, "width") * number(item, "depth")) as f64,
                    )
                }
                _ => (0.0, 0.0),
            };
            if let Some(row) = rows.iter_mut().find(|row: &&mut QuantityRow| {
                row.level == level_name(level_id) && row.category == category
            }) {
                row.count += 1;
                row.area += area;
                row.volume += volume;
                row.mass += volume * 2400.0;
            } else {
                rows.push(QuantityRow {
                    level: level_name(level_id),
                    category,
                    count: 1,
                    area,
                    volume,
                    mass: volume * 2400.0,
                });
            }
        }
    }
    rows.sort_by(|a, b| a.level.cmp(&b.level).then(a.category.cmp(b.category)));
    rows
}

fn render_schedule(project: &Value, view: &Value, bounds: [f32; 4], ops: &mut Vec<Op>) {
    let [x, y, width, height] = bounds;
    let level_filter = (view.get("scheduleScope").and_then(Value::as_str) == Some("level"))
        .then(|| view.get("levelId").and_then(Value::as_str))
        .flatten();
    let rows = quantity_rows(project, level_filter);
    let columns = [0.0, 0.48, 0.58, 0.72, 0.86, 1.0];
    let row_height = ((height - 18.0) / (rows.len() + 1).max(1) as f32).min(9.0);
    let top = y + height - 12.0;
    ops.push(Op::SetOutlineThickness { pt: Pt(0.35) });
    for index in 0..=rows.len() + 1 {
        let row_y = top - index as f32 * row_height;
        ops.push(line(x + 3.0, row_y, x + width - 3.0, row_y));
    }
    for column in columns {
        let column_x = x + 3.0 + column * (width - 6.0);
        ops.push(line(
            column_x,
            top,
            column_x,
            top - (rows.len() + 1) as f32 * row_height,
        ));
    }
    for (label, column) in ["Level / category", "Qty", "Area m2", "Volume m3", "Mass kg"]
        .into_iter()
        .zip(columns)
    {
        ops.extend(text(
            label,
            x + 4.0 + column * (width - 6.0),
            top - row_height + 2.0,
            5.5,
        ));
    }
    for (index, row) in rows.iter().enumerate() {
        let row_y = top - (index + 2) as f32 * row_height + 2.0;
        let values = [
            format!("{} / {}", row.level, row.category),
            row.count.to_string(),
            format!("{:.2}", row.area),
            format!("{:.2}", row.volume),
            format!("{:.0}", row.mass),
        ];
        for (value, column) in values.into_iter().zip(columns) {
            ops.extend(text(value, x + 4.0 + column * (width - 6.0), row_y, 5.0));
        }
    }
}

fn page(project: &Value, sheet: &Value) -> PdfPage {
    let project_name = project
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("FORM AI Project");
    let sheet_name = sheet
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Documentation");
    let sheet_number = sheet
        .get("number")
        .and_then(Value::as_str)
        .unwrap_or("A-101");
    let revision = sheet
        .get("revision")
        .and_then(Value::as_str)
        .unwrap_or("00");
    let mut ops = vec![Op::SetOutlineThickness { pt: Pt(0.7) }];
    frame(&mut ops, 10.0, 10.0, 400.0, 277.0);
    frame(&mut ops, 260.0, 10.0, 150.0, 35.0);
    ops.push(line(350.0, 10.0, 350.0, 45.0));
    ops.extend(text(project_name, 265.0, 34.0, 12.0));
    ops.extend(text(sheet_name, 265.0, 20.0, 9.0));
    ops.extend(text(sheet_number, 355.0, 29.0, 18.0));
    ops.extend(text(format!("REV {revision}"), 355.0, 17.0, 8.0));
    for (index, item) in array(sheet, "revisions").iter().rev().take(3).enumerate() {
        let code = item.get("code").and_then(Value::as_str).unwrap_or("-");
        let description = item
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or("Documentation issue");
        let issued_at = item
            .get("issuedAt")
            .and_then(Value::as_str)
            .and_then(|value| value.get(..10))
            .unwrap_or("----------");
        ops.extend(text(
            format!("{code} {issued_at} {description}"),
            265.0,
            14.0 + index as f32 * 5.0,
            4.5,
        ));
    }
    for view in array(sheet, "views") {
        let position = pair(view, "position", [20.0, 20.0]);
        let size = pair(view, "size", [270.0, 220.0]);
        let bounds = [position[0], 297.0 - position[1] - size[1], size[0], size[1]];
        frame(&mut ops, bounds[0], bounds[1], bounds[2], bounds[3]);
        let view_name = view.get("name").and_then(Value::as_str).unwrap_or("View");
        ops.extend(text(
            view_name,
            bounds[0] + 3.0,
            bounds[1] + bounds[3] - 7.0,
            8.0,
        ));
        match view.get("kind").and_then(Value::as_str).unwrap_or("plan") {
            "section" => render_section(project, view, bounds, &mut ops),
            "schedule" => render_schedule(project, view, bounds, &mut ops),
            _ => render_plan(project, view, bounds, &mut ops),
        }
        if view.get("kind").and_then(Value::as_str) != Some("schedule") {
            let scale = view.get("scale").and_then(Value::as_u64).unwrap_or(100);
            ops.extend(text(
                format!("1:{scale}"),
                bounds[0] + bounds[2] - 20.0,
                bounds[1] + 4.0,
                6.0,
            ));
        }
    }
    PdfPage::new(Mm(420.0), Mm(297.0), ops)
}

fn canonicalize_document_id(bytes: &mut [u8], project: &Value) {
    let Some(start) = bytes.windows(3).rposition(|window| window == b"/ID") else {
        return;
    };
    let values_start = bytes[start..]
        .iter()
        .position(|byte| *byte == b'[')
        .map(|offset| start + offset + 1)
        .unwrap_or(start + 3);
    let end = bytes[values_start..]
        .iter()
        .position(|byte| *byte == b']')
        .map(|offset| values_start + offset)
        .unwrap_or(bytes.len());
    let digest = Sha256::digest(project.to_string().as_bytes());
    let hexadecimal = digest
        .iter()
        .flat_map(|byte| {
            [
                b"0123456789abcdef"[(byte >> 4) as usize],
                b"0123456789abcdef"[(byte & 0x0f) as usize],
            ]
        })
        .collect::<Vec<_>>();
    let mut index = 0;
    for byte in &mut bytes[values_start..end] {
        if !matches!(
            *byte,
            b' ' | b'\r' | b'\n' | b'\t' | b'<' | b'>' | b'(' | b')'
        ) {
            *byte = hexadecimal[index % hexadecimal.len()];
            index += 1;
        }
    }
}

pub(crate) fn create_pdf(project: &Value) -> Result<Vec<u8>, String> {
    let project_name = project
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("FORM AI Project");
    let sheets = array(project, "sheets");
    if sheets.is_empty() {
        return Err("Project must contain at least one drawing sheet".into());
    }
    let pages = sheets.iter().map(|sheet| page(project, sheet)).collect();
    let mut document = PdfDocument::new(project_name);
    let mut bytes = document
        .with_pages(pages)
        .save(&PdfSaveOptions::default(), &mut Vec::new());
    canonicalize_document_id(&mut bytes, project);
    Ok(bytes)
}
