import getpass
import json
import threading
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

ENDPOINT = "https://nttdatasop.openai.azure.com"
CATALOG_API_VERSION = "2024-10-21"
RESULT_FILE = "vscode_agent_model_results.json"

# Reduce this if Azure returns many HTTP 429 responses.
MAX_WORKERS = 8

# Avoid printing from multiple threads simultaneously.
PRINT_LOCK = threading.Lock()


def api_request(method, path, api_key, payload=None):
    headers = {
        "api-key": api_key,
        "Content-Type": "application/json",
    }

    body = None
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")

    request = urllib.request.Request(
        url=f"{ENDPOINT}{path}",
        data=body,
        headers=headers,
        method=method,
    )

    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            raw = response.read().decode("utf-8")

            try:
                result = json.loads(raw)
            except json.JSONDecodeError:
                result = {"raw_response": raw}

            return response.status, result

    except urllib.error.HTTPError as error:
        raw = error.read().decode("utf-8", errors="replace")

        try:
            result = json.loads(raw)
        except json.JSONDecodeError:
            result = {
                "error": {
                    "message": raw or str(error),
                }
            }

        return error.code, result

    except urllib.error.URLError as error:
        return None, {
            "error": {
                "message": f"Network error: {error.reason}",
            }
        }

    except TimeoutError:
        return None, {
            "error": {
                "message": "Request timed out",
            }
        }

    except Exception as error:
        return None, {
            "error": {
                "message": f"Unexpected request error: {error}",
            }
        }


def get_error_message(result):
    if isinstance(result, dict):
        error = result.get("error")

        if isinstance(error, dict):
            message = error.get("message")
            if message:
                return str(message)

            return json.dumps(error, ensure_ascii=False)

        if error:
            return str(error)

        message = result.get("message")
        if message:
            return str(message)

    try:
        return json.dumps(result, ensure_ascii=False)
    except TypeError:
        return str(result)


def shorten(text, limit=200):
    text = " ".join(str(text).split())

    if len(text) <= limit:
        return text

    return text[: limit - 3] + "..."


def get_candidate_models(api_key):
    path = f"/openai/models?api-version={CATALOG_API_VERSION}"
    status, result = api_request("GET", path, api_key)

    if status != 200:
        raise RuntimeError(
            f"Could not read the model catalog (HTTP {status}): "
            f"{get_error_message(result)}"
        )

    candidates = {}

    for model in result.get("data", []):
        model_id = model.get("id")
        capabilities = model.get("capabilities") or {}
        lifecycle = str(
            model.get("lifecycle_status", "")
        ).lower()

        if not model_id:
            continue

        # Fine-tuned model results can appear repeatedly in this API.
        # Exclude them from the general compatibility test.
        if model.get("fine_tune"):
            continue

        if not capabilities.get("inference", False):
            continue

        # The current VS Code custom provider uses Chat Completions.
        if not capabilities.get("chat_completion", False):
            continue

        if lifecycle == "deprecated":
            continue

        # Deduplicate entries with the same model ID.
        candidates[model_id] = {
            "id": model_id,
            "lifecycle": lifecycle or "unknown",
        }

    return sorted(
        candidates.values(),
        key=lambda item: item["id"].lower(),
    )


def validate_tool_call(result):
    choices = result.get("choices")

    if not isinstance(choices, list) or not choices:
        return False, "The response contained no choices."

    message = choices[0].get("message") or {}
    tool_calls = message.get("tool_calls")

    if not isinstance(tool_calls, list) or not tool_calls:
        return (
            False,
            "The request succeeded, but the model did not return a tool call.",
        )

    tool_call = tool_calls[0]
    function = tool_call.get("function") or {}
    function_name = function.get("name")

    if function_name != "read_file":
        return (
            False,
            f"The model called an unexpected tool: {function_name!r}",
        )

    raw_arguments = function.get("arguments", "{}")

    if isinstance(raw_arguments, dict):
        arguments = raw_arguments
    else:
        try:
            arguments = json.loads(raw_arguments)
        except (json.JSONDecodeError, TypeError):
            return (
                False,
                "The model returned invalid JSON tool arguments: "
                f"{raw_arguments!r}",
            )

    path = arguments.get("path")

    if path != "app.py":
        return (
            False,
            "Tool calling worked, but the path was unexpected: "
            f"{path!r}",
        )

    return True, "Chat Completions and tool calling succeeded."


