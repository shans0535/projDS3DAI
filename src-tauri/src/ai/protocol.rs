use super::{INSTRUCTION, MAX_CONTEXT_BYTES, MAX_PROMPT_BYTES};
use serde_json::{Value, json};
use std::sync::OnceLock;

const CONTRACT_JSON: &str = include_str!("../../../src/ai-tool-contract.json");

fn contract() -> &'static Value {
    static CONTRACT: OnceLock<Value> = OnceLock::new();
    CONTRACT.get_or_init(|| {
        serde_json::from_str(CONTRACT_JSON).expect("shared AI tool contract must be valid JSON")
    })
}

fn transaction_schema() -> Value {
    contract()
        .get("transactionSchema")
        .cloned()
        .expect("shared AI contract must contain transactionSchema")
}

pub(super) fn model_transaction_schema(revision: Option<&str>) -> Value {
    let mut schema = transaction_schema();
    if let Some(revision) = revision {
        schema["properties"]["expectedUpdatedAt"] = json!({"const": revision});
    }
    schema
}

fn resolve_schema(schema: &Value) -> Result<&Value, String> {
    let Some(reference) = schema.get("$ref").and_then(Value::as_str) else {
        return Ok(schema);
    };
    let name = reference
        .strip_prefix("#/$defs/")
        .ok_or("AI contract contains an unsupported reference")?;
    contract()
        .pointer(&format!("/transactionSchema/$defs/{name}"))
        .ok_or_else(|| format!("AI contract reference {reference} does not exist"))
}

fn number(value: &Value) -> Option<f64> {
    value.as_f64().filter(|value| value.is_finite())
}

fn matches_schema(value: &Value, unresolved: &Value) -> Result<bool, String> {
    let schema = resolve_schema(unresolved)?;
    if let Some(expected) = schema.get("const")
        && value != expected
    {
        return Ok(false);
    }
    if let Some(values) = schema.get("enum").and_then(Value::as_array)
        && !values.contains(value)
    {
        return Ok(false);
    }
    if let Some(candidates) = schema.get("oneOf").and_then(Value::as_array) {
        let mut count = 0;
        for candidate in candidates {
            if matches_schema(value, candidate)? {
                count += 1;
            }
        }
        return Ok(count == 1);
    }
    match schema.get("type").and_then(Value::as_str) {
        Some("number") => {
            let Some(value) = number(value) else {
                return Ok(false);
            };
            if let Some(minimum) = schema.get("minimum").and_then(number)
                && value < minimum
            {
                return Ok(false);
            }
            if let Some(maximum) = schema.get("maximum").and_then(number)
                && value > maximum
            {
                return Ok(false);
            }
            if let Some(minimum) = schema.get("exclusiveMinimum").and_then(number)
                && value <= minimum
            {
                return Ok(false);
            }
        }
        Some("string") => {
            let Some(value) = value.as_str() else {
                return Ok(false);
            };
            if let Some(minimum) = schema.get("minLength").and_then(Value::as_u64)
                && value.chars().count() < minimum as usize
            {
                return Ok(false);
            }
            if let Some(maximum) = schema.get("maxLength").and_then(Value::as_u64)
                && value.chars().count() > maximum as usize
            {
                return Ok(false);
            }
        }
        Some("array") => {
            let Some(items) = value.as_array() else {
                return Ok(false);
            };
            if let Some(minimum) = schema.get("minItems").and_then(Value::as_u64)
                && items.len() < minimum as usize
            {
                return Ok(false);
            }
            if let Some(maximum) = schema.get("maxItems").and_then(Value::as_u64)
                && items.len() > maximum as usize
            {
                return Ok(false);
            }
            if let Some(prefix) = schema.get("prefixItems").and_then(Value::as_array) {
                if items.len() != prefix.len() {
                    return Ok(false);
                }
                for (item, child) in items.iter().zip(prefix) {
                    if !matches_schema(item, child)? {
                        return Ok(false);
                    }
                }
            }
            if let Some(child) = schema.get("items") {
                for item in items {
                    if !matches_schema(item, child)? {
                        return Ok(false);
                    }
                }
            }
        }
        Some("object") => {
            let Some(object) = value.as_object() else {
                return Ok(false);
            };
            if let Some(required) = schema.get("required").and_then(Value::as_array)
                && required
                    .iter()
                    .filter_map(Value::as_str)
                    .any(|key| !object.contains_key(key))
            {
                return Ok(false);
            }
            if let Some(minimum) = schema.get("minProperties").and_then(Value::as_u64)
                && object.len() < minimum as usize
            {
                return Ok(false);
            }
            let properties = schema.get("properties").and_then(Value::as_object);
            if schema.get("additionalProperties").and_then(Value::as_bool) == Some(false)
                && object
                    .keys()
                    .any(|key| properties.is_none_or(|items| !items.contains_key(key)))
            {
                return Ok(false);
            }
            if let Some(properties) = properties {
                for (key, child) in properties {
                    if let Some(child_value) = object.get(key)
                        && !matches_schema(child_value, child)?
                    {
                        return Ok(false);
                    }
                }
            }
        }
        Some(_) => return Err("AI contract contains an unsupported JSON type".into()),
        None => {}
    }
    Ok(true)
}

