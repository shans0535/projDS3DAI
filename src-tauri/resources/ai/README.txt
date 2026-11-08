Stage the MIT-licensed llama.cpp runtimes here with runtime-provenance.json before packaging.
Bundle model/provenance.json and its license text, but do not bundle model/assistant.gguf. The application installs the pinned model under per-user app data after exact size/SHA-256 verification, or uses FORMAI_AI_MODEL for managed deployments.
Record every runtime/model source, license, version, and SHA-256 in the release SBOM. Do not bundle unknown model weights.
