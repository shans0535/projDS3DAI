use serde::Serialize;
use serde_json::{Value, json};
use std::{
    io::Read,
    path::PathBuf,
    process::{Command, Stdio},
    thread::{self, JoinHandle},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use wait_timeout::ChildExt;

const MAX_CONTEXT_BYTES: usize = 2 * 1024 * 1024;
const MAX_PROMPT_BYTES: usize = 8 * 1024;
const AI_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCapabilities {
    available: bool,
    runtime: Option<String>,
    model: Option<String>,
    message: String,
}

fn runtime_candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Ok(resource) = app.path().resource_dir() {
        paths.push(resource.join("ai").join("llama-cli.exe"));
    }
    paths.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("ai")
            .join("llama-cli.exe"),
    );
    if let Some(path) = std::env::var_os("FORMAI_LLAMA_CLI") {
        paths.push(path.into());
    }
    paths
}

fn model_candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Ok(resource) = app.path().resource_dir() {
        paths.push(resource.join("ai").join("model").join("assistant.gguf"));
    }
    if let Ok(data) = app.path().app_data_dir() {
        paths.push(data.join("models").join("assistant.gguf"));
    }
    if let Some(path) = std::env::var_os("FORMAI_AI_MODEL") {
        paths.push(path.into());
    }
    paths
}

fn resolve(paths: Vec<PathBuf>) -> Option<PathBuf> {
    paths.into_iter().find(|path| path.is_file())
}

fn read_bounded<R: Read + Send + 'static>(
    reader: R,
    limit: usize,
) -> JoinHandle<Result<Vec<u8>, String>> {
    thread::spawn(move || {
        let mut output = Vec::new();
        reader
            .take((limit + 1) as u64)
            .read_to_end(&mut output)
            .map_err(|error| error.to_string())?;
        if output.len() > limit {
            return Err(format!("Worker output exceeds {limit} bytes"));
        }
        Ok(output)
    })
}

fn join_output(handle: JoinHandle<Result<Vec<u8>, String>>) -> Result<Vec<u8>, String> {
    handle
        .join()
        .map_err(|_| "Worker output reader failed".to_string())?
}

fn extract_json(output: &str) -> Result<Value, String> {
    let start = output.find('{').ok_or("AI response did not contain JSON")?;
    let end = output
        .rfind('}')
        .ok_or("AI response did not contain complete JSON")?;
    serde_json::from_str(&output[start..=end])
        .map_err(|error| format!("AI returned invalid JSON: {error}"))
}

fn validate_proposal(value: &Value, revision: &str) -> Result<(), String> {
    if value.get("schemaVersion").and_then(Value::as_u64) != Some(1) {
        return Err("AI proposal has an unsupported schema".into());
    }
    if value.get("expectedUpdatedAt").and_then(Value::as_str) != Some(revision) {
        return Err("AI proposal does not target the current project revision".into());
    }
    let commands = value
        .get("commands")
        .and_then(Value::as_array)
        .ok_or("AI proposal has no command array")?;
    if commands.is_empty() || commands.len() > 50 {
        return Err("AI proposal must contain 1 to 50 commands".into());
    }
    const ALLOWED: &[&str] = &[
        "create_wall",
        "place_opening",
        "create_slab",
        "create_roof",
        "set_material",
        "update_entity",
        "delete_entity",
        "move_entity",
    ];
    for command in commands {
        if command.get("schemaVersion").and_then(Value::as_u64) != Some(1) {
            return Err("AI command has an unsupported schema".into());
        }
        let kind = command
            .get("type")
            .and_then(Value::as_str)
            .ok_or("AI command is missing its type")?;
        if !ALLOWED.contains(&kind) {
            return Err(format!("AI command type {kind} is not allowed"));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn ai_capabilities(app: AppHandle) -> AiCapabilities {
    let runtime = resolve(runtime_candidates(&app));
    let model = resolve(model_candidates(&app));
    let available = runtime.is_some() && model.is_some();
    AiCapabilities {
        available,
        runtime: runtime.map(|path| path.to_string_lossy().into_owned()),
        model: model.map(|path| path.to_string_lossy().into_owned()),
        message: if available {
            "Local llama.cpp assistant available".into()
        } else {
            "Install llama-cli.exe and a separately licensed assistant.gguf model".into()
        },
    }
}

#[tauri::command]
pub fn propose_ai_transaction(
    app: AppHandle,
    prompt: String,
    context_json: String,
) -> Result<Value, String> {
    if prompt.trim().is_empty() || prompt.len() > MAX_PROMPT_BYTES {
        return Err("AI prompt is empty or exceeds 8 KiB".into());
    }
    if context_json.len() > MAX_CONTEXT_BYTES {
        return Err("AI project context exceeds 2 MiB".into());
    }
    let context: Value = serde_json::from_str(&context_json).map_err(|error| error.to_string())?;
    if context.get("schemaVersion").and_then(Value::as_u64) != Some(1) {
        return Err("Unsupported AI context schema".into());
    }
    let revision = context
        .pointer("/project/revision")
        .and_then(Value::as_str)
        .ok_or("AI context is missing the project revision")?;
    let runtime = resolve(runtime_candidates(&app)).ok_or("llama.cpp runtime is unavailable")?;
    let model = resolve(model_candidates(&app)).ok_or("AI model is unavailable")?;
    let request = json!({
        "instruction": "Return only one JSON ModelTransaction. Never return prose, scripts, paths, shell commands, or geometry. Allowed command types: create_wall, place_opening, create_slab, create_roof, set_material, update_entity, delete_entity, move_entity. Copy project.revision into expectedUpdatedAt.",
        "userRequest": prompt,
        "context": context,
    });
    let request_text = request.to_string();
    let mut child = Command::new(runtime)
        .arg("--model")
        .arg(&model)
        .args(["--ctx-size", "8192", "--temp", "0.1", "--json-schema"])
        .arg(r#"{"type":"object","required":["schemaVersion","expectedUpdatedAt","commands"]}"#)
        .arg("--prompt")
        .arg(request_text)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Unable to start llama.cpp: {error}"))?;
    let stdout = read_bounded(
        child.stdout.take().ok_or("Unable to capture AI output")?,
        MAX_CONTEXT_BYTES,
    );
    let stderr = read_bounded(
        child.stderr.take().ok_or("Unable to capture AI errors")?,
        64 * 1024,
    );
    let status = match child
        .wait_timeout(AI_TIMEOUT)
        .map_err(|error| error.to_string())?
    {
        Some(status) => status,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            let _ = join_output(stdout);
            let _ = join_output(stderr);
            return Err("Local AI timed out after 90 seconds".into());
        }
    };
    let output = join_output(stdout)?;
    let errors = join_output(stderr)?;
    if !status.success() {
        let detail = String::from_utf8_lossy(&errors);
        return Err(format!("llama.cpp exited with {status}: {}", detail.trim()));
    }
    let proposal = extract_json(&String::from_utf8_lossy(&output))?;
    validate_proposal(&proposal, revision)?;
    Ok(proposal)
}

#[cfg(test)]
mod tests {
    use super::validate_proposal;
    use serde_json::json;

    #[test]
    fn rejects_untrusted_ai_actions() {
        let proposal = json!({
            "schemaVersion": 1,
            "expectedUpdatedAt": "r1",
            "commands": [{"schemaVersion": 1, "type": "run_shell", "command": "x"}]
        });
        assert!(validate_proposal(&proposal, "r1").is_err());
    }
}