fn validate_context(context: &Value) -> Result<String, String> {
    if context.get("schemaVersion").and_then(Value::as_u64) != Some(1) {
        return Err("Unsupported AI context schema".into());
    }
    let scope = context
        .get("scope")
        .and_then(Value::as_str)
        .ok_or("AI context is missing its disclosure scope")?;
    if !["selected", "active_level", "summary", "whole_project"].contains(&scope) {
        return Err("AI context has an unsupported disclosure scope".into());
    }
    let revision = context
        .pointer("/project/revision")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or("AI context is missing the project revision")?
        .to_owned();
    let allowed_tools = contract()
        .get("readOnlyTools")
        .and_then(Value::as_array)
        .expect("shared AI contract must contain readOnlyTools")
        .iter()
        .filter_map(|tool| tool.get("name").and_then(Value::as_str))
        .collect::<Vec<_>>();
    let tools = context
        .get("readOnlyToolResults")
        .and_then(Value::as_array)
        .ok_or("AI context is missing read-only tool results")?;
    if tools.len() > allowed_tools.len() {
        return Err("AI context contains too many read-only tool results".into());
    }
    for tool in tools {
        let object = tool
            .as_object()
            .ok_or("AI read-only tool result must be an object")?;
        if object
            .keys()
            .any(|key| !["name", "result", "truncated"].contains(&key.as_str()))
        {
            return Err("AI read-only tool result contains unsupported fields".into());
        }
        let name = tool
            .get("name")
            .and_then(Value::as_str)
            .ok_or("AI read-only tool result is missing its name")?;
        if !allowed_tools.contains(&name) {
            return Err(format!("AI read-only tool {name} is not allowed"));
        }
        if tool.get("result").is_none() {
            return Err("AI read-only tool result is missing its result".into());
        }
    }
    Ok(revision)
}

pub(super) fn prepare_request(prompt: &str, context_json: &str) -> Result<(Value, String), String> {
    if prompt.trim().is_empty() || prompt.len() > MAX_PROMPT_BYTES {
        return Err("AI prompt is empty or exceeds 8 KiB".into());
    }
    if context_json.len() > MAX_CONTEXT_BYTES {
        return Err("AI project context exceeds 2 MiB".into());
    }
    let context: Value = serde_json::from_str(context_json)
        .map_err(|_| "AI project context is not valid JSON".to_string())?;
    let revision = validate_context(&context)?;
    Ok((
        json!({
            "instruction": INSTRUCTION,
            "userRequest": prompt,
            "context": context,
            "readOnlyToolCatalog": contract()["readOnlyTools"],
            "mutationContractVersion": contract()["schemaVersion"]
        }),
        revision,
    ))
}

pub(super) fn extract_json(output: &str) -> Result<Value, String> {
    let mut objects = Vec::new();
    let mut start = None;
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;

    for (index, character) in output.char_indices() {
        if depth == 0 {
            if character == '{' {
                start = Some(index);
                depth = 1;
                in_string = false;
                escaped = false;
            }
            continue;
        }
        if in_string {
            if escaped {
                escaped = false;
            } else if character == '\\' {
                escaped = true;
            } else if character == '"' {
                in_string = false;
            }
            continue;
        }
        match character {
            '"' => in_string = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0
                    && let Some(object_start) = start.take()
                {
                    objects.push(&output[object_start..index + character.len_utf8()]);
                }
            }
            _ => {}
        }
    }

    if objects.is_empty() {
        return Err("AI response did not contain complete JSON".into());
    }
    objects
        .into_iter()
        .rev()
        .find_map(|candidate| serde_json::from_str(candidate).ok())
        .ok_or_else(|| "AI response did not contain a valid JSON object".into())
}

pub(super) fn validate_proposal(value: &Value, revision: &str) -> Result<(), String> {
    if !matches_schema(value, &transaction_schema())? {
        return Err("AI proposal does not match the constrained tool contract".into());
    }
    if value.get("expectedUpdatedAt").and_then(Value::as_str) != Some(revision) {
        return Err("AI proposal does not target the current project revision".into());
    }
    Ok(())
}
