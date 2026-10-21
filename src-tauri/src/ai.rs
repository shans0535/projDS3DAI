use keyring::Entry;
use reqwest::{Client, StatusCode, Url, redirect::Policy};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Manager, State};
use tokio::{
    io::AsyncReadExt,
    process::Command,
    time::{sleep, timeout},
};
use tokio_util::sync::CancellationToken;

const MAX_CONTEXT_BYTES: usize = 2 * 1024 * 1024;
const MAX_PROMPT_BYTES: usize = 8 * 1024;
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const MAX_ERROR_BYTES: usize = 64 * 1024;
const AI_TIMEOUT: Duration = Duration::from_secs(90);
const SETTINGS_FILE: &str = "ai-settings.json";
const KEYRING_SERVICE: &str = "com.proj3dai.studio.ai";
const INSTRUCTION: &str = "Return only one JSON ModelTransaction. Never return prose, scripts, paths, shell commands, tools, or geometry. Allowed command types: create_wall, place_opening, create_slab, create_roof, set_material, update_entity, delete_entity, move_entity. Copy context.project.revision into expectedUpdatedAt.";

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AiProviderId {
    Local,
    OpenaiCompatible,
    Anthropic,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AiContextScope {
    Selected,
    ActiveLevel,
    Summary,
    WholeProject,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiSettings {
    schema_version: u8,
    provider: AiProviderId,
    context_scope: AiContextScope,
    openai_model: String,
    openai_base_url: String,
    anthropic_model: String,
}

impl Default for AiSettings {
    fn default() -> Self {
        Self {
            schema_version: 1,
            provider: AiProviderId::Local,
            context_scope: AiContextScope::ActiveLevel,
            openai_model: "gpt-4o-mini".into(),
            openai_base_url: "https://api.openai.com/v1".into(),
            anthropic_model: "claude-haiku-4-5".into(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCapability {
    id: AiProviderId,
    available: bool,
    credential_configured: bool,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiCapabilities {
    active_provider: AiProviderId,
    cloud_allowed: bool,
    providers: Vec<ProviderCapability>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProposalRequest {
    prompt: String,
    context_json: String,
}

pub struct AiService {
    active: Mutex<Option<CancellationToken>>,
    client: Client,
}

impl AiService {
    pub fn new() -> Result<Self, String> {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(AI_TIMEOUT)
            .redirect(Policy::none())
            .user_agent("FORM-AI-Studio/0.1")
            .build()
            .map_err(|error| format!("Unable to initialize AI network client: {error}"))?;
        Ok(Self {
            active: Mutex::new(None),
            client,
        })
    }

    fn begin(&self) -> Result<CancellationToken, String> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| "AI request state is unavailable".to_string())?;
        if active.is_some() {
            return Err("An AI request is already running".into());
        }
        let token = CancellationToken::new();
        *active = Some(token.clone());
        Ok(token)
    }

    fn finish(&self) {
        if let Ok(mut active) = self.active.lock() {
            *active = None;
        }
    }

    fn cancel(&self) -> bool {
        let token = self
            .active
            .lock()
            .ok()
            .and_then(|active| active.as_ref().cloned());
        if let Some(token) = token {
            token.cancel();
            true
        } else {
            false
        }
    }
}

fn cloud_allowed() -> bool {
    !matches!(
        std::env::var("FORMAI_DISABLE_CLOUD_AI")
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "1" | "true" | "yes" | "on"
    )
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

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|path| path.join(SETTINGS_FILE))
        .map_err(|error| error.to_string())
}

fn load_settings_from(path: &Path) -> Result<AiSettings, String> {
    if !path.exists() {
        return Ok(AiSettings::default());
    }
    let text = std::fs::read_to_string(path).map_err(|error| error.to_string())?;
    let settings: AiSettings =
        serde_json::from_str(&text).map_err(|error| format!("AI settings are invalid: {error}"))?;
    validate_settings(&settings)?;
    Ok(settings)
}

fn save_settings_to(path: &Path, settings: &AiSettings) -> Result<(), String> {
    validate_settings(settings)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let temporary = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(settings).map_err(|error| error.to_string())?;
    std::fs::write(&temporary, text).map_err(|error| error.to_string())?;
    if path.exists() {
        std::fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    std::fs::rename(temporary, path).map_err(|error| error.to_string())
}

fn validate_settings(settings: &AiSettings) -> Result<(), String> {
    if settings.schema_version != 1 {
        return Err("Unsupported AI settings schema".into());
    }
    for (label, value) in [
        ("OpenAI-compatible model", settings.openai_model.as_str()),
        ("Anthropic model", settings.anthropic_model.as_str()),
    ] {
        if value.trim().is_empty() || value.len() > 128 {
            return Err(format!("{label} must contain 1 to 128 characters"));
        }
    }
    validate_openai_base_url(&settings.openai_base_url)?;
    if !cloud_allowed() && settings.provider != AiProviderId::Local {
        return Err("Cloud AI is disabled by policy".into());
    }
    Ok(())
}

fn validate_openai_base_url(value: &str) -> Result<Url, String> {
    if value.len() > 2048 {
        return Err("OpenAI-compatible base URL is too long".into());
    }
    let mut url = Url::parse(value).map_err(|_| "OpenAI-compatible base URL is invalid")?;
    if url.query().is_some()
        || url.fragment().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(
            "OpenAI-compatible base URL cannot contain credentials, query, or fragment".into(),
        );
    }
    let host = url
        .host_str()
        .ok_or("OpenAI-compatible base URL has no host")?;
    let loopback = host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|address| address.is_loopback());
    if url.scheme() != "https" && !(url.scheme() == "http" && loopback) {
        return Err(
            "OpenAI-compatible base URL must use HTTPS (HTTP is allowed only for loopback)".into(),
        );
    }
    if !url.path().ends_with('/') {
        url.set_path(&format!("{}/", url.path()));
    }
    Ok(url)
}

fn credential_name(provider: AiProviderId) -> Result<&'static str, String> {
    match provider {
        AiProviderId::OpenaiCompatible => Ok("openai-compatible"),
        AiProviderId::Anthropic => Ok("anthropic"),
        AiProviderId::Local => Err("Local AI does not use an API credential".into()),
    }
}

fn credential_entry(provider: AiProviderId) -> Result<Entry, String> {
    Entry::new(KEYRING_SERVICE, credential_name(provider)?)
        .map_err(|_| "The OS credential manager is unavailable".to_string())
}

fn has_credential(provider: AiProviderId) -> bool {
    credential_entry(provider)
        .and_then(|entry| entry.get_password().map_err(|_| String::new()))
        .is_ok_and(|secret| !secret.trim().is_empty())
}

fn get_credential(provider: AiProviderId) -> Result<String, String> {
    let secret = credential_entry(provider)?
        .get_password()
        .map_err(|_| "No API credential is configured for the selected provider".to_string())?;
    if secret.trim().is_empty() {
        return Err("No API credential is configured for the selected provider".into());
    }
    Ok(secret)
}

fn model_transaction_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["schemaVersion", "expectedUpdatedAt", "commands"],
        "properties": {
            "schemaVersion": {"const": 1},
            "expectedUpdatedAt": {"type": "string"},
            "label": {"type": "string"},
            "source": {"enum": ["ai"]},
            "commands": {
                "type": "array", "minItems": 1, "maxItems": 50,
                "items": {
                    "type": "object",
                    "required": ["schemaVersion", "type"],
                    "properties": {
                        "schemaVersion": {"const": 1},
                        "type": {"enum": ["create_wall", "place_opening", "create_slab", "create_roof", "set_material", "update_entity", "delete_entity", "move_entity"]}
                    },
                    "additionalProperties": true
                }
            }
        }
    })
}

