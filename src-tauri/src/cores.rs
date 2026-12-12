// cores.rs — Multi-core engine support (sing-box, Xray-core, Mihomo / Clash Meta):
// - Xray-core JSON config generator (with Fragment, Mux, Sniffing, Split DNS, Domain Strategy)
// - Mihomo (Clash Meta) JSON/YAML config generator (with TUN, FakeIP, Proxy Groups, Clash API)
// - Managed core binary resolution (<app_config_dir>/cores/)
// - GitHub Releases version checker & automatic binary downloader/extractor (.zip / .tar.gz / .gz)

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;
use tauri::{AppHandle, Manager};

use crate::config::{
    normalize_utls_fingerprint, parse_custom_hosts, parse_list_items, AppSettings, GenerateOptions,
    Protocol, VlessServer,
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// ===========================================================================
// Public Types
// ===========================================================================

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CoreStatus {
    pub core: String,
    pub name: String,
    pub installed: bool,
    pub version: Option<String>,
    pub path: Option<String>,
    pub managed: bool,
    pub supported_on_platform: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CoreUpdateInfo {
    pub core: String,
    pub repo: String,
    pub latest_version: String,
    pub installed_version: Option<String>,
    pub update_available: bool,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub size_bytes: u64,
    pub release_notes_url: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CoreDownloadResult {
    pub core: String,
    pub version: String,
    pub path: String,
}

// ===========================================================================
// Core Paths & Version Detection
// ===========================================================================

pub fn cores_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Cannot resolve app config dir: {}", e))?
        .join("cores");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create cores dir: {}", e))?;
    Ok(dir)
}

pub fn core_binary_filename(core: &str) -> String {
    let base = match core {
        "xray" => "xray",
        "mihomo" => "mihomo",
        _ => "sing-box",
    };
    format!("{}{}", base, std::env::consts::EXE_SUFFIX)
}

pub fn managed_core_path(app: &AppHandle, core: &str) -> Result<PathBuf, String> {
    Ok(cores_dir(app)?.join(core_binary_filename(core)))
}

/// Resolve the executable path for `sing-box`, `xray`, or `mihomo`.
/// User-downloaded managed cores in `<app_config_dir>/cores/` take precedence
/// over bundled sidecars so GitHub core updates take effect immediately.
pub fn resolve_core_binary(app: &AppHandle, core: &str) -> Result<PathBuf, String> {
    if let Ok(managed) = managed_core_path(app, core) {
        if managed.exists() {
            return Ok(managed);
        }
    }

    match core {
        "sing-box" => crate::vpn::singbox_binary_path(app),
        "xray" => {
            if let Ok(p) = which::which("xray") {
                return Ok(p);
            }
            if let Ok(p) = which::which("xray.exe") {
                return Ok(p);
            }
            Err(
                "Xray-core is not installed yet. Open Settings -> Tunnel -> Core Engine and click Download Xray-core."
                    .to_string(),
            )
        }
        "mihomo" => {
            if let Ok(p) = which::which("mihomo") {
                return Ok(p);
            }
            if let Ok(p) = which::which("mihomo.exe") {
                return Ok(p);
            }
            Err(
                "Mihomo (Clash Meta) is not installed yet. Open Settings -> Tunnel -> Core Engine and click Download Mihomo."
                    .to_string(),
            )
        }
        other => Err(format!("Unsupported core engine: {}", other)),
    }
}

fn run_version_capture(bin: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(bin);
    cmd.args(args).stdin(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().ok()?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    let combined = if stdout.trim().is_empty() {
        stderr
    } else {
        stdout
    };
    let first = combined.lines().next()?.trim().to_string();
    if first.is_empty() {
        None
    } else {
        Some(first)
    }
}

pub fn detect_core_version(core: &str, bin: &Path) -> Option<String> {
    match core {
        "sing-box" => {
            let line = run_version_capture(bin, &["version"])?;
            Some(
                line.strip_prefix("sing-box version ")
                    .unwrap_or(&line)
                    .trim()
                    .to_string(),
            )
        }
        "xray" => {
            let line = run_version_capture(bin, &["version"])?;
            // Example: "Xray 25.1.30 (Xray, Penetrates Everything.) ..."
            let mut parts = line.split_whitespace();
            let _ = parts.next();
            parts
                .next()
                .map(|v| v.trim_start_matches('v').to_string())
                .or(Some(line))
        }
        "mihomo" => {
            let line = run_version_capture(bin, &["-v"])?;
            // Example: "Mihomo Meta v1.19.3 windows amd64 ..."
            for tok in line.split_whitespace() {
                if tok.starts_with('v')
                    && tok.len() > 1
                    && tok.as_bytes()[1].is_ascii_digit()
                {
                    return Some(tok.trim_start_matches('v').to_string());
                }
            }
            Some(line)
        }
        _ => None,
    }
}

fn core_repo(core: &str) -> Result<(&'static str, &'static str), String> {
    match core {
        "sing-box" => Ok(("SagerNet/sing-box", "sing-box")),
        "xray" => Ok(("XTLS/Xray-core", "Xray-core")),
        "mihomo" => Ok(("MetaCubeX/mihomo", "Mihomo (Clash Meta)")),
        other => Err(format!("Unknown core engine: {}", other)),
    }
}

#[tauri::command]
pub fn get_installed_cores(app: AppHandle) -> Vec<CoreStatus> {
    let is_mobile = cfg!(any(target_os = "android", target_os = "ios"));
    let specs = [
        ("sing-box", "sing-box"),
        ("xray", "Xray-core"),
        ("mihomo", "Mihomo (Clash Meta)"),
    ];
    specs
        .into_iter()
        .map(|(id, name)| {
            let supported = !is_mobile || id == "sing-box";
            if is_mobile && id == "sing-box" {
                return CoreStatus {
                    core: id.to_string(),
                    name: name.to_string(),
                    installed: true,
                    version: Some("bundled".to_string()),
                    path: Some("libsingbox.so".to_string()),
                    managed: false,
                    supported_on_platform: true,
                };
            }
            let managed_exists = managed_core_path(&app, id)
                .map(|p| p.exists())
                .unwrap_or(false);
            match resolve_core_binary(&app, id) {
                Ok(path) => {
                    let version = detect_core_version(id, &path);
                    CoreStatus {
                        core: id.to_string(),
                        name: name.to_string(),
                        installed: true,
                        version,
                        path: Some(path.to_string_lossy().to_string()),
                        managed: managed_exists,
                        supported_on_platform: supported,
                    }
                }
                Err(_) => CoreStatus {
                    core: id.to_string(),
                    name: name.to_string(),
                    installed: false,
                    version: None,
                    path: None,
                    managed: false,
                    supported_on_platform: supported,
                },
            }
        })
        .collect()
}

// ===========================================================================
// GitHub Releases Asset Matching & Auto-Downloader
// ===========================================================================

#[derive(Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(Deserialize)]
struct GhRelease {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    assets: Vec<GhAsset>,
}

fn select_platform_asset<'a>(core: &str, assets: &'a [GhAsset]) -> Option<&'a GhAsset> {
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;

    match core {
        "sing-box" => {
            let (os_key, arch_key, ext) = match (os, arch) {
                ("windows", "x86_64") => ("windows", "amd64", ".zip"),
                ("windows", "aarch64") => ("windows", "arm64", ".zip"),
                ("macos", "aarch64") => ("darwin", "arm64", ".tar.gz"),
                ("macos", "x86_64") => ("darwin", "amd64", ".tar.gz"),
                ("linux", "x86_64") => ("linux", "amd64", ".tar.gz"),
                ("linux", "aarch64") => ("linux", "arm64", ".tar.gz"),
                _ => return None,
            };
            let exact_suffix = format!("-{}-{}{}", os_key, arch_key, ext);
            assets
                .iter()
                .find(|a| {
                    let n = a.name.to_lowercase();
                    n.ends_with(&exact_suffix) && !n.contains("musl") && !n.contains("legacy")
                })
                .or_else(|| {
                    assets.iter().find(|a| {
                        let n = a.name.to_lowercase();
                        n.contains(os_key) && n.contains(arch_key) && n.ends_with(ext)
                    })
                })
        }
        "xray" => {
            let target = match (os, arch) {
                ("windows", "x86_64") => "xray-windows-64.zip",
                ("windows", "aarch64") => "xray-windows-arm64-v8a.zip",
                ("macos", "aarch64") => "xray-macos-arm64-v8a.zip",
                ("macos", "x86_64") => "xray-macos-64.zip",
                ("linux", "x86_64") => "xray-linux-64.zip",
                ("linux", "aarch64") => "xray-linux-arm64-v8a.zip",
                _ => return None,
            };
            assets.iter().find(|a| a.name.eq_ignore_ascii_case(target))
        }
        "mihomo" => {
            let (patterns, ext): (&[&str], &str) = match (os, arch) {
                ("windows", "x86_64") => (
                    &[
                        "mihomo-windows-amd64-compatible-v",
                        "mihomo-windows-amd64-v1-v",
                        "mihomo-windows-amd64-v",
                    ],
                    ".zip",
                ),
                ("windows", "aarch64") => (&["mihomo-windows-arm64-v"], ".zip"),
                ("macos", "aarch64") => (&["mihomo-darwin-arm64-v"], ".gz"),
                ("macos", "x86_64") => (
                    &["mihomo-darwin-amd64-compatible-v", "mihomo-darwin-amd64-v1-v", "mihomo-darwin-amd64-v"],
                    ".gz",
                ),
                ("linux", "x86_64") => (
                    &["mihomo-linux-amd64-compatible-v", "mihomo-linux-amd64-v1-v", "mihomo-linux-amd64-v"],
                    ".gz",
                ),
                ("linux", "aarch64") => (&["mihomo-linux-arm64-v"], ".gz"),
                _ => return None,
            };
            for pat in patterns {
                if let Some(a) = assets.iter().find(|a| {
                    let n = a.name.to_lowercase();
                    n.starts_with(pat)
                        && n.ends_with(ext)
                        && !n.contains("go120")
                        && !n.contains("cgo")
                }) {
                    return Some(a);
                }
            }
            assets.iter().find(|a| {
                let n = a.name.to_lowercase();
                n.contains(os) && n.ends_with(ext)
            })
        }
        _ => None,
    }
}

async fn fetch_github_release(app: &AppHandle, repo: &str) -> Result<GhRelease, String> {
    let settings = crate::storage::load_app_settings(app);
    let is_connected = app
        .try_state::<std::sync::Mutex<crate::vpn::VpnState>>()
        .and_then(|s| s.lock().ok().map(|v| v.active))
        .unwrap_or(false);

    let mut builder = reqwest::Client::builder()
        .user_agent("VisionVPN/3.0")
        .timeout(Duration::from_secs(20));

    if is_connected && settings.connection_mode == "proxy" {
        let proxy_url = format!("http://127.0.0.1:{}", settings.mixed_port);
        if let Ok(p) = reqwest::Proxy::all(&proxy_url) {
            builder = builder.proxy(p);
        }
    }

    let client = builder.build().map_err(|e| e.to_string())?;
    let url = format!("https://api.github.com/repos/{}/releases/latest", repo);
    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("GitHub API request failed ({}): {}", repo, e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "GitHub API returned HTTP {} for {}",
            resp.status(),
            repo
        ));
    }
    resp.json::<GhRelease>()
        .await
        .map_err(|e| format!("Invalid GitHub release JSON: {}", e))
}

