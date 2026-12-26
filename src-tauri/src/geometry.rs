use serde_json::{Map, Value};
use std::{
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager, State};

const MAX_REQUEST_BYTES: usize = 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const MAX_RECIPE_DEPTH: usize = 32;
const MAX_PROFILE_POINTS: usize = 10_000;
const WORKER_TIMEOUT: Duration = Duration::from_secs(10);
/// The frontend recognizes this prefix; keep it in step with geometry-client.ts.
const ENGINE_MISSING: &str = "GEOMETRY_ENGINE_MISSING";

#[derive(Clone)]
pub struct GeometryService {
    /// None when the engine is not installed; the rest of the app still works.
    commands: Option<Sender<ActorCommand>>,
}

#[derive(serde::Serialize)]
pub struct GeometryCapabilities {
    available: bool,
    message: String,
}

enum ActorCommand {
    Request {
        request: Value,
        reply: Sender<Result<Value, String>>,
    },
}

enum ReaderEvent {
    Line(Vec<u8>),
    Error(String),
}

struct WorkerProcess {
    child: Child,
    stdin: ChildStdin,
    responses: Receiver<ReaderEvent>,
}

impl WorkerProcess {
    fn spawn(path: &Path) -> Result<Self, String> {
        let mut child = Command::new(path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| format!("Unable to start OCCT geometry worker: {error}"))?;
        let stdin = child
            .stdin
            .take()
            .ok_or("Geometry worker stdin unavailable")?;
        let stdout = child
            .stdout
            .take()
            .ok_or("Geometry worker stdout unavailable")?;
        let stderr = child
            .stderr
            .take()
            .ok_or("Geometry worker stderr unavailable")?;
        let (sender, responses) = mpsc::channel();
        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                let mut line = Vec::new();
                match reader.read_until(b'\n', &mut line) {
                    Ok(0) => {
                        let _ = sender.send(ReaderEvent::Error(
                            "OCCT geometry worker closed its output".into(),
                        ));
                        break;
                    }
                    Ok(_) if line.len() > MAX_RESPONSE_BYTES => {
                        let _ = sender.send(ReaderEvent::Error(
                            "Geometry worker response exceeded its size limit".into(),
                        ));
                        break;
                    }
                    Ok(_) => {
                        while matches!(line.last(), Some(b'\n' | b'\r')) {
                            line.pop();
                        }
                        if sender.send(ReaderEvent::Line(line)).is_err() {
                            break;
                        }
                    }
                    Err(error) => {
                        let _ = sender.send(ReaderEvent::Error(format!(
                            "Unable to read geometry response: {error}"
                        )));
                        break;
                    }
                }
            }
        });
        thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut line = Vec::new();
            while reader.read_until(b'\n', &mut line).unwrap_or_default() > 0 {
                line.clear();
            }
        });
        Ok(Self {
            child,
            stdin,
            responses,
        })
    }

    fn request(&mut self, request: &Value) -> Result<Value, String> {
        let payload = serde_json::to_vec(request).map_err(|error| error.to_string())?;
        if payload.len() > MAX_REQUEST_BYTES {
            return Err("Geometry request exceeds the size limit".into());
        }
        self.stdin
            .write_all(&payload)
            .and_then(|_| self.stdin.write_all(b"\n"))
            .and_then(|_| self.stdin.flush())
            .map_err(|error| format!("Unable to write geometry request: {error}"))?;
        match self.responses.recv_timeout(WORKER_TIMEOUT) {
            Ok(ReaderEvent::Line(line)) => serde_json::from_slice(&line)
                .map_err(|error| format!("Invalid geometry worker response: {error}")),
            Ok(ReaderEvent::Error(error)) => Err(error),
            Err(RecvTimeoutError::Timeout) => {
                Err("OCCT geometry worker timed out after 10 seconds".into())
            }
            Err(RecvTimeoutError::Disconnected) => {
                Err("OCCT geometry worker response channel disconnected".into())
            }
        }
    }

    fn stop(mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl GeometryService {
    pub fn new(worker_path: Option<PathBuf>) -> Self {
        Self {
            commands: worker_path.map(|path| {
                let (commands, receiver) = mpsc::channel();
                thread::spawn(move || actor_loop(path, receiver));
                commands
            }),
        }
    }

    fn request(&self, request: Value) -> Result<Value, String> {
        validate_request(&request)?;
        let commands = self.commands.as_ref().ok_or(ENGINE_MISSING)?;
        let (sender, receiver) = mpsc::channel();
        commands
            .send(ActorCommand::Request {
                request,
                reply: sender,
            })
            .map_err(|_| "Geometry service is unavailable".to_string())?;
        receiver
            .recv()
            .map_err(|_| "Geometry service stopped before responding".to_string())?
    }
}

fn actor_loop(worker_path: PathBuf, commands: Receiver<ActorCommand>) {
    let mut worker: Option<WorkerProcess> = None;
    while let Ok(command) = commands.recv() {
        match command {
            ActorCommand::Request { request, reply } => {
                let retry = request.get("operation").and_then(Value::as_str) == Some("evaluate");
                let mut result = Err("Geometry request was not attempted".into());
                for attempt in 0..=usize::from(retry) {
                    if worker.is_none() {
                        match WorkerProcess::spawn(&worker_path) {
                            Ok(process) => worker = Some(process),
                            Err(error) => {
                                result = Err(error);
                                break;
                            }
                        }
                    }
                    result = worker
                        .as_mut()
                        .expect("worker initialized")
                        .request(&request)
                        .and_then(|response| validate_response(&request, response));
                    if result.is_ok() || is_worker_error(&result) {
                        break;
                    }
                    if let Some(process) = worker.take() {
                        process.stop();
                    }
                    if attempt == usize::from(retry) {
                        break;
                    }
                }
                let _ = reply.send(result);
            }
        }
    }
    if let Some(process) = worker {
        process.stop();
    }
}

fn is_worker_error(result: &Result<Value, String>) -> bool {
    result
        .as_ref()
        .err()
        .is_some_and(|error| error.starts_with("OCCT geometry error "))
}

fn object(value: &Value) -> Result<&Map<String, Value>, String> {
    value
        .as_object()
        .ok_or_else(|| "Geometry request must be an object".into())
}

fn required<'a>(object: &'a Map<String, Value>, key: &str) -> Result<&'a Value, String> {
    object
        .get(key)
        .ok_or_else(|| format!("Geometry request is missing {key}"))
}