fn prepare_request(prompt: &str, context_json: &str) -> Result<(Value, String), String> {
    if prompt.trim().is_empty() || prompt.len() > MAX_PROMPT_BYTES {
        return Err("AI prompt is empty or exceeds 8 KiB".into());
    }
    if context_json.len() > MAX_CONTEXT_BYTES {
        return Err("AI project context exceeds 2 MiB".into());
    }
    let context: Value = serde_json::from_str(context_json)
        .map_err(|_| "AI project context is not valid JSON".to_string())?;
    if context.get("schemaVersion").and_then(Value::as_u64) != Some(1) {
        return Err("Unsupported AI context schema".into());
    }
    let revision = context
        .pointer("/project/revision")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or("AI context is missing the project revision")?
        .to_owned();
    Ok((
        json!({"instruction": INSTRUCTION, "userRequest": prompt, "context": context}),
        revision,
    ))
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

async fn read_bounded<R: tokio::io::AsyncRead + Unpin>(
    reader: R,
    limit: usize,
) -> Result<Vec<u8>, String> {
    let mut output = Vec::new();
    reader
        .take((limit + 1) as u64)
        .read_to_end(&mut output)
        .await
        .map_err(|error| error.to_string())?;
    if output.len() > limit {
        return Err(format!("AI response exceeds {limit} bytes"));
    }
    Ok(output)
}

async fn local_proposal(
    app: &AppHandle,
    request: &Value,
    token: &CancellationToken,
) -> Result<Value, String> {
    let runtime = resolve(runtime_candidates(app)).ok_or("llama.cpp runtime is unavailable")?;
    let model = resolve(model_candidates(app)).ok_or("AI model is unavailable")?;
    let mut child = Command::new(runtime)
        .arg("--model")
        .arg(model)
        .args(["--ctx-size", "8192", "--temp", "0.1", "--json-schema"])
        .arg(model_transaction_schema().to_string())
        .arg("--prompt")
        .arg(request.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| format!("Unable to start llama.cpp: {error}"))?;
    let stdout = child.stdout.take().ok_or("Unable to capture AI output")?;
    let stderr = child.stderr.take().ok_or("Unable to capture AI errors")?;
    let stdout_task = tokio::spawn(read_bounded(stdout, MAX_RESPONSE_BYTES));
    let stderr_task = tokio::spawn(read_bounded(stderr, MAX_ERROR_BYTES));
    let status = tokio::select! {
        result = child.wait() => result.map_err(|error| error.to_string())?,
        _ = token.cancelled() => {
            let _ = child.kill().await;
            return Err("AI request cancelled".into());
        }
        _ = sleep(AI_TIMEOUT) => {
            let _ = child.kill().await;
            return Err("Local AI timed out after 90 seconds".into());
        }
    };
    let output = stdout_task.await.map_err(|_| "AI output reader failed")??;
    let errors = stderr_task.await.map_err(|_| "AI error reader failed")??;
    if !status.success() {
        let detail = String::from_utf8_lossy(&errors);
        return Err(format!("llama.cpp exited with {status}: {}", detail.trim()));
    }
    extract_json(&String::from_utf8_lossy(&output))
}

async fn response_json(response: reqwest::Response) -> Result<Value, String> {
    let status = response.status();
    let bytes = response
        .bytes()
        .await
        .map_err(|_| "AI provider response could not be read".to_string())?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        return Err("AI provider response exceeds 2 MiB".into());
    }
    if !status.is_success() {
        return Err(safe_http_error(status, &bytes));
    }
    serde_json::from_slice(&bytes).map_err(|_| "AI provider returned invalid JSON".to_string())
}