#[tauri::command]
pub async fn check_core_updates(
    app: AppHandle,
    core: Option<String>,
) -> Result<Vec<CoreUpdateInfo>, String> {
    let targets: Vec<&str> = match core.as_deref() {
        Some("sing-box") => vec!["sing-box"],
        Some("xray") => vec!["xray"],
        Some("mihomo") => vec!["mihomo"],
        _ => vec!["sing-box", "xray", "mihomo"],
    };

    let mut results = Vec::new();
    for id in targets {
        let (repo, _) = core_repo(id)?;
        let installed_version = resolve_core_binary(&app, id)
            .ok()
            .and_then(|p| detect_core_version(id, &p));

        let release = fetch_github_release(&app, repo).await?;
        let latest_clean = release.tag_name.trim_start_matches('v').to_string();
        let asset = select_platform_asset(id, &release.assets);
        let update_available = match &installed_version {
            None => true,
            Some(inst) => inst.trim_start_matches('v') != latest_clean,
        };

        results.push(CoreUpdateInfo {
            core: id.to_string(),
            repo: repo.to_string(),
            latest_version: latest_clean,
            installed_version,
            update_available,
            download_url: asset.map(|a| a.browser_download_url.clone()),
            asset_name: asset.map(|a| a.name.clone()),
            size_bytes: asset.map(|a| a.size).unwrap_or(0),
            release_notes_url: release.html_url,
        });
    }
    Ok(results)
}

