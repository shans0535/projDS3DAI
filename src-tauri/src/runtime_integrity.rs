use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{fs::File, io::Read, path::Path};

const RUNTIME_MANIFEST: &[u8] = include_bytes!("../resources/runtime-manifest.json");
const MANAGED_OVERRIDE_POLICY: &str = "FORMAI_MANAGED_EXECUTABLE_OVERRIDES";

#[derive(Deserialize)]
struct ManifestEntry {
    path: String,
    bytes: u64,
    sha256: String,
}

pub(crate) fn executable_overrides_allowed() -> bool {
    override_allowed(
        cfg!(any(debug_assertions, test)),
        std::env::var_os(MANAGED_OVERRIDE_POLICY).as_deref(),
    )
}

fn override_allowed(debug_or_test: bool, policy: Option<&std::ffi::OsStr>) -> bool {
    debug_or_test || policy.is_some_and(|value| value == "1")
}

pub(crate) fn verify_packaged_executable(path: &Path, manifest_path: &str) -> Result<(), String> {
    let manifest = RUNTIME_MANIFEST
        .strip_prefix(&[0xef, 0xbb, 0xbf])
        .unwrap_or(RUNTIME_MANIFEST);
    let entries: Vec<ManifestEntry> = serde_json::from_slice(manifest)
        .map_err(|_| "Packaged runtime trust manifest is invalid".to_string())?;
    let entry = entries
        .iter()
        .find(|entry| entry.path == manifest_path)
        .ok_or_else(|| {
            format!("Executable is not trusted by the runtime manifest: {manifest_path}")
        })?;
    verify_file(path, entry.bytes, &entry.sha256)
}

fn verify_file(path: &Path, expected_bytes: u64, expected_sha256: &str) -> Result<(), String> {
    let metadata = std::fs::metadata(path)
        .map_err(|error| format!("Unable to inspect runtime executable: {error}"))?;
    if !metadata.is_file() {
        return Err("Runtime executable is not a regular file".into());
    }
    if metadata.len() != expected_bytes {
        return Err(format!(
            "Runtime executable size mismatch (expected {expected_bytes}, found {})",
            metadata.len()
        ));
    }

    let mut file =
        File::open(path).map_err(|error| format!("Unable to open runtime executable: {error}"))?;
    let mut digest = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("Unable to read runtime executable: {error}"))?;
        if read == 0 {
            break;
        }
        digest.update(&buffer[..read]);
    }
    let actual = format!("{:x}", digest.finalize());
    if actual != expected_sha256 {
        return Err("Runtime executable SHA-256 mismatch".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{ffi::OsStr, fs};

    fn test_path(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "formai-runtime-integrity-{}-{name}",
            std::process::id()
        ))
    }

    #[test]
    fn verifies_size_and_sha256_together() {
        let path = test_path("valid.bin");
        fs::write(&path, b"trusted executable").unwrap();
        let digest = format!("{:x}", Sha256::digest(b"trusted executable"));
        assert!(verify_file(&path, 18, &digest).is_ok());
        assert!(verify_file(&path, 17, &digest).is_err());
        assert!(verify_file(&path, 18, &"0".repeat(64)).is_err());
        let _ = fs::remove_file(path);
    }

    #[test]
    fn rejects_unknown_manifest_paths() {
        let path = test_path("unknown.exe");
        fs::write(&path, b"anything").unwrap();
        assert!(verify_packaged_executable(&path, "unknown/tool.exe").is_err());
        let _ = fs::remove_file(path);
    }

    #[test]
    fn manifest_authenticates_packaged_launch_targets() {
        let resources = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
        for relative in [
            "ai/cpu/llama-cli.exe",
            "ai/vulkan/llama-cli.exe",
            "render/formai-render-worker.exe",
        ] {
            let path = resources.join(relative.replace('/', std::path::MAIN_SEPARATOR_STR));
            if path.is_file() {
                verify_packaged_executable(&path, relative).unwrap();
            }
        }
    }

    #[test]
    fn release_overrides_require_exact_managed_opt_in() {
        assert!(!override_allowed(false, None));
        assert!(!override_allowed(false, Some(OsStr::new("true"))));
        assert!(override_allowed(false, Some(OsStr::new("1"))));
        assert!(override_allowed(true, None));
    }
}
