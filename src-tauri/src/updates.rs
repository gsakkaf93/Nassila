use std::path::Path;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::UpdaterExt;

use crate::net_proxy::validate_external_url;
use crate::state::AppState;

const GITHUB_RELEASES_API: &str = "https://api.github.com/repos/gsakkaf93/Nassila/releases/latest";
pub const UPDATE_PROGRESS_EVENT: &str = "app:update-download-progress";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckInfo {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub can_auto_update: bool,
    pub install_flavor: String,
    pub release_url: Option<String>,
    pub release_notes: Option<String>,
    pub published_at: Option<String>,
    pub status: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressPayload {
    pub stage: String,
    pub bytes_downloaded: u64,
    pub total_bytes: Option<u64>,
}

pub fn detect_install_flavor_from_path(exe_path: &Path) -> &'static str {
    let dir = exe_path.parent();
    if let Some(d) = dir {
        // NSIS per-user/per-machine installers always place uninstall.exe beside the app binary.
        if d.join("uninstall.exe").is_file() {
            return "nsis";
        }
        let lower = d.to_string_lossy().to_ascii_lowercase();
        if lower.contains("\\program files\\nassila")
            || lower.contains("\\program files (x86)\\nassila")
        {
            return "msi";
        }
        if lower.contains("\\appdata\\local\\nassila")
            || lower.contains("\\appdata\\local\\programs\\nassila")
        {
            return "nsis";
        }
    }
    "portable"
}

fn current_install_flavor() -> &'static str {
    std::env::current_exe()
        .ok()
        .map(|p| detect_install_flavor_from_path(&p))
        .unwrap_or("portable")
}

fn parse_semver_tuple(raw: &str) -> Option<(u64, u64, u64, bool)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let (core, is_prerelease) = match trimmed.split_once('-') {
        Some((c, _)) => (c, true),
        None => (trimmed, false),
    };
    let core = core.split('+').next().unwrap_or(core);
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    Some((major, minor, patch, is_prerelease))
}

pub fn is_newer_semver(current: &str, candidate: &str) -> bool {
    let (Some(cur), Some(cand)) = (parse_semver_tuple(current), parse_semver_tuple(candidate))
    else {
        return false;
    };
    let cur_ver = (cur.0, cur.1, cur.2);
    let cand_ver = (cand.0, cand.1, cand.2);
    if cand_ver != cur_ver {
        return cand_ver > cur_ver;
    }
    // Matching numeric versions: final release beats prerelease.
    cur.3 && !cand.3
}

pub fn validate_public_external_link(raw: &str) -> Result<String, String> {
    let parsed = validate_external_url(raw, false, false)?;
    Ok(parsed.as_str().to_owned())
}

#[tauri::command]
pub async fn app_check_for_updates(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UpdateCheckInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_owned();
    let flavor = current_install_flavor().to_owned();

    // Probe signed Tauri updater manifest (latest.json) on non-portable installs.
    let mut signed_update: Option<(String, Option<String>)> = None;
    if flavor != "portable"
        && let Ok(updater) = app.updater()
        && let Ok(Some(upd)) = updater.check().await
    {
        signed_update = Some((upd.version.clone(), upd.body.clone()));
    }

    let resp = match state
        .http_client
        .get(GITHUB_RELEASES_API)
        .header("user-agent", format!("Nassila/{current}"))
        .header("accept", "application/vnd.github+json")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            if let Some((ver, body)) = signed_update {
                return Ok(UpdateCheckInfo {
                    current_version: current,
                    latest_version: Some(format!("v{ver}")),
                    update_available: true,
                    can_auto_update: true,
                    install_flavor: flavor,
                    release_url: Some(format!(
                        "https://github.com/gsakkaf93/Nassila/releases/tag/v{ver}"
                    )),
                    release_notes: body.map(|s| s.chars().take(4000).collect()),
                    published_at: None,
                    status: "update_available".to_owned(),
                    error: None,
                });
            }
            return Ok(UpdateCheckInfo {
                current_version: current,
                latest_version: None,
                update_available: false,
                can_auto_update: false,
                install_flavor: flavor,
                release_url: None,
                release_notes: None,
                published_at: None,
                status: "error".to_owned(),
                error: Some(format!("Unable to reach GitHub: {e}")),
            });
        }
    };

    if resp.status().as_u16() == 404 {
        return Ok(UpdateCheckInfo {
            current_version: current.clone(),
            latest_version: Some(current),
            update_available: false,
            can_auto_update: false,
            install_flavor: flavor,
            release_url: None,
            release_notes: None,
            published_at: None,
            status: "up_to_date".to_owned(),
            error: None,
        });
    }

    if !resp.status().is_success() {
        return Ok(UpdateCheckInfo {
            current_version: current,
            latest_version: None,
            update_available: false,
            can_auto_update: false,
            install_flavor: flavor,
            release_url: None,
            release_notes: None,
            published_at: None,
            status: "error".to_owned(),
            error: Some(format!("GitHub returned HTTP {}", resp.status())),
        });
    }

    let data: serde_json::Value = match resp.json().await {
        Ok(v) => v,
        Err(e) => {
            return Ok(UpdateCheckInfo {
                current_version: current,
                latest_version: None,
                update_available: false,
                can_auto_update: false,
                install_flavor: flavor,
                release_url: None,
                release_notes: None,
                published_at: None,
                status: "error".to_owned(),
                error: Some(format!("Invalid release payload: {e}")),
            });
        }
    };

    let tag = data
        .get("tag_name")
        .and_then(|v| v.as_str())
        .map(str::to_owned);
    let release_url = data
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(str::to_owned);
    let release_notes = data
        .get("body")
        .and_then(|v| v.as_str())
        .map(|s| s.chars().take(4000).collect::<String>());
    let published_at = data
        .get("published_at")
        .and_then(|v| v.as_str())
        .map(str::to_owned);

    let update_available = tag
        .as_deref()
        .is_some_and(|latest| is_newer_semver(&current, latest))
        || signed_update.is_some();
    let can_auto_update = signed_update.is_some() && flavor != "portable";
    let status = if update_available {
        "update_available"
    } else {
        "up_to_date"
    }
    .to_owned();

    Ok(UpdateCheckInfo {
        current_version: current,
        latest_version: tag.or_else(|| signed_update.map(|(v, _)| format!("v{v}"))),
        update_available,
        can_auto_update,
        install_flavor: flavor,
        release_url,
        release_notes,
        published_at,
        status,
        error: None,
    })
}