fn string_field<'a>(object: &'a Map<String, Value>, key: &str) -> Result<&'a str, String> {
    required(object, key)?
        .as_str()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("Geometry {key} must be a non-empty string"))
}

fn finite_number(value: &Value, path: &str) -> Result<f64, String> {
    value
        .as_f64()
        .filter(|number| number.is_finite() && number.abs() <= 1e9)
        .ok_or_else(|| format!("Geometry {path} must be a finite supported number"))
}

fn vector3(value: &Value, path: &str) -> Result<(), String> {
    let values = value
        .as_array()
        .filter(|items| items.len() == 3)
        .ok_or_else(|| format!("Geometry {path} must be a 3-element array"))?;
    for (index, value) in values.iter().enumerate() {
        finite_number(value, &format!("{path}[{index}]"))?;
    }
    Ok(())
}

fn validate_identifier(value: &str, path: &str, max: usize) -> Result<(), String> {
    if value.len() > max
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.:".contains(&byte))
    {
        return Err(format!("Geometry {path} contains unsupported characters"));
    }
    Ok(())
}

fn validate_distinct_points(values: &[Value], path: &str, closed: bool) -> Result<(), String> {
    for (index, point) in values.iter().enumerate() {
        vector3(point, &format!("{path}[{index}]"))?;
        if index > 0 {
            let current = point.as_array().expect("validated vector");
            let previous = values[index - 1].as_array().expect("validated vector");
            let distance = current
                .iter()
                .zip(previous)
                .map(|(left, right)| {
                    (left.as_f64().expect("validated number")
                        - right.as_f64().expect("validated number"))
                    .powi(2)
                })
                .sum::<f64>()
                .sqrt();
            if distance <= 1e-7 {
                return Err(format!("Geometry {path} has adjacent duplicate points"));
            }
        }
    }
    if closed {
        let first = values
            .first()
            .expect("non-empty")
            .as_array()
            .expect("validated vector");
        let last = values
            .last()
            .expect("non-empty")
            .as_array()
            .expect("validated vector");
        let distance = first
            .iter()
            .zip(last)
            .map(|(left, right)| {
                (left.as_f64().expect("validated number")
                    - right.as_f64().expect("validated number"))
                .powi(2)
            })
            .sum::<f64>()
            .sqrt();
        if distance <= 1e-7 {
            return Err(format!("Geometry {path} repeats its first point"));
        }
    }
    Ok(())
}