fn safe_http_error(status: StatusCode, body: &[u8]) -> String {
    let detail = serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|value| {
            value
                .pointer("/error/message")
                .or_else(|| value.get("message"))
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .unwrap_or_else(|| "Request failed".into());
    let bounded: String = detail
        .chars()
        .filter(|character| !character.is_control())
        .take(300)
        .collect();
    format!("AI provider returned HTTP {}: {bounded}", status.as_u16())
}

async fn openai_proposal(
    service: &AiService,
    settings: &AiSettings,
    request: &Value,
    token: &CancellationToken,
) -> Result<Value, String> {
    let endpoint = validate_openai_base_url(&settings.openai_base_url)?
        .join("responses")
        .map_err(|_| "OpenAI-compatible endpoint is invalid")?;
    let secret = get_credential(AiProviderId::OpenaiCompatible)?;
    let future = service.client.post(endpoint).bearer_auth(secret).json(&json!({
        "model": settings.openai_model,
        "store": false,
        "input": [
            {"role": "system", "content": INSTRUCTION},
            {"role": "user", "content": request.to_string()}
        ],
        "text": {"format": {"type": "json_schema", "name": "model_transaction", "strict": false, "schema": model_transaction_schema()}}
    })).send();
    let response = tokio::select! {
        result = future => result.map_err(|error| if error.is_timeout() { "AI provider timed out".to_string() } else { "Unable to reach AI provider".to_string() })?,
        _ = token.cancelled() => return Err("AI request cancelled".into()),
    };
    let value = response_json(response).await?;
    if let Some(refusal) = value
        .pointer("/output/0/content/0/refusal")
        .and_then(Value::as_str)
    {
        return Err(format!(
            "AI provider refused the request: {}",
            refusal.chars().take(200).collect::<String>()
        ));
    }
    let text = value
        .get("output")
        .and_then(Value::as_array)
        .and_then(|items| {
            items.iter().find_map(|item| {
                item.get("content")
                    .and_then(Value::as_array)
                    .and_then(|blocks| {
                        blocks
                            .iter()
                            .find_map(|block| block.get("text").and_then(Value::as_str))
                    })
            })
        })
        .ok_or("OpenAI-compatible response contained no output text")?;
    extract_json(text)
}

async fn anthropic_proposal(
    service: &AiService,
    settings: &AiSettings,
    request: &Value,
    token: &CancellationToken,
) -> Result<Value, String> {
    let secret = get_credential(AiProviderId::Anthropic)?;
    let future = service.client.post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", secret)
        .header("anthropic-version", "2023-06-01")
        .json(&json!({
            "model": settings.anthropic_model,
            "max_tokens": 4096,
            "system": INSTRUCTION,
            "messages": [{"role": "user", "content": request.to_string()}],
            "output_config": {"format": {"type": "json_schema", "schema": model_transaction_schema()}}
        })).send();
    let response = tokio::select! {
        result = future => result.map_err(|error| if error.is_timeout() { "AI provider timed out".to_string() } else { "Unable to reach AI provider".to_string() })?,
        _ = token.cancelled() => return Err("AI request cancelled".into()),
    };
    let value = response_json(response).await?;
    if value.get("stop_reason").and_then(Value::as_str) == Some("refusal") {
        return Err("Anthropic refused the request".into());
    }
    if value.get("stop_reason").and_then(Value::as_str) == Some("max_tokens") {
        return Err("Anthropic response was truncated".into());
    }
    let text = value
        .get("content")
        .and_then(Value::as_array)
        .and_then(|blocks| {
            blocks
                .iter()
                .find(|block| block.get("type").and_then(Value::as_str) == Some("text"))
        })
        .and_then(|block| block.get("text"))
        .and_then(Value::as_str)
        .ok_or("Anthropic response contained no output text")?;
    extract_json(text)
}

#[tauri::command]
pub fn load_ai_settings(app: AppHandle) -> Result<AiSettings, String> {
    load_settings_from(&settings_path(&app)?)
}

#[tauri::command]
pub fn save_ai_settings(app: AppHandle, settings: AiSettings) -> Result<AiSettings, String> {
    save_settings_to(&settings_path(&app)?, &settings)?;
    Ok(settings)
}

#[tauri::command]
pub fn set_ai_credential(provider: AiProviderId, secret: String) -> Result<(), String> {
    if !cloud_allowed() {
        return Err("Cloud AI is disabled by policy".into());
    }
    if secret.trim().is_empty() || secret.len() > 16 * 1024 {
        return Err("API credential is empty or too large".into());
    }
    credential_entry(provider)?
        .set_password(&secret)
        .map_err(|_| "Unable to store API credential in the OS credential manager".to_string())
}

#[tauri::command]
pub fn delete_ai_credential(provider: AiProviderId) -> Result<(), String> {
    let entry = credential_entry(provider)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Unable to delete API credential from the OS credential manager".into()),
    }
}