def test_agent_tool_call(model_id, api_key):
    payload = {
        "model": model_id,
        "messages": [
            {
                "role": "system",
                "content": (
                    "You are a coding agent. When the user asks you to "
                    "read a file, call the read_file tool."
                ),
            },
            {
                "role": "user",
                "content": "Read the file named app.py.",
            },
        ],
        "tools": [
            {
                "type": "function",
                "function": {
                    "name": "read_file",
                    "description": (
                        "Read a text file from the current workspace."
                    ),
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "path": {
                                "type": "string",
                                "description": (
                                    "Workspace-relative path of the file."
                                ),
                            }
                        },
                        "required": ["path"],
                        "additionalProperties": False,
                    },
                },
            }
        ],
        "tool_choice": {
            "type": "function",
            "function": {
                "name": "read_file",
            },
        },
        "max_completion_tokens": 128,
    }

    status, result = api_request(
        "POST",
        "/openai/v1/chat/completions",
        api_key,
        payload,
    )

    if status != 200:
        return {
            "working": False,
            "status": status,
            "reason": get_error_message(result),
        }

    working, reason = validate_tool_call(result)

    return {
        "working": working,
        "status": status,
        "reason": reason,
    }


def test_model(model, api_key):
    model_id = model["id"]

    try:
        result = test_agent_tool_call(model_id, api_key)
    except Exception as error:
        result = {
            "working": False,
            "status": None,
            "reason": f"Unexpected model-test error: {error}",
        }

    return {
        "model": model_id,
        "lifecycle": model["lifecycle"],
        **result,
    }


def print_result(completed, total, record):
    model_id = record["model"]
    prefix = f"[{completed}/{total}] {model_id}"

    with PRINT_LOCK:
        if record["working"]:
            print(f"{prefix}: AGENT COMPATIBLE")
            return

        print(
            f"{prefix}: FAILED "
            f"(HTTP {record['status']}): "
            f"{shorten(record['reason'])}"
        )


def save_results(results):
    sorted_results = sorted(
        results,
        key=lambda item: item["model"].lower(),
    )

    with open(RESULT_FILE, "w", encoding="utf-8") as output:
        json.dump(
            sorted_results,
            output,
            indent=2,
            ensure_ascii=False,
        )


def main():
    print("VS Code Agent-compatible Azure model tester")
    print(f"Endpoint: {ENDPOINT}")
    print(
        "\nThis sends one small, potentially billable request for "
        "each candidate model."
    )

    api_key = getpass.getpass(
        "Enter Azure OpenAI API key (hidden): "
    ).strip()

    if not api_key:
        print("No API key entered.")
        return

    print("\nLoading inference-capable Chat Completions models...")

    try:
        models = get_candidate_models(api_key)
    except RuntimeError as error:
        print(error)
        return

    if not models:
        print(
            "The catalog returned no non-deprecated, "
            "Chat Completions-capable inference models."
        )
        return

    worker_count = min(MAX_WORKERS, len(models))

    print(f"Found {len(models)} candidate models.")
    print(f"Running {worker_count} model tests concurrently.")
    print("Press Ctrl+C to stop.\n")

    results = []
    completed = 0

    executor = ThreadPoolExecutor(max_workers=worker_count)

    try:
        future_to_model = {
            executor.submit(test_model, model, api_key): model["id"]
            for model in models
        }

        for future in as_completed(future_to_model):
            model_id = future_to_model[future]
            completed += 1

            try:
                record = future.result()
            except Exception as error:
                record = {
                    "model": model_id,
                    "lifecycle": "unknown",
                    "working": False,
                    "status": None,
                    "reason": f"Worker failed: {error}",
                }

            results.append(record)
            print_result(completed, len(models), record)

    except KeyboardInterrupt:
        print("\nStopping new work; active HTTP requests may finish shortly.")

        for future in future_to_model:
            future.cancel()

    finally:
        executor.shutdown(wait=True, cancel_futures=True)

    if not results:
        print("No tests completed.")
        return

    save_results(results)

    working_models = sorted(
        [
            record["model"]
            for record in results
            if record["working"]
        ],
        key=str.lower,
    )

    rate_limited = sorted(
        [
            record["model"]
            for record in results
            if record["status"] == 429
        ],
        key=str.lower,
    )

    print("\n" + "=" * 72)
    print("MODELS COMPATIBLE WITH THE CURRENT VS CODE AGENT PROVIDER")
    print("=" * 72)

    if working_models:
        for model_id in working_models:
            print(model_id)
    else:
        print("No model passed the tool-calling test.")

    if rate_limited:
        print("\nModels that could not be determined because of HTTP 429:")
        for model_id in rate_limited:
            print(model_id)

        print(
            f"\nReduce MAX_WORKERS from {MAX_WORKERS} to 4 or 2 "
            "and run the script again."
        )

    deployment_not_found = [
        record
        for record in results
        if (
            record["status"] == 404
            or "deployment" in record["reason"].lower()
            and "not found" in record["reason"].lower()
        )
    ]

    if not working_models and deployment_not_found:
        print(
            "\nThe catalog model names may not match the resource's "
            "deployment names. An inference API key cannot reliably "
            "discover custom deployment names."
        )

    print(f"\nDetailed results saved to {RESULT_FILE}")


if __name__ == "__main__":
    main()