fn validate_loop(value: &Value, path: &str, points: &mut usize) -> Result<(), String> {
    let loop_points = value
        .as_array()
        .filter(|items| items.len() >= 3)
        .ok_or_else(|| format!("Geometry {path} requires at least three points"))?;
    *points += loop_points.len();
    if *points > MAX_PROFILE_POINTS {
        return Err("Geometry recipe exceeds the profile point limit".into());
    }
    validate_distinct_points(loop_points, path, true)
}

fn validate_recipe(value: &Value, depth: usize, points: &mut usize) -> Result<(), String> {
    if depth > MAX_RECIPE_DEPTH {
        return Err("Geometry recipe exceeds the nesting limit".into());
    }
    let recipe = object(value)?;
    match string_field(recipe, "kind")? {
        "extrusion" => {
            validate_loop(required(recipe, "profile")?, "recipe.profile", points)?;
            let holes = required(recipe, "holes")?
                .as_array()
                .ok_or("Geometry recipe.holes must be an array")?;
            for (index, hole) in holes.iter().enumerate() {
                validate_loop(hole, &format!("recipe.holes[{index}]"), points)?;
            }
            let height = finite_number(required(recipe, "height")?, "recipe.height")?;
            if height.abs() <= 1e-7 {
                return Err("Geometry extrusion height is too small".into());
            }
        }
        "edgeTreatment" => {
            let source = required(recipe, "source")?;
            if string_field(object(source)?, "kind")? != "extrusion"
                || !matches!(string_field(recipe, "operation")?, "fillet" | "chamfer")
                || finite_number(required(recipe, "distance")?, "recipe.distance")? <= 1e-7
            {
                return Err("Invalid extrusion edge treatment".into());
            }
            validate_recipe(source, depth + 1, points)?;
            let count = source["profile"].as_array().ok_or("Missing profile")?.len();
            let corner = required(recipe, "corner")?
                .as_i64()
                .ok_or("Expected integer corner")?;
            if count > 256 || corner < -1 || corner >= count as i64 {
                return Err("Invalid exterior corner or profile exceeds 256 corners".into());
            }
        }
        "revolve" => {
            validate_loop(required(recipe, "profile")?, "recipe.profile", points)?;
            let holes = required(recipe, "holes")?
                .as_array()
                .ok_or("Geometry recipe.holes must be an array")?;
            for (index, hole) in holes.iter().enumerate() {
                validate_loop(hole, &format!("recipe.holes[{index}]"), points)?;
            }
            vector3(required(recipe, "axisOrigin")?, "recipe.axisOrigin")?;
            vector3(required(recipe, "axisDirection")?, "recipe.axisDirection")?;
            let direction = required(recipe, "axisDirection")?
                .as_array()
                .expect("validated vector");
            let magnitude = direction
                .iter()
                .map(|value| value.as_f64().expect("validated number").powi(2))
                .sum::<f64>()
                .sqrt();
            if magnitude <= 1e-7 {
                return Err("Geometry revolve axis direction is too small".into());
            }
            let angle = finite_number(required(recipe, "angle")?, "recipe.angle")?;
            if angle.abs() <= 1e-7 || angle.abs() > 2.0 * std::f64::consts::PI {
                return Err("Geometry revolve angle is out of range".into());
            }
        }
        "sweep" => {
            validate_loop(required(recipe, "profile")?, "recipe.profile", points)?;
            let path = required(recipe, "path")?
                .as_array()
                .filter(|items| items.len() >= 2)
                .ok_or("Geometry sweep path requires at least two points")?;
            *points += path.len();
            if *points > MAX_PROFILE_POINTS {
                return Err("Geometry recipe exceeds the profile point limit".into());
            }
            validate_distinct_points(path, "recipe.path", false)?;
        }
        "loft" => {
            let sections = required(recipe, "sections")?
                .as_array()
                .filter(|items| items.len() >= 2)
                .ok_or("Geometry loft requires at least two sections")?;
            let mut vertex_count = None;
            for (index, section) in sections.iter().enumerate() {
                validate_loop(section, &format!("recipe.sections[{index}]"), points)?;
                let count = section.as_array().expect("validated section").len();
                if vertex_count
                    .replace(count)
                    .is_some_and(|expected| expected != count)
                {
                    return Err("Geometry loft sections require matching vertex counts".into());
                }
            }
        }
        "transform" => {
            validate_recipe(required(recipe, "source")?, depth + 1, points)?;
            vector3(required(recipe, "translation")?, "recipe.translation")?;
            finite_number(required(recipe, "rotationY")?, "recipe.rotationY")?;
            vector3(required(recipe, "scale")?, "recipe.scale")?;
            if required(recipe, "scale")?
                .as_array()
                .expect("validated vector")
                .iter()
                .any(|value| value.as_f64().is_none_or(|number| number <= 1e-7))
            {
                return Err("Geometry transform scale must be positive".into());
            }
        }
        "boolean" => {
            match string_field(recipe, "operation")? {
                "union" | "subtract" | "intersect" => {}
                _ => return Err("Geometry boolean operation is unsupported".into()),
            }
            validate_recipe(required(recipe, "left")?, depth + 1, points)?;
            validate_recipe(required(recipe, "right")?, depth + 1, points)?;
        }
        _ => return Err("Geometry recipe kind is unsupported".into()),
    }
    Ok(())
}

