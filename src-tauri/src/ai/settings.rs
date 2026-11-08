use super::{AiProviderId, AiSettings, KEYRING_SERVICE};
use keyring::Entry;
use reqwest::Url;
use std::path::Path;

const OPENAI_ALLOWED_ENDPOINTS_ENV: &str = "FORMAI_OPENAI_COMPATIBLE_ALLOWED_ENDPOINTS";

#[derive(Debug, PartialEq, Eq)]
enum AllowedEndpoint {
    Origin(String),
    Host(String),
}

fn managed_openai_endpoints() -> Result<Option<Vec<AllowedEndpoint>>, String> {
    let Some(value) = std::env::var_os(OPENAI_ALLOWED_ENDPOINTS_ENV) else {
        return Ok(None);
    };
    value
        .to_str()
        .ok_or_else(|| format!("{OPENAI_ALLOWED_ENDPOINTS_ENV} must be valid Unicode"))?
        .split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(normalize_allowed_endpoint)
        .collect::<Result<Vec<_>, _>>()
        .map(Some)
}

fn endpoint_allowed(url: &Url, allowed: &[AllowedEndpoint]) -> bool {
    let origin = url.origin().ascii_serialization();
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    allowed.iter().any(|entry| match entry {
        AllowedEndpoint::Origin(value) => value == &origin,
        AllowedEndpoint::Host(value) => value == &host,
    })
}

fn normalize_allowed_endpoint(value: &str) -> Result<AllowedEndpoint, String> {
    if value.contains("://") {
        let url = Url::parse(value)
            .map_err(|_| format!("Invalid origin in {OPENAI_ALLOWED_ENDPOINTS_ENV}: {value}"))?;
        if !matches!(url.scheme(), "http" | "https")
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || !matches!(url.path(), "" | "/")
        {
            return Err(format!(
                "Invalid origin in {OPENAI_ALLOWED_ENDPOINTS_ENV}: {value}"
            ));
        }
        return Ok(AllowedEndpoint::Origin(url.origin().ascii_serialization()));
    }

    let url = Url::parse(&format!("https://{value}"))
        .map_err(|_| format!("Invalid host in {OPENAI_ALLOWED_ENDPOINTS_ENV}: {value}"))?;
    if url.host_str().is_none()
        || url.port().is_some()
        || !matches!(url.path(), "" | "/")
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(format!(
            "Invalid host in {OPENAI_ALLOWED_ENDPOINTS_ENV}: {value}"
        ));
    }
    Ok(AllowedEndpoint::Host(
        url.host_str().unwrap_or_default().to_ascii_lowercase(),
    ))
}

pub(super) fn cloud_allowed() -> bool {
    !matches!(
        std::env::var("FORMAI_DISABLE_CLOUD_AI")
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str(),
        "1" | "true" | "yes" | "on"
    )
}

pub(super) fn load_settings_from(path: &Path) -> Result<AiSettings, String> {
    if !path.exists() {
        return Ok(AiSettings::default());
    }
    let text = std::fs::read_to_string(path).map_err(|error| error.to_string())?;
    let settings: AiSettings =
        serde_json::from_str(&text).map_err(|error| format!("AI settings are invalid: {error}"))?;
    validate_settings(&settings)?;
    Ok(settings)
}

pub(super) fn save_settings_to(path: &Path, settings: &AiSettings) -> Result<(), String> {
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

pub(super) fn validate_settings(settings: &AiSettings) -> Result<(), String> {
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

pub(super) fn openai_destination(value: &str) -> Result<(String, String), String> {
    let url = validate_openai_base_url(value)?;
    Ok((
        url.origin().ascii_serialization(),
        url.host_str().unwrap_or_default().to_ascii_lowercase(),
    ))
}

pub(super) fn validate_openai_base_url(value: &str) -> Result<Url, String> {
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
    if let Some(allowed) = managed_openai_endpoints()? {
        let origin = url.origin().ascii_serialization();
        if !loopback && !endpoint_allowed(&url, &allowed) {
            return Err(format!(
                "OpenAI-compatible destination {origin} is not allowed by managed policy"
            ));
        }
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

pub(super) fn credential_entry(provider: AiProviderId) -> Result<Entry, String> {
    Entry::new(KEYRING_SERVICE, credential_name(provider)?)
        .map_err(|_| "The OS credential manager is unavailable".to_string())
}

pub(super) fn has_credential(provider: AiProviderId) -> bool {
    credential_entry(provider)
        .and_then(|entry| entry.get_password().map_err(|_| String::new()))
        .is_ok_and(|secret| !secret.trim().is_empty())
}

pub(super) fn get_credential(provider: AiProviderId) -> Result<String, String> {
    let secret = credential_entry(provider)?
        .get_password()
        .map_err(|_| "No API credential is configured for the selected provider".to_string())?;
    if secret.trim().is_empty() {
        return Err("No API credential is configured for the selected provider".into());
    }
    Ok(secret)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managed_endpoint_entries_match_normalized_hosts_and_origins() {
        let url = Url::parse("https://Gateway.Example:8443/v1").unwrap();
        assert!(endpoint_allowed(
            &url,
            &[normalize_allowed_endpoint("gateway.example").unwrap()]
        ));
        assert!(endpoint_allowed(
            &url,
            &[normalize_allowed_endpoint("https://gateway.example:8443").unwrap()]
        ));
        assert!(!endpoint_allowed(
            &url,
            &[normalize_allowed_endpoint("https://gateway.example").unwrap()]
        ));
        assert!(normalize_allowed_endpoint("https://gateway.example/v1").is_err());
    }
}