#[tauri::command]
pub async fn app_install_update(app: AppHandle) -> Result<(), String> {
    if current_install_flavor() == "portable" {
        return Err(
            "In-app updates require the installed NSIS or MSI version of Nassila.".to_owned(),
        );
    }

    let updater = app
        .updater()
        .map_err(|e| format!("Updater initialization failed: {e}"))?;
    let Some(update) = updater
        .check()
        .await
        .map_err(|e| format!("Update check failed: {e}"))?
    else {
        return Err("No signed update package is available for this version.".to_owned());
    };

    let mut downloaded = 0u64;
    let mut last_emit = 0u64;
    let app_for_progress = app.clone();
    let app_for_install = app.clone();

    update
        .download_and_install(
            move |chunk_len, content_len| {
                downloaded += chunk_len as u64;
                if downloaded - last_emit >= 131_072 || content_len == Some(downloaded) {
                    last_emit = downloaded;
                    let _ = app_for_progress.emit(
                        UPDATE_PROGRESS_EVENT,
                        UpdateProgressPayload {
                            stage: "downloading".to_owned(),
                            bytes_downloaded: downloaded,
                            total_bytes: content_len,
                        },
                    );
                }
            },
            move || {
                let _ = app_for_install.emit(
                    UPDATE_PROGRESS_EVENT,
                    UpdateProgressPayload {
                        stage: "installing".to_owned(),
                        bytes_downloaded: 0,
                        total_bytes: None,
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("Failed to download or verify update: {e}"))?;

    app.restart();
}

#[tauri::command]
pub fn app_open_external_url(url: String) -> Result<(), String> {
    let safe_url = validate_public_external_link(&url)?;

    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("rundll32")
        .arg("url.dll,FileProtocolHandler")
        .arg(&safe_url)
        .spawn()
        .map_err(|e| format!("Failed to open browser: {e}"));

    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open")
        .arg(&safe_url)
        .spawn()
        .map_err(|e| format!("Failed to open browser: {e}"));

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let status = std::process::Command::new("xdg-open")
        .arg(&safe_url)
        .spawn()
        .map_err(|e| format!("Failed to open browser: {e}"));

    status.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_v_prefix_and_prerelease() {
        assert!(is_newer_semver("3.0.0", "v3.0.1"));
        assert!(is_newer_semver("3.0.0", "3.1.0"));
        assert!(is_newer_semver("2.2.0", "v3.0.0"));
        assert!(!is_newer_semver("3.0.0", "v3.0.0"));
        assert!(!is_newer_semver("3.0.0", "v2.9.9"));
        assert!(!is_newer_semver("3.0.0", "v3.0.0-beta.1"));
        assert!(is_newer_semver("3.0.0-beta.1", "3.0.0"));
    }

    #[test]
    fn install_flavor_detection_classifies_msi_nsis_and_portable() {
        assert_eq!(
            detect_install_flavor_from_path(Path::new(r"C:\Program Files\Nassila\nassila-desktop.exe")),
            "msi"
        );
        assert_eq!(
            detect_install_flavor_from_path(Path::new(
                r"C:\Users\alice\AppData\Local\Nassila\nassila-desktop.exe"
            )),
            "nsis"
        );
        assert_eq!(
            detect_install_flavor_from_path(Path::new(r"D:\Tools\nassila-portable.exe")),
            "portable"
        );
    }

    #[test]
    fn external_link_validator_allows_public_https_only() {
        assert!(validate_public_external_link("https://github.com/gsakkaf93/Nassila/releases/tag/v3.0.0").is_ok());
        assert!(validate_public_external_link("https://doi.org/10.1038/s41586-019-1390-1").is_ok());
        assert!(validate_public_external_link("https://huggingface.co/ieasybooks-org/waraqa").is_ok());
        assert!(validate_public_external_link("http://github.com/gsakkaf93/Nassila").is_err());
        assert!(validate_public_external_link("https://127.0.0.1:8080/foo").is_err());
        assert!(validate_public_external_link("https://192.168.1.1/admin").is_err());
        assert!(validate_public_external_link("file:///C:/Windows/System32/calc.exe").is_err());
    }
}