fn validate_tessellation(value: &Value) -> Result<(), String> {
    let settings = object(value)?;
    let linear = finite_number(required(settings, "linearDeflection")?, "linearDeflection")?;
    let angular = finite_number(
        required(settings, "angularDeflection")?,
        "angularDeflection",
    )?;
    if linear <= 0.0 || angular <= 0.0 || angular > std::f64::consts::PI {
        return Err("Geometry tessellation settings are out of range".into());
    }
    Ok(())
}

fn validate_request(request: &Value) -> Result<(), String> {
    let request = object(request)?;
    if required(request, "protocolVersion")?.as_u64() != Some(2) {
        return Err("Geometry protocolVersion must be 2".into());
    }
    let request_id = string_field(request, "requestId")?;
    validate_identifier(request_id, "requestId", 128)?;
    match string_field(request, "operation")? {
        "health" | "reset" => {}
        "release" => {
            validate_identifier(string_field(request, "bodyId")?, "bodyId", 128)?;
            if let Some(hash) = request.get("recipeHash") {
                validate_identifier(
                    hash.as_str()
                        .ok_or("Geometry recipeHash must be a string")?,
                    "recipeHash",
                    256,
                )?;
            }
        }
        "tessellate" => {
            validate_identifier(string_field(request, "bodyId")?, "bodyId", 128)?;
            validate_identifier(string_field(request, "recipeHash")?, "recipeHash", 256)?;
            validate_tessellation(required(request, "tessellation")?)?;
        }
        "evaluate" => {
            validate_identifier(string_field(request, "bodyId")?, "bodyId", 128)?;
            validate_identifier(string_field(request, "recipeHash")?, "recipeHash", 256)?;
            let mut points = 0;
            validate_recipe(required(request, "recipe")?, 0, &mut points)?;
            if let Some(settings) = request.get("tessellation") {
                validate_tessellation(settings)?;
            }
        }
        _ => return Err("Geometry operation is unsupported".into()),
    }
    let bytes = serde_json::to_vec(request).map_err(|error| error.to_string())?;
    if bytes.len() > MAX_REQUEST_BYTES {
        return Err("Geometry request exceeds the size limit".into());
    }
    Ok(())
}

fn finite_array(value: &Value, length: Option<usize>, path: &str) -> Result<usize, String> {
    let values = value
        .as_array()
        .filter(|items| length.is_none_or(|expected| items.len() == expected))
        .ok_or_else(|| format!("Geometry response {path} has an invalid shape"))?;
    if values
        .iter()
        .any(|value| value.as_f64().is_none_or(|number| !number.is_finite()))
    {
        return Err(format!(
            "Geometry response {path} contains non-finite values"
        ));
    }
    Ok(values.len())
}