#[tauri::command]
pub fn ai_capabilities(app: AppHandle) -> Result<AiCapabilities, String> {
    let settings = load_settings_from(&settings_path(&app)?)?;
    let local =
        resolve(runtime_candidates(&app)).is_some() && resolve(model_candidates(&app)).is_some();
    let allowed = cloud_allowed();
    Ok(AiCapabilities {
        active_provider: settings.provider,
        cloud_allowed: allowed,
        providers: vec![
            ProviderCapability {
                id: AiProviderId::Local,
                available: local,
                credential_configured: false,
                message: if local {
                    "Local llama.cpp assistant available"
                } else {
                    "Install llama-cli.exe and a separately licensed assistant.gguf model"
                }
                .into(),
            },
            ProviderCapability {
                id: AiProviderId::OpenaiCompatible,
                available: allowed && has_credential(AiProviderId::OpenaiCompatible),
                credential_configured: has_credential(AiProviderId::OpenaiCompatible),
                message: if allowed {
                    "OpenAI-compatible provider"
                } else {
                    "Cloud AI disabled by policy"
                }
                .into(),
            },
            ProviderCapability {
                id: AiProviderId::Anthropic,
                available: allowed && has_credential(AiProviderId::Anthropic),
                credential_configured: has_credential(AiProviderId::Anthropic),
                message: if allowed {
                    "Anthropic provider"
                } else {
                    "Cloud AI disabled by policy"
                }
                .into(),
            },
        ],
    })
}

