Stage the MIT-licensed llama.cpp llama-cli.exe here with runtime-provenance.json before packaging.
Install a separately licensed GGUF model as model/assistant.gguf with model/provenance.json, under the app data models directory, or set FORMAI_AI_MODEL.
Record every runtime/model source, license, version, and SHA-256 in the release SBOM. Do not bundle unknown model weights.