fn validate_mesh(response: &Map<String, Value>) -> Result<(), String> {
    let positions = required(response, "positions")?;
    let position_count = finite_array(positions, None, "positions")?;
    let normal_count = finite_array(required(response, "normals")?, None, "normals")?;
    let indices = required(response, "indices")?
        .as_array()
        .ok_or("Geometry response indices must be an array")?;
    if position_count == 0
        || position_count % 3 != 0
        || normal_count != position_count
        || indices.is_empty()
        || indices.len() % 3 != 0
    {
        return Err("Geometry worker returned malformed mesh arrays".into());
    }
    let vertex_count = position_count / 3;
    if indices.iter().any(|index| {
        index
            .as_u64()
            .is_none_or(|index| index as usize >= vertex_count)
    }) {
        return Err("Geometry worker returned an out-of-bounds mesh index".into());
    }
    let ranges = required(response, "faceRanges")?
        .as_array()
        .ok_or("Geometry response faceRanges must be an array")?;
    for range in ranges {
        let range = object(range)?;
        let token = string_field(range, "topologyToken")?;
        if !token.starts_with('r') || !token.contains(":f") {
            return Err("Geometry response contains an invalid topology token".into());
        }
        if let Some(stable_id) = range.get("stableTopologyId") {
            validate_identifier(
                stable_id
                    .as_str()
                    .ok_or("Geometry stableTopologyId must be a string")?,
                "stableTopologyId",
                64,
            )?;
        }
        let start = required(range, "indexStart")?
            .as_u64()
            .ok_or("Geometry face range start must be an integer")? as usize;
        let count = required(range, "indexCount")?
            .as_u64()
            .ok_or("Geometry face range count must be an integer")? as usize;
        if start > indices.len() || count > indices.len().saturating_sub(start) {
            return Err("Geometry face range exceeds the index buffer".into());
        }
    }
    Ok(())
}

fn validate_response(request: &Value, response: Value) -> Result<Value, String> {
    let envelope = object(&response)?;
    if required(envelope, "protocolVersion")?.as_u64() != Some(2) {
        return Err("Geometry worker returned an unsupported protocol".into());
    }
    let expected_id = request
        .get("requestId")
        .and_then(Value::as_str)
        .expect("validated request ID");
    if string_field(envelope, "requestId")? != expected_id {
        return Err("Geometry worker returned a mismatched requestId".into());
    }
    if required(envelope, "ok")?.as_bool() != Some(true) {
        let error = object(required(envelope, "error")?)?;
        return Err(format!(
            "OCCT geometry error {}: {}",
            string_field(error, "code")?,
            string_field(error, "message")?
        ));
    }
    if let Some(bounds) = envelope.get("bounds") {
        finite_array(bounds, Some(6), "bounds")?;
        let properties = object(required(envelope, "massProperties")?)?;
        finite_number(required(properties, "volume")?, "massProperties.volume")?;
        finite_number(
            required(properties, "surfaceArea")?,
            "massProperties.surfaceArea",
        )?;
        finite_array(
            required(properties, "centerOfMass")?,
            Some(3),
            "massProperties.centerOfMass",
        )?;
        if required(envelope, "bodyRevision")?.as_u64().is_none() {
            return Err("Geometry response bodyRevision must be an integer".into());
        }
    }
    if envelope.contains_key("positions") {
        validate_mesh(envelope)?;
    }
    Ok(response)
}