#[tauri::command]
pub async fn propose_ai_transaction(
    app: AppHandle,
    service: State<'_, AiService>,
    request: AiProposalRequest,
) -> Result<Value, String> {
    let settings = load_settings_from(&settings_path(&app)?)?;
    let (provider_request, revision) = prepare_request(&request.prompt, &request.context_json)?;
    if settings.provider != AiProviderId::Local && !cloud_allowed() {
        return Err("Cloud AI is disabled by policy".into());
    }
    let token = service.begin()?;
    let result = timeout(AI_TIMEOUT + Duration::from_secs(2), async {
        match settings.provider {
            AiProviderId::Local => local_proposal(&app, &provider_request, &token).await,
            AiProviderId::OpenaiCompatible => {
                openai_proposal(&service, &settings, &provider_request, &token).await
            }
            AiProviderId::Anthropic => {
                anthropic_proposal(&service, &settings, &provider_request, &token).await
            }
        }
    })
    .await
    .map_err(|_| "AI request timed out".to_string())
    .and_then(|result| result);
    service.finish();
    let proposal = result?;
    validate_proposal(&proposal, &revision)?;
    Ok(proposal)
}

#[tauri::command]
pub fn cancel_ai_request(service: State<'_, AiService>) -> bool {
    service.cancel()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn defaults_to_local_without_secrets() {
        let path =
            std::env::temp_dir().join(format!("formai-ai-settings-{}.json", std::process::id()));
        let _ = fs::remove_file(&path);
        let settings = load_settings_from(&path).unwrap();
        assert_eq!(settings.provider, AiProviderId::Local);
        assert!(
            !serde_json::to_string(&settings)
                .unwrap()
                .to_lowercase()
                .contains("api_key")
        );
    }

    #[test]
    fn persists_only_valid_non_secret_settings() {
        let directory =
            std::env::temp_dir().join(format!("formai-ai-settings-dir-{}", std::process::id()));
        let path = directory.join("settings.json");
        let _ = fs::remove_dir_all(&directory);
        let mut settings = AiSettings::default();
        settings.context_scope = AiContextScope::Summary;
        save_settings_to(&path, &settings).unwrap();
        assert_eq!(load_settings_from(&path).unwrap(), settings);
        let text = fs::read_to_string(&path).unwrap();
        assert!(!text.to_lowercase().contains("credential"));
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn enforces_cloud_endpoint_policy() {
        assert!(validate_openai_base_url("https://example.com/v1").is_ok());
        assert!(validate_openai_base_url("http://localhost:11434/v1").is_ok());
        assert!(validate_openai_base_url("http://127.0.0.1:1234/v1").is_ok());
        assert!(validate_openai_base_url("http://example.com/v1").is_err());
        assert!(validate_openai_base_url("https://user:secret@example.com/v1").is_err());
    }

    #[test]
    fn rejects_untrusted_and_stale_ai_actions() {
        let untrusted = json!({"schemaVersion": 1, "expectedUpdatedAt": "r1", "commands": [{"schemaVersion": 1, "type": "run_shell"}]});
        assert!(validate_proposal(&untrusted, "r1").is_err());
        let stale = json!({"schemaVersion": 1, "expectedUpdatedAt": "old", "commands": [{"schemaVersion": 1, "type": "create_wall"}]});
        assert!(validate_proposal(&stale, "r1").is_err());
    }

    #[test]
    fn bounds_and_validates_provider_requests() {
        let context = json!({"schemaVersion": 1, "project": {"revision": "r1"}}).to_string();
        let (_, revision) = prepare_request("Create a wall", &context).unwrap();
        assert_eq!(revision, "r1");
        assert!(prepare_request("", &context).is_err());
        assert!(prepare_request("x", "{}").is_err());
    }

    #[test]
    fn sanitizes_provider_errors() {
        let error = safe_http_error(
            StatusCode::BAD_REQUEST,
            br#"{"error":{"message":"bad\nrequest"}}"#,
        );
        assert!(error.starts_with("AI provider returned HTTP 400"));
        assert!(!error.contains('\n'));
    }
}