fn is_matching_binary_entry(core: &str, entry_name: &str) -> bool {
    let fname = Path::new(entry_name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    let expected = core_binary_filename(core).to_lowercase();
    if fname == expected {
        return true;
    }
    if core == "mihomo" {
        if cfg!(windows) {
            return fname.starts_with("mihomo") && fname.ends_with(".exe");
        }
        return fname.starts_with("mihomo") && !fname.contains('.');
    }
    false
}

fn extract_core_archive(
    core: &str,
    asset_name: &str,
    archive_bytes: &[u8],
    dest_dir: &Path,
    dest_bin: &Path,
) -> Result<(), String> {
    let lower = asset_name.to_lowercase();
    let tmp_bin = dest_bin.with_extension("download.tmp");

    if lower.ends_with(".zip") {
        let cursor = std::io::Cursor::new(archive_bytes);
        let mut archive =
            zip::ZipArchive::new(cursor).map_err(|e| format!("Invalid ZIP archive: {}", e))?;
        let mut extracted_main = false;

        for i in 0..archive.len() {
            let mut file = archive
                .by_index(i)
                .map_err(|e| format!("ZIP entry error: {}", e))?;
            if file.is_dir() {
                continue;
            }
            let name = file.name().to_string();
            let base = Path::new(&name)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_lowercase();

            if is_matching_binary_entry(core, &name) {
                let mut out = std::fs::File::create(&tmp_bin)
                    .map_err(|e| format!("Cannot create temp binary: {}", e))?;
                std::io::copy(&mut file, &mut out)
                    .map_err(|e| format!("Failed extracting {}: {}", name, e))?;
                extracted_main = true;
            } else if core == "xray" && (base == "geoip.dat" || base == "geosite.dat") {
                // Xray-core needs geoip.dat and geosite.dat alongside the binary for geo rules.
                let dat_dest = dest_dir.join(&base);
                if let Ok(mut out) = std::fs::File::create(&dat_dest) {
                    let _ = std::io::copy(&mut file, &mut out);
                }
            }
        }
        if !extracted_main {
            let _ = std::fs::remove_file(&tmp_bin);
            return Err(format!(
                "Binary for {} not found inside {}",
                core, asset_name
            ));
        }
    } else if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        let gz = flate2::read::GzDecoder::new(std::io::Cursor::new(archive_bytes));
        let mut archive = tar::Archive::new(gz);
        let mut extracted_main = false;

        for entry in archive
            .entries()
            .map_err(|e| format!("Invalid tar.gz archive: {}", e))?
        {
            let mut entry = entry.map_err(|e| format!("tar entry error: {}", e))?;
            let path = entry
                .path()
                .map_err(|e| format!("tar path error: {}", e))?
                .to_string_lossy()
                .to_string();
            if is_matching_binary_entry(core, &path) {
                let mut out = std::fs::File::create(&tmp_bin)
                    .map_err(|e| format!("Cannot create temp binary: {}", e))?;
                std::io::copy(&mut entry, &mut out)
                    .map_err(|e| format!("Failed extracting {}: {}", path, e))?;
                extracted_main = true;
                break;
            }
        }
        if !extracted_main {
            let _ = std::fs::remove_file(&tmp_bin);
            return Err(format!(
                "Binary for {} not found inside {}",
                core, asset_name
            ));
        }
    } else if lower.ends_with(".gz") {
        let mut gz = flate2::read::GzDecoder::new(std::io::Cursor::new(archive_bytes));
        let mut buf = Vec::new();
        gz.read_to_end(&mut buf)
            .map_err(|e| format!("Failed decompressing gzip asset: {}", e))?;
        std::fs::write(&tmp_bin, &buf).map_err(|e| format!("Cannot write binary: {}", e))?;
    } else {
        return Err(format!("Unsupported archive format: {}", asset_name));
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp_bin, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("Cannot chmod core binary: {}", e))?;
    }

    if dest_bin.exists() {
        let _ = std::fs::remove_file(dest_bin);
    }
    std::fs::rename(&tmp_bin, dest_bin)
        .map_err(|e| format!("Cannot install core binary (stop VPN first): {}", e))?;

    Ok(())
}