pub fn worker_candidates(app: &AppHandle) -> Vec<PathBuf> {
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

pub fn resolve_worker(app: &AppHandle) -> Result<PathBuf, String> {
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

#[tauri::command]
pub fn geometry_capabilities(service: State<'_, GeometryService>) -> GeometryCapabilities {
    let available = service.commands.is_some();
    GeometryCapabilities {
        available,
        message: if available {
            "Exact solids are available".into()
        } else {
            "The geometry engine is missing from this installation".into()
        },
    }
}

#[tauri::command]
pub async fn geometry_request(
    service: State<'_, GeometryService>,
    request: Value,
) -> Result<Value, String> {
    let service = service.inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.request(request))
        .await
        .map_err(|error| format!("Geometry task failed: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_a_missing_engine_instead_of_stopping() {
        let service = GeometryService::new(None);
        assert_eq!(
            service.request(extrusion_request()),
            Err(ENGINE_MISSING.to_string())
        );
    }

    fn extrusion_request() -> Value {
        serde_json::json!({
            "protocolVersion": 2,
            "requestId": "test-1",
            "operation": "evaluate",
            "bodyId": "body-1",
            "recipeHash": "fnv1a64-0123456789abcdef",
            "recipe": {
                "kind": "extrusion",
                "profile": [[0,0,0], [2,0,0], [2,0,2], [0,0,2]],
                "holes": [],
                "height": 3
            },
            "tessellation": {"linearDeflection": 0.01, "angularDeflection": 0.35}
        })
    }

    #[test]
    fn validates_extrusion_edge_treatments() {
        let mut request = extrusion_request();
        request["recipe"] = serde_json::json!({
            "kind": "edgeTreatment", "source": extrusion_request()["recipe"],
            "operation": "fillet", "distance": 0.1, "corner": -1
        });
        assert!(validate_request(&request).is_ok());
        request["recipe"]["corner"] = serde_json::json!(4);
        assert!(validate_request(&request).is_err());
    }

    #[test]
    fn validates_protocol_v2_recipes() {
        assert!(validate_request(&extrusion_request()).is_ok());
        let mut invalid = extrusion_request();
        invalid["recipe"]["height"] = Value::from(0);
        assert!(validate_request(&invalid).is_err());
    }

    #[test]
    fn validates_bounded_revolve_recipes() {
        let mut request = extrusion_request();
        request["recipe"] = serde_json::json!({
            "kind": "revolve",
            "profile": [[1,0,0], [2,0,0], [2,1,0], [1,1,0]],
            "holes": [],
            "axisOrigin": [0,0,0],
            "axisDirection": [0,1,0],
            "angle": std::f64::consts::TAU
        });
        assert!(validate_request(&request).is_ok());
        request["recipe"]["axisDirection"] = serde_json::json!([0, 0, 0]);
        assert!(validate_request(&request).is_err());
        request["recipe"]["axisDirection"] = serde_json::json!([0, 1, 0]);
        request["recipe"]["angle"] = Value::from(std::f64::consts::TAU + 0.1);
        assert!(validate_request(&request).is_err());
    }

    #[test]
    fn validates_bounded_sweep_and_loft_recipes() {
        let mut request = extrusion_request();
        request["recipe"] = serde_json::json!({
            "kind": "sweep",
            "profile": [[-1,0,-1], [1,0,-1], [1,0,1], [-1,0,1]],
            "path": [[0,0,0], [0,2,0], [2,3,0]]
        });
        assert!(validate_request(&request).is_ok());
        request["recipe"]["path"] = serde_json::json!([[0, 0, 0]]);
        assert!(validate_request(&request).is_err());

        request["recipe"] = serde_json::json!({
            "kind": "loft",
            "sections": [
                [[-1,0,-1], [1,0,-1], [1,0,1], [-1,0,1]],
                [[-2,3,-2], [2,3,-2], [2,3,2], [-2,3,2]]
            ]
        });
        assert!(validate_request(&request).is_ok());
        request["recipe"]["sections"][1] = serde_json::json!([[0, 3, 0], [1, 3, 0], [0, 3, 1]]);
        assert!(validate_request(&request).is_err());
    }

    #[test]
    fn rejects_mismatched_or_invalid_mesh_responses() {
        let request = extrusion_request();
        let response = serde_json::json!({
            "ok": true, "protocolVersion": 2, "requestId": "wrong",
            "bodyId": "body-1", "recipeHash": "hash", "bodyRevision": 1,
            "bounds": [0,0,0,1,1,1],
            "massProperties": {"volume":1,"surfaceArea":6,"centerOfMass":[0.5,0.5,0.5],"bounds":[0,0,0,1,1,1],"faceCount":6},
            "positions": [0,0,0,1,0,0,0,1,0], "normals": [0,0,1,0,0,1,0,0,1],
            "indices": [0,1,2], "faceRanges": [{"topologyToken":"r1:f0","stableTopologyId":"face-0123456789abcdef","indexStart":0,"indexCount":3}]
        });
        assert!(validate_response(&request, response).is_err());

        let mut valid = serde_json::json!({
            "ok": true, "protocolVersion": 2, "requestId": "test-1",
            "bodyId": "body-1", "recipeHash": "fnv1a64-0123456789abcdef", "bodyRevision": 1,
            "bounds": [0,0,0,1,1,1],
            "massProperties": {"volume":1,"surfaceArea":6,"centerOfMass":[0.5,0.5,0.5],"bounds":[0,0,0,1,1,1],"faceCount":6},
            "positions": [0,0,0,1,0,0,0,1,0], "normals": [0,0,1,0,0,1,0,0,1],
            "indices": [0,1,2], "faceRanges": [{"topologyToken":"r1:f0","stableTopologyId":"face-0123456789abcdef","indexStart":0,"indexCount":3}]
        });
        assert!(validate_response(&request, valid.clone()).is_ok());
        valid["faceRanges"][0]["stableTopologyId"] = serde_json::json!("invalid/id");
        assert!(validate_response(&request, valid).is_err());
    }

    #[test]
    fn persistent_real_worker_round_trip_when_available() {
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
        let service = GeometryService::new(Some(worker));
        let first = service.request(extrusion_request()).expect("evaluate body");
        assert_eq!(first["ok"], true);
        let second = service
            .request(extrusion_request())
            .expect("reuse cached body");
        assert_eq!(second["cacheHit"], true);
    }
}