#[tauri::command]
pub async fn download_core_binary(
    app: AppHandle,
    core: String,
) -> Result<CoreDownloadResult, String> {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return Err(
            "Dynamic core downloads are supported on desktop platforms (Windows, macOS, Linux)."
                .to_string(),
        );
    }

    let core = core.trim().to_lowercase();
    let (repo, display) = core_repo(&core)?;

    if let Some(buf) = app.try_state::<crate::vpn::LogBuffer>() {
        crate::vpn::push_log(
            &app,
            &buf,
            &format!("Checking latest {} release on GitHub ({})...", display, repo),
        );
    }

    let release = fetch_github_release(&app, repo).await?;
    let asset = select_platform_asset(&core, &release.assets).ok_or_else(|| {
        format!(
            "No compatible {} asset found for {}/{}",
            display,
            std::env::consts::OS,
            std::env::consts::ARCH
        )
    })?;

    if let Some(buf) = app.try_state::<crate::vpn::LogBuffer>() {
        crate::vpn::push_log(
            &app,
            &buf,
            &format!(
                "Downloading {} ({:.1} MB)...",
                asset.name,
                asset.size as f64 / (1024.0 * 1024.0)
            ),
        );
    }

    let settings = crate::storage::load_app_settings(&app);
    let is_connected = app
        .try_state::<std::sync::Mutex<crate::vpn::VpnState>>()
        .and_then(|s| s.lock().ok().map(|v| v.active))
        .unwrap_or(false);

    let mut builder = reqwest::Client::builder()
        .user_agent("VisionVPN/3.0")
        .timeout(Duration::from_secs(180));
    if is_connected && settings.connection_mode == "proxy" {
        let proxy_url = format!("http://127.0.0.1:{}", settings.mixed_port);
        if let Ok(p) = reqwest::Proxy::all(&proxy_url) {
            builder = builder.proxy(p);
        }
    }
    let client = builder.build().map_err(|e| e.to_string())?;
    let resp = client
        .get(&asset.browser_download_url)
        .send()
        .await
        .map_err(|e| format!("Failed downloading {}: {}", asset.name, e))?;

    if !resp.status().is_success() {
        return Err(format!("Download returned HTTP {}", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading download stream: {}", e))?;

    // If VPN is running with this core, stop it so Windows doesn't lock the executable on replace.
    let active_core = app
        .try_state::<std::sync::Mutex<crate::vpn::VpnState>>()
        .and_then(|s| s.lock().ok().map(|v| (v.active, v.core_engine.clone())))
        .unwrap_or((false, String::new()));
    if active_core.0 && active_core.1 == core {
        let _ = crate::vpn::disconnect_internal(&app);
    }

    let dest_dir = cores_dir(&app)?;
    let dest_bin = managed_core_path(&app, &core)?;
    let asset_name = asset.name.clone();
    let core_clone = core.clone();
    let dest_dir_clone = dest_dir.clone();
    let dest_bin_clone = dest_bin.clone();

    tokio::task::spawn_blocking(move || {
        extract_core_archive(&core_clone, &asset_name, &bytes, &dest_dir_clone, &dest_bin_clone)
    })
    .await
    .map_err(|e| e.to_string())??;

    let version = detect_core_version(&core, &dest_bin)
        .unwrap_or_else(|| release.tag_name.trim_start_matches('v').to_string());

    if let Some(buf) = app.try_state::<crate::vpn::LogBuffer>() {
        crate::vpn::push_log(
            &app,
            &buf,
            &format!(
                "Installed {} {} at {}",
                display,
                version,
                dest_bin.display()
            ),
        );
    }

    Ok(CoreDownloadResult {
        core,
        version,
        path: dest_bin.to_string_lossy().to_string(),
    })
}

// ===========================================================================
// Xray-core JSON Config Generator
// ===========================================================================

fn xray_domain_strategy(settings: &AppSettings) -> &'static str {
    match settings.domain_strategy.as_str() {
        "AsIs" => "AsIs",
        "IPOnDemand" => "IPOnDemand",
        _ => "IPIfNonMatch",
    }
}

fn xray_dns_server(raw: &str) -> String {
    let t = raw.trim();
    if t.starts_with("https://") || t.starts_with("quic://") {
        t.to_string()
    } else if let Some(rest) = t.strip_prefix("tls://") {
        format!("https://{}/dns-query", rest.split(':').next().unwrap_or(rest))
    } else {
        t.strip_prefix("udp://")
            .unwrap_or(t)
            .split(':')
            .next()
            .unwrap_or("1.1.1.1")
            .to_string()
    }
}

pub fn generate_xray_config(server: &VlessServer, opts: &GenerateOptions) -> Result<Value, String> {
    server.validate()?;
    let s = &opts.settings;

    if matches!(server.protocol(), Protocol::Hysteria2 | Protocol::Tuic) {
        return Err(format!(
            "Xray-core does not natively support {}. Switch Core Engine to sing-box or Mihomo in Settings -> Tunnel.",
            server.protocol
        ));
    }

    let mut proxy_outbound = match server.protocol() {
        Protocol::Vless => {
            let mut user = json!({
                "id": server.uuid,
                "encryption": if server.encryption.is_empty() { "none" } else { &server.encryption }
            });
            if !server.flow.trim().is_empty() {
                user["flow"] = json!(server.flow);
            }
            json!({
                "tag": "proxy-out",
                "protocol": "vless",
                "settings": {
                    "vnext": [{
                        "address": server.address,
                        "port": server.port,
                        "users": [user]
                    }]
                }
            })
        }
        Protocol::Vmess => json!({
            "tag": "proxy-out",
            "protocol": "vmess",
            "settings": {
                "vnext": [{
                    "address": server.address,
                    "port": server.port,
                    "users": [{
                        "id": server.uuid,
                        "alterId": server.alter_id,
                        "security": if server.encryption.is_empty() || server.encryption == "none" { "auto" } else { &server.encryption }
                    }]
                }]
            }
        }),
        Protocol::Trojan => json!({
            "tag": "proxy-out",
            "protocol": "trojan",
            "settings": {
                "servers": [{
                    "address": server.address,
                    "port": server.port,
                    "password": server.uuid
                }]
            }
        }),
        Protocol::Shadowsocks => json!({
            "tag": "proxy-out",
            "protocol": "shadowsocks",
            "settings": {
                "servers": [{
                    "address": server.address,
                    "port": server.port,
                    "method": if server.encryption.is_empty() { "aes-256-gcm" } else { &server.encryption },
                    "password": server.uuid
                }]
            }
        }),
        Protocol::Wireguard => {
            let local_addrs: Vec<&str> = server
                .wg_local_address
                .split(',')
                .map(|x| x.trim())
                .filter(|x| !x.is_empty())
                .collect();
            let mut peer = json!({
                "endpoint": format!("{}:{}", server.address, server.port),
                "publicKey": server.wg_public_key
            });
            if !server.wg_preshared_key.is_empty() {
                peer["preSharedKey"] = json!(server.wg_preshared_key);
            }
            json!({
                "tag": "proxy-out",
                "protocol": "wireguard",
                "settings": {
                    "secretKey": server.wg_private_key,
                    "address": if local_addrs.is_empty() { vec!["10.0.0.2/32"] } else { local_addrs },
                    "peers": [peer],
                    "mtu": if s.mtu >= 576 { s.mtu } else { 1420 }
                }
            })
        }
        Protocol::Hysteria2 | Protocol::Tuic => unreachable!(),
    };

    // Stream settings (TCP / WS / gRPC + TLS / REALITY + Fragment dialer)
    if !matches!(server.protocol(), Protocol::Wireguard | Protocol::Shadowsocks) {
        let mut stream = json!({
            "network": match server.network.as_str() {
                "ws" => "ws",
                "grpc" => "grpc",
                "http" | "h2" => "http",
                _ => "tcp"
            }
        });

        let sni = if server.sni.trim().is_empty() {
            server.address.clone()
        } else {
            server.sni.clone()
        };

        let is_reality = server.security == "reality";
        if is_reality {
            stream["security"] = json!("reality");
            let fp = normalize_utls_fingerprint(&server.utls_fingerprint, &s.global_utls, true)
                .unwrap_or_else(|| "chrome".to_string());
            stream["realitySettings"] = json!({
                "serverName": sni,
                "fingerprint": fp,
                "publicKey": server.reality_public_key,
                "shortId": server.reality_short_id
            });
        } else if server.security == "tls" || server.protocol() == Protocol::Trojan {
            stream["security"] = json!("tls");
            let mut tls_set = json!({
                "serverName": sni,
                "allowInsecure": server.tls_insecure || s.global_allow_insecure
            });
            if let Some(fp) =
                normalize_utls_fingerprint(&server.utls_fingerprint, &s.global_utls, false)
            {
                tls_set["fingerprint"] = json!(fp);
            }
            if !server.alpn.trim().is_empty() {
                let alpn: Vec<&str> = server
                    .alpn
                    .split(',')
                    .map(|x| x.trim())
                    .filter(|x| !x.is_empty())
                    .collect();
                if !alpn.is_empty() {
                    tls_set["alpn"] = json!(alpn);
                }
            }
            stream["tlsSettings"] = tls_set;
        }

        match server.network.as_str() {
            "ws" => {
                let mut ws = json!({
                    "path": if server.ws_path.is_empty() { "/" } else { &server.ws_path }
                });
                if !server.ws_host.is_empty() {
                    ws["headers"] = json!({ "Host": server.ws_host });
                }
                stream["wsSettings"] = ws;
            }
            "grpc" => {
                stream["grpcSettings"] = json!({
                    "serviceName": server.grpc_service_name
                });
            }
            _ => {}
        }

        if s.fragment_enabled {
            stream["sockopt"] = json!({ "dialerProxy": "fragment" });
        }

        proxy_outbound["streamSettings"] = stream;
    }

    if s.mux_enabled && server.flow.trim().is_empty() && server.protocol() != Protocol::Wireguard {
        proxy_outbound["mux"] = json!({
            "enabled": true,
            "concurrency": s.mux_max_connections.clamp(1, 16)
        });
    }

    let mut outbounds = vec![
        proxy_outbound,
        json!({ "tag": "direct", "protocol": "freedom" }),
        json!({ "tag": "block", "protocol": "blackhole" }),
    ];

    if s.fragment_enabled {
        outbounds.push(json!({
            "tag": "fragment",
            "protocol": "freedom",
            "settings": {
                "fragment": {
                    "packets": "tlshello",
                    "length": s.fragment_length,
                    "interval": s.fragment_interval
                }
            }
        }));
    }

    let http_port = s.mixed_port.saturating_add(1);
    let sniffing = json!({
        "enabled": s.sniffing,
        "destOverride": ["http", "tls", "quic"]
    });

    let inbounds = vec![
        json!({
            "tag": "socks-in",
            "listen": "127.0.0.1",
            "port": s.mixed_port,
            "protocol": "socks",
            "settings": { "udp": true },
            "sniffing": sniffing
        }),
        json!({
            "tag": "http-in",
            "listen": "127.0.0.1",
            "port": http_port,
            "protocol": "http",
            "sniffing": sniffing
        }),
    ];

    // DNS block with local hosts + split DNS
    let mut dns_obj = json!({
        "servers": [
            xray_dns_server(&s.remote_dns),
            xray_dns_server(&s.direct_dns),
            xray_dns_server(&s.bootstrap_dns)
        ],
        "disableCache": !s.dns_cache_enabled
    });
    let hosts_map = parse_custom_hosts(&s.custom_hosts);
    if !hosts_map.is_empty() {
        let flat: std::collections::BTreeMap<String, Value> = hosts_map
            .into_iter()
            .map(|(k, v)| {
                if v.len() == 1 {
                    (k, json!(v[0]))
                } else {
                    (k, json!(v))
                }
            })
            .collect();
        dns_obj["hosts"] = json!(flat);
    }

    // Routing rules
    let mut rules: Vec<Value> = Vec::new();
    let effective_routing = if s.routing_mode.is_empty() {
        server.routing.as_str()
    } else {
        s.routing_mode.as_str()
    };

    let custom_bypass = parse_list_items(&s.custom_bypass_rules);
    if !custom_bypass.is_empty() {
        let mut doms = Vec::new();
        let mut ips = Vec::new();
        for item in custom_bypass {
            if item.contains('/') || item.parse::<std::net::IpAddr>().is_ok() {
                ips.push(item);
            } else {
                doms.push(format!("domain:{}", item.trim_start_matches('.')));
            }
        }
        if !doms.is_empty() {
            rules.push(json!({ "type": "field", "domain": doms, "outboundTag": "direct" }));
        }
        if !ips.is_empty() {
            rules.push(json!({ "type": "field", "ip": ips, "outboundTag": "direct" }));
        }
    }

    let custom_proxy = parse_list_items(&s.custom_proxy_rules);
    if !custom_proxy.is_empty() {
        let mut doms = Vec::new();
        let mut ips = Vec::new();
        for item in custom_proxy {
            if item.contains('/') || item.parse::<std::net::IpAddr>().is_ok() {
                ips.push(item);
            } else {
                doms.push(format!("domain:{}", item.trim_start_matches('.')));
            }
        }
        if !doms.is_empty() {
            rules.push(json!({ "type": "field", "domain": doms, "outboundTag": "proxy-out" }));
        }
        if !ips.is_empty() {
            rules.push(json!({ "type": "field", "ip": ips, "outboundTag": "proxy-out" }));
        }
    }

    if effective_routing != "global" {
        rules.push(json!({
            "type": "field",
            "ip": ["10.0.0.0/8", "127.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "::1/128", "fc00::/7"],
            "outboundTag": "direct"
        }));
    }
    if effective_routing == "bypass-ru" {
        rules.push(json!({
            "type": "field",
            "domain": ["regexp:\\.ru$", "regexp:\\.su$", "regexp:\\.xn--p1ai$"],
            "outboundTag": "direct"
        }));
    } else if effective_routing == "bypass-cn" {
        rules.push(json!({
            "type": "field",
            "domain": ["regexp:\\.cn$"],
            "outboundTag": "direct"
        }));
    }

    Ok(json!({
        "log": {
            "loglevel": match s.log_level.as_str() {
                "debug" => "debug",
                "warn" => "warning",
                "error" => "error",
                _ => "info"
            }
        },
        "dns": dns_obj,
        "inbounds": inbounds,
        "outbounds": outbounds,
        "routing": {
            "domainStrategy": xray_domain_strategy(s),
            "rules": rules
        }
    }))
}

// ===========================================================================
// Mihomo (Clash Meta) Config Generator (JSON is valid YAML 1.2)
// ===========================================================================

fn mihomo_proxy_entry(server: &VlessServer, settings: &AppSettings, name: &str) -> Result<Value, String> {
    let sni = if server.sni.trim().is_empty() {
        server.address.clone()
    } else {
        server.sni.clone()
    };
    let insecure = server.tls_insecure || settings.global_allow_insecure;
    let fp = normalize_utls_fingerprint(
        &server.utls_fingerprint,
        &settings.global_utls,
        server.security == "reality",
    );

    let mut proxy = match server.protocol() {
        Protocol::Vless => {
            let mut p = json!({
                "name": name,
                "type": "vless",
                "server": server.address,
                "port": server.port,
                "uuid": server.uuid,
                "udp": true,
                "tls": server.security == "tls" || server.security == "reality",
                "skip-cert-verify": insecure,
                "servername": sni
            });
            if !server.flow.is_empty() {
                p["flow"] = json!(server.flow);
            }
            if let Some(f) = &fp {
                p["client-fingerprint"] = json!(f);
            }
            if server.security == "reality" {
                p["reality-opts"] = json!({
                    "public-key": server.reality_public_key,
                    "short-id": server.reality_short_id
                });
            }
            p
        }
        Protocol::Vmess => {
            let mut p = json!({
                "name": name,
                "type": "vmess",
                "server": server.address,
                "port": server.port,
                "uuid": server.uuid,
                "alterId": server.alter_id,
                "cipher": if server.encryption.is_empty() || server.encryption == "none" { "auto" } else { &server.encryption },
                "udp": true,
                "tls": server.security == "tls",
                "skip-cert-verify": insecure,
                "servername": sni
            });
            if let Some(f) = &fp {
                p["client-fingerprint"] = json!(f);
            }
            p
        }
        Protocol::Trojan => {
            let mut p = json!({
                "name": name,
                "type": "trojan",
                "server": server.address,
                "port": server.port,
                "password": server.uuid,
                "udp": true,
                "sni": sni,
                "skip-cert-verify": insecure
            });
            if let Some(f) = &fp {
                p["client-fingerprint"] = json!(f);
            }
            p
        }
        Protocol::Shadowsocks => json!({
            "name": name,
            "type": "ss",
            "server": server.address,
            "port": server.port,
            "cipher": if server.encryption.is_empty() { "aes-256-gcm" } else { &server.encryption },
            "password": server.uuid,
            "udp": true
        }),
        Protocol::Hysteria2 => {
            let mut p = json!({
                "name": name,
                "type": "hysteria2",
                "server": server.address,
                "port": server.port,
                "password": server.uuid,
                "sni": sni,
                "skip-cert-verify": insecure
            });
            if !server.obfs.is_empty() {
                p["obfs"] = json!(server.obfs);
                p["obfs-password"] = json!(server.obfs_password);
            }
            if server.up_mbps > 0 {
                p["up"] = json!(format!("{} Mbps", server.up_mbps));
            }
            if server.down_mbps > 0 {
                p["down"] = json!(format!("{} Mbps", server.down_mbps));
            }
            p
        }
        Protocol::Tuic => json!({
            "name": name,
            "type": "tuic",
            "server": server.address,
            "port": server.port,
            "uuid": server.uuid,
            "password": server.obfs_password,
            "sni": sni,
            "congestion-controller": if server.tuic_congestion_control.is_empty() { "bbr" } else { &server.tuic_congestion_control },
            "udp-relay-mode": if server.tuic_udp_relay_mode.is_empty() { "native" } else { &server.tuic_udp_relay_mode },
            "skip-cert-verify": insecure
        }),
        Protocol::Wireguard => {
            let ip = server
                .wg_local_address
                .split(',')
                .next()
                .unwrap_or("10.0.0.2/32")
                .split('/')
                .next()
                .unwrap_or("10.0.0.2")
                .trim();
            let mut p = json!({
                "name": name,
                "type": "wireguard",
                "server": server.address,
                "port": server.port,
                "ip": ip,
                "private-key": server.wg_private_key,
                "public-key": server.wg_public_key,
                "udp": true,
                "mtu": if settings.mtu >= 576 { settings.mtu } else { 1420 }
            });
            if !server.wg_preshared_key.is_empty() {
                p["pre-shared-key"] = json!(server.wg_preshared_key);
            }
            p
        }
    };

    if matches!(
        server.protocol(),
        Protocol::Vless | Protocol::Vmess | Protocol::Trojan
    ) {
        match server.network.as_str() {
            "ws" => {
                proxy["network"] = json!("ws");
                let mut ws = json!({
                    "path": if server.ws_path.is_empty() { "/" } else { &server.ws_path }
                });
                if !server.ws_host.is_empty() {
                    ws["headers"] = json!({ "Host": server.ws_host });
                }
                proxy["ws-opts"] = ws;
            }
            "grpc" => {
                proxy["network"] = json!("grpc");
                proxy["grpc-opts"] = json!({ "grpc-service-name": server.grpc_service_name });
            }
            _ => {}
        }
    }

    Ok(proxy)
}

pub fn generate_mihomo_config(
    server: &VlessServer,
    opts: &GenerateOptions,
) -> Result<Value, String> {
    server.validate()?;
    let s = &opts.settings;

    let mut proxies: Vec<Value> = Vec::new();
    let mut proxy_names: Vec<String> = Vec::new();

    proxies.push(mihomo_proxy_entry(server, s, "primary")?);
    proxy_names.push("primary".to_string());

    if s.group_strategy != "manual" {
        for (idx, extra) in opts.extra_servers.iter().enumerate() {
            if extra.id == server.id || extra.validate().is_err() {
                continue;
            }
            let tag = format!("node-{}", idx + 1);
            if let Ok(entry) = mihomo_proxy_entry(extra, s, &tag) {
                proxies.push(entry);
                proxy_names.push(tag);
            }
        }
    }

    let group_type = if proxy_names.len() > 1 {
        match s.group_strategy.as_str() {
            "url-test" => "url-test",
            "fallback" => "fallback",
            "load-balance" => "load-balance",
            _ => "select",
        }
    } else {
        "select"
    };

    let mut group = json!({
        "name": "Proxy",
        "type": group_type,
        "proxies": proxy_names
    });
    if group_type != "select" {
        group["url"] = json!(s.ping_test_url);
        group["interval"] = json!(s.auto_switch_interval_sec.max(30));
        if group_type == "url-test" {
            group["tolerance"] = json!(50);
        }
    }

    let mut rules: Vec<String> = Vec::new();

    // Per-app split tunneling
    let per_apps = parse_list_items(&s.per_app_list);
    if !per_apps.is_empty() {
        if s.per_app_mode == "bypass" {
            for app_name in &per_apps {
                rules.push(format!("PROCESS-NAME,{},DIRECT", app_name));
            }
        } else if s.per_app_mode == "only" {
            for app_name in &per_apps {
                rules.push(format!("PROCESS-NAME,{},Proxy", app_name));
            }
        }
    }

    // Custom bypass & proxy rules
    for item in parse_list_items(&s.custom_bypass_rules) {
        if item.contains('/') {
            rules.push(format!("IP-CIDR,{},DIRECT,no-resolve", item));
        } else {
            rules.push(format!("DOMAIN-SUFFIX,{},DIRECT", item.trim_start_matches('.')));
        }
    }
    for item in parse_list_items(&s.custom_proxy_rules) {
        if item.contains('/') {
            rules.push(format!("IP-CIDR,{},Proxy,no-resolve", item));
        } else {
            rules.push(format!("DOMAIN-SUFFIX,{},Proxy", item.trim_start_matches('.')));
        }
    }

    let effective_routing = if s.routing_mode.is_empty() {
        server.routing.as_str()
    } else {
        s.routing_mode.as_str()
    };

    if effective_routing != "global" {
        rules.push("IP-CIDR,10.0.0.0/8,DIRECT,no-resolve".to_string());
        rules.push("IP-CIDR,127.0.0.0/8,DIRECT,no-resolve".to_string());
        rules.push("IP-CIDR,172.16.0.0/12,DIRECT,no-resolve".to_string());
        rules.push("IP-CIDR,192.168.0.0/16,DIRECT,no-resolve".to_string());
    }
    if effective_routing == "bypass-ru" {
        rules.push("DOMAIN-SUFFIX,ru,DIRECT".to_string());
        rules.push("DOMAIN-SUFFIX,su,DIRECT".to_string());
        rules.push("DOMAIN-SUFFIX,xn--p1ai,DIRECT".to_string());
    } else if effective_routing == "bypass-cn" {
        rules.push("DOMAIN-SUFFIX,cn,DIRECT".to_string());
    }

    if s.per_app_mode == "only" && !per_apps.is_empty() {
        rules.push("MATCH,DIRECT".to_string());
    } else {
        rules.push("MATCH,Proxy".to_string());
    }

    let mut cfg = json!({
        "mixed-port": s.mixed_port,
        "allow-lan": false,
        "mode": if effective_routing == "global" { "global" } else { "rule" },
        "log-level": match s.log_level.as_str() {
            "debug" => "debug",
            "warn" => "warning",
            "error" => "error",
            _ => "info"
        },
        "ipv6": s.ipv6_enabled,
        "unified-delay": true,
        "tcp-concurrent": true,
        "sniffer": {
            "enable": s.sniffing,
            "sniff": {
                "HTTP": { "ports": [80, "8080-8880"] },
                "TLS": { "ports": [443, 8443] },
                "QUIC": { "ports": [443, 8443] }
            }
        },
        "dns": {
            "enable": true,
            "ipv6": s.ipv6_enabled,
            "enhanced-mode": if s.fakeip_enabled { "fake-ip" } else { "redir-host" },
            "fake-ip-range": "198.18.0.1/16",
            "default-nameserver": [s.bootstrap_dns.trim_start_matches("udp://")],
            "nameserver": [s.remote_dns],
            "direct-nameserver": [s.direct_dns],
            "respect-rules": true
        },
        "proxies": proxies,
        "proxy-groups": [group],
        "rules": rules
    });

    let hosts_map = parse_custom_hosts(&s.custom_hosts);
    if !hosts_map.is_empty() {
        let flat: std::collections::BTreeMap<String, Value> = hosts_map
            .into_iter()
            .filter_map(|(k, v)| v.into_iter().next().map(|ip| (k, json!(ip))))
            .collect();
        cfg["hosts"] = json!(flat);
    }

    if let Some((addr, secret)) = &opts.clash_api {
        cfg["external-controller"] = json!(addr);
        cfg["secret"] = json!(secret);
    }

    if s.connection_mode == "tun" {
        cfg["tun"] = json!({
            "enable": true,
            "stack": s.tun_stack,
            "mtu": if s.mtu >= 576 { s.mtu } else { 1420 },
            "auto-route": true,
            "strict-route": s.kill_switch,
            "auto-detect-interface": s.auto_detect_interface,
            "dns-hijack": if s.dns_hijack { vec!["any:53", "tcp://any:53"] } else { vec![] }
        });
    }

    Ok(cfg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::parse_proxy_uri;

    #[test]
    fn xray_and_mihomo_configs_generate_cleanly() {
        let s = parse_proxy_uri(
            "vless://00000000-0000-0000-0000-000000000001@example.com:443?security=reality&pbk=BHE7F3MolBYNT1h6d1is6lXffF2KXqzbHlprp3rQQNY&sid=ab12&sni=example.com&type=tcp&fp=hellofirefox_120#DE",
        )
        .unwrap();
        let mut opts = GenerateOptions::default();
        opts.settings.fragment_enabled = true;
        opts.settings.mux_enabled = true;
        opts.settings.fakeip_enabled = true;
        opts.settings.custom_hosts = "127.0.0.1 local.test".to_string();
        opts.clash_api = Some(("127.0.0.1:19090".to_string(), "sec".to_string()));

        let xray = generate_xray_config(&s, &opts).unwrap();
        assert_eq!(
            xray["outbounds"][0]["streamSettings"]["realitySettings"]["fingerprint"],
            "firefox"
        );
        assert_eq!(
            xray["outbounds"][0]["streamSettings"]["sockopt"]["dialerProxy"],
            "fragment"
        );
        assert_eq!(xray["dns"]["hosts"]["local.test"], "127.0.0.1");

        let mihomo = generate_mihomo_config(&s, &opts).unwrap();
        assert_eq!(mihomo["dns"]["enhanced-mode"], "fake-ip");
        assert_eq!(mihomo["proxies"][0]["client-fingerprint"], "firefox");
        assert_eq!(mihomo["hosts"]["local.test"], "127.0.0.1");
    }
}
