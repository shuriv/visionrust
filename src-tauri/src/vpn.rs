// vpn.rs — sing-box process lifecycle management.
//
// The Rust backend spawns sing-box as a child process with a generated JSON
// config, drains its stdout/stderr into a log buffer + Tauri events, and
// supervises it: if sing-box exits unexpectedly (bad config, missing TUN
// privileges, server unreachable) the VPN state is cleaned up, the session
// is closed, the config file (which contains credentials) is deleted, and
// the frontend is notified via the "vpn-status-changed" event. A spawn
// that merely starts is never reported as "connected" by itself — the
// config is validated with `sing-box check` first.
//
// Log lines from sing-box are:
//   1. Stored in a ring buffer (LogBuffer, managed as Tauri state)
//   2. Emitted as Tauri events ("singbox-log") for the frontend to display

use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

use crate::config::{generate_singbox_config, Protocol};
use crate::storage;
#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// CREATE_NO_WINDOW: never flash a console window for sing-box.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Maximum number of log lines to keep in the buffer.
const MAX_LOG_LINES: usize = 500;

/// A ring buffer of recent sing-box log lines, shared as Tauri state.
pub struct LogBuffer {
    pub lines: Mutex<Vec<String>>,
}

impl Default for LogBuffer {
    fn default() -> Self {
        Self {
            lines: Mutex::new(Vec::new()),
        }
    }
}

/// Push a log line to the buffer + emit it as a Tauri event.
fn push_log(app: &AppHandle, buffer: &LogBuffer, line: &str) {
    let timestamped = format!("[{}] {}", chrono::Local::now().format("%H:%M:%S"), line);

    let mut lines_guard = match buffer.lines.lock() {
        Ok(g) => g,
        Err(e) => e.into_inner(),
    };
    {
        let lines = &mut *lines_guard;
        lines.push(timestamped.clone());
        if lines.len() > MAX_LOG_LINES {
            let drain = lines.len() - MAX_LOG_LINES;
            lines.drain(..drain);
        }
    }
    drop(lines_guard);

    let _ = app.emit("singbox-log", &timestamped);
}

/// Holds the running sing-box child process + metadata about the active
/// session. Guarded by a Mutex so Tauri commands can access it safely.
/// `generation` increments on every connect; the monitor thread only
/// performs exit cleanup when its generation is still current.
pub struct VpnState {
    pub child: Option<Arc<Mutex<Child>>>,
    pub generation: u64,
    pub server_id: Option<String>,
    pub session_id: Option<String>,
    pub connected_at: Option<u64>,
    pub config_path: Option<PathBuf>,
}

impl Default for VpnState {
    fn default() -> Self {
        Self {
            child: None,
            generation: 0,
            server_id: None,
            session_id: None,
            connected_at: None,
            config_path: None,
        }
    }
}

/// Rust target triple for the bundled sing-box sidecar name.
fn target_triple() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => "x86_64-pc-windows-msvc",
        ("windows", "aarch64") => "aarch64-pc-windows-msvc",
        ("macos", "aarch64") => "aarch64-apple-darwin",
        ("macos", "x86_64") => "x86_64-apple-darwin",
        ("linux", "x86_64") => "x86_64-unknown-linux-gnu",
        ("linux", "aarch64") => "aarch64-unknown-linux-gnu",
        _ => "",
    }
}

/// Bundled sidecar file name, e.g. `sing-box-x86_64-pc-windows-msvc.exe`.
fn sidecar_name() -> String {
    let triple = target_triple();
    if triple.is_empty() {
        "sing-box".to_string()
    } else {
        format!("sing-box-{}{}", triple, std::env::consts::EXE_SUFFIX)
    }
}

/// Returns the path to the sing-box binary.
///
/// Resolution order:
///   1. Tauri resource dir (where externalBin/resources are bundled)
///   2. Next to the executable (externalBin placement)
///   3. Dev-only: src-tauri/sing-box/ in the source tree, gated behind
///      debug_assertions so release builds can never execute a stale
///      developer-local binary via a baked-in absolute path
///   4. `sing-box` on PATH
pub fn singbox_binary_path(app: &AppHandle) -> Result<PathBuf, String> {
    let sidecar = sidecar_name();
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join(&sidecar));
        candidates.push(res.join("sing-box.exe"));
        candidates.push(res.join("sing-box"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(&sidecar));
            candidates.push(dir.join("sing-box.exe"));
            candidates.push(dir.join("sing-box"));
            candidates.push(dir.join("sing-box-macos"));
        }
    }
    if cfg!(debug_assertions) {
        let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("sing-box");
        candidates.push(dev.join(&sidecar));
        candidates.push(dev.join("sing-box.exe"));
        candidates.push(dev.join("sing-box"));
        candidates.push(dev.join("sing-box-macos"));
    }

    for c in &candidates {
        if c.exists() {
            return Ok(c.clone());
        }
    }
    if let Ok(p) = which::which("sing-box") {
        return Ok(p);
    }
    if let Ok(p) = which::which("sing-box.exe") {
        return Ok(p);
    }
    Err(format!(
        "sing-box binary not found (expected bundled sidecar {:?}). \
         In development, place sing-box into src-tauri/sing-box/.",
        sidecar
    ))
}

pub fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Cannot get config dir: {}", e))?;
    let dir = dir.join("singbox-configs");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create config dir: {}", e))?;
    Ok(dir)
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn write_config_file(path: &Path, contents: &str) -> Result<(), String> {
    // Config files contain plaintext credentials: restrict permissions
    // on Unix (0600). Windows ACLs on the per-user app dir apply there.
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .map_err(|e| format!("Cannot write config: {}", e))?;
        f.write_all(contents.as_bytes())
            .map_err(|e| format!("Cannot write config: {}", e))?;
        Ok(())
    }
    #[cfg(not(unix))]
    {
        std::fs::write(path, contents).map_err(|e| format!("Cannot write config: {}", e))
    }
}

/// Run a short-lived sing-box invocation and capture its output.
fn run_capture(bin: &Path, args: &[&str]) -> Result<std::process::Output, String> {
    let mut cmd = Command::new(bin);
    cmd.args(args).stdin(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.output()
        .map_err(|e| format!("Failed to run {} {:?}: {}", bin.display(), args, e))
}

/// Verify the bundled sing-box is new enough for the generated config
/// format (DNS servers, rule-sets — requires >= 1.12). Returns the version.
fn check_singbox_version(bin: &Path) -> Result<String, String> {
    let out = run_capture(bin, &["version"])?;
    let text = String::from_utf8_lossy(&out.stdout);
    let first = text.lines().next().unwrap_or("").trim();
    let version = first
        .strip_prefix("sing-box version ")
        .ok_or_else(|| format!("Cannot determine sing-box version from {:?} — is this really sing-box?", first))?;
    let parts: Vec<u32> = version
        .split('.')
        .map(|p| {
            p.chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse()
                .unwrap_or(0)
        })
        .collect();
    if parts.len() < 2 || (parts[0], parts[1]) < (1, 12) {
        return Err(format!(
            "sing-box {} is too old — Vision requires sing-box >= 1.12. \
             Please update the bundled sing-box binary.",
            version
        ));
    }
    Ok(version.to_string())
}

/// Validate a generated config with `sing-box check` before spawning, so a
/// bad config surfaces as a connect error instead of a fake "connected".
fn check_config(bin: &Path, config_path: &Path) -> Result<(), String> {
    let cfg = config_path.to_string_lossy().to_string();
    let out = run_capture(bin, &["check", "-c", &cfg])?;
    if out.status.success() {
        return Ok(());
    }
    let err = String::from_utf8_lossy(&out.stderr);
    let tail: Vec<&str> = err.lines().filter(|l| !l.trim().is_empty()).collect();
    let summary = tail
        .iter()
        .rev()
        .take(3)
        .rev()
        .cloned()
        .collect::<Vec<_>>()
        .join(" | ");
    Err(format!("sing-box rejected the generated config: {}", summary))
}

#[derive(serde::Serialize, Clone)]
pub struct VpnStatus {
    pub connected: bool,
    pub server_id: Option<String>,
    pub session_id: Option<String>,
    pub connected_at: Option<u64>,
}

fn emit_status(app: &AppHandle, status: &VpnStatus) {
    let _ = app.emit("vpn-status-changed", status);
}

/// Drain a child pipe line-by-line into the log buffer + events.
fn spawn_reader<R: Read + Send + 'static>(reader: R, app: AppHandle, is_stderr: bool) {
    std::thread::spawn(move || {
        let br = BufReader::new(reader);
        for line in br.lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            if is_stderr {
                log::warn!("[sing-box] {}", line);
            } else {
                log::info!("[sing-box] {}", line);
            }
            if let Some(buf) = app.try_state::<LogBuffer>() {
                push_log(&app, &buf, &line);
            }
        }
    });
}

/// Monitor thread body: wait for sing-box to exit, then (if this
/// generation is still current) clean up state/session/config and
/// notify the frontend.
fn spawn_monitor(app: AppHandle, child: Arc<Mutex<Child>>, generation: u64) {
    std::thread::spawn(move || {
        let status_note = loop {
            let exited = {
                let mut guard = child.lock().unwrap_or_else(|e| e.into_inner());
                guard.try_wait()
            };
            match exited {
                Ok(Some(status)) => break format!("exit status: {}", status),
                Ok(None) => std::thread::sleep(Duration::from_millis(250)),
                Err(e) => break format!("monitor error: {}", e),
            }
        };
        cleanup_after_exit(&app, generation, &status_note);
    });
}

fn cleanup_after_exit(app: &AppHandle, generation: u64, status_note: &str) {
    let Some(state) = app.try_state::<Mutex<VpnState>>() else {
        return;
    };
    let (session_id, connected_at, config_path, server_id) = {
        let mut vpn = state.lock().unwrap_or_else(|e| e.into_inner());
        if vpn.generation != generation || vpn.session_id.is_none() {
            // Superseded by a newer connection, or already cleaned up
            // by an explicit disconnect.
            return;
        }
        vpn.child = None;
        (
            vpn.session_id.take(),
            vpn.connected_at.take(),
            vpn.config_path.take(),
            vpn.server_id.take(),
        )
    };

    if let (Some(sid), Some(started)) = (&session_id, connected_at) {
        let _ = storage::close_session(app, sid, now_secs().saturating_sub(started), 0, 0);
    }
    if let Some(path) = &config_path {
        let _ = std::fs::remove_file(path);
    }
    if let Some(buf) = app.try_state::<LogBuffer>() {
        push_log(
            app,
            &buf,
            &format!(
                "sing-box exited unexpectedly ({}). The tunnel is DOWN. \
                 Common causes: administrator rights missing for TUN, \
                 unreachable server, or rejected credentials — see lines above.",
                status_note
            ),
        );
    }
    emit_status(
        app,
        &VpnStatus {
            connected: false,
            server_id,
            session_id,
            connected_at,
        },
    );
}

/// Kill a child and reap it (kill is forceful on all platforms for
/// Child::kill, so the blocking wait afterwards cannot hang on the
/// process itself).
fn kill_and_wait(child: &Arc<Mutex<Child>>) {
    let mut guard = child.lock().unwrap_or_else(|e| e.into_inner());
    if matches!(guard.try_wait(), Ok(Some(_))) {
        return;
    }
    let _ = guard.kill();
    let _ = guard.wait();
}

/// Disconnect holding the state lock. Clears state first so the monitor
/// thread's exit cleanup becomes a no-op, then kills + reaps, closes the
/// session, and deletes the credential-bearing config file.
fn disconnect_locked(
    app: &AppHandle,
    vpn: &mut VpnState,
    log_buffer: &LogBuffer,
) -> Result<(), String> {
    let child = vpn.child.take();
    let session_id = vpn.session_id.take();
    let connected_at = vpn.connected_at.take();
    let config_path = vpn.config_path.take();
    let server_id = vpn.server_id.take();

    if let Some(child) = child {
        kill_and_wait(&child);
        push_log(app, log_buffer, "sing-box process stopped.");
    }
    if let (Some(sid), Some(started)) = (&session_id, connected_at) {
        let _ = storage::close_session(app, sid, now_secs().saturating_sub(started), 0, 0);
    }
    if let Some(path) = &config_path {
        let _ = std::fs::remove_file(path);
    }
    emit_status(
        app,
        &VpnStatus {
            connected: false,
            server_id,
            session_id,
            connected_at,
        },
    );
    Ok(())
}

/// Best-effort kill of a running sing-box. Called from the app exit
/// handler so closing the window never orphans a TUN process.
pub fn shutdown(app: &AppHandle) {
    let Some(state) = app.try_state::<Mutex<VpnState>>() else {
        return;
    };
    let mut vpn = state.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(child) = vpn.child.take() {
        kill_and_wait(&child);
    }
}

/// Start sing-box with a config generated from the given server.
#[tauri::command]
pub fn vpn_connect(
    app: AppHandle,
    state: tauri::State<'_, Mutex<VpnState>>,
    log_buffer: tauri::State<'_, LogBuffer>,
    server_id: String,
) -> Result<String, String> {
    let mut vpn = state.lock().map_err(|e| e.to_string())?;

    if vpn.child.is_some() {
        disconnect_locked(&app, &mut vpn, &log_buffer)?;
    }

    let mut server = storage::get_server(&app, &server_id)?;

    // Apply the effective per-server config (most recently saved), if any:
    // MTU/DNS/routing override the server row; split-tunnel forces the
    // private-LAN bypass even in global mode; kill-switch maps to the
    // TUN strict_route flag applied after generation below.
    let mut kill_switch_override: Option<bool> = None;
    if let Some(cfg) = storage::effective_config(&app, &server_id) {
        if cfg.mtu >= 576 {
            server.mtu = cfg.mtu;
        }
        if !cfg.dns_servers.trim().is_empty() {
            server.dns_servers = cfg.dns_servers.clone();
        }
        if !cfg.routing.trim().is_empty() {
            server.routing = cfg.routing.clone();
        }
        if cfg.split_tunnel && server.routing == "global" {
            server.routing = "bypass-lan".to_string();
        }
        kill_switch_override = Some(cfg.kill_switch);
    }

    push_log(
        &app,
        &log_buffer,
        &format!(
            "Connecting to {} ({}:{})...",
            server.name, server.address, server.port
        ),
    );
    if server.protocol() == Protocol::Hysteria2 && !server.pin_sha256.trim().is_empty() {
        push_log(
            &app,
            &log_buffer,
            "WARNING: this Hysteria2 server uses pinSHA256 certificate pinning, \
             which sing-box < 1.15 cannot honour — the pin is NOT enforced. \
             Prefer servers with a publicly trusted certificate.",
        );
    }

    let mut config = generate_singbox_config(&server).map_err(|e| {
        log::error!("Cannot build sing-box config: {}", e);
        push_log(&app, &log_buffer, &format!("Cannot build sing-box config: {}", e));
        e
    })?;
    if let Some(kill_switch) = kill_switch_override {
        config["inbounds"][0]["strict_route"] = serde_json::json!(kill_switch);
    }

    let cfg_dir = config_dir(&app)?;
    let config_path = cfg_dir.join(format!("config-{}.json", server.id));

    // Remote rule-sets (bypass-cn) need a writable cache file: point it at
    // the app config dir instead of sing-box's CWD-relative default.
    if config["route"]["rule_set"].is_array() {
        config["experimental"]["cache_file"]["enabled"] = serde_json::json!(true);
        config["experimental"]["cache_file"]["path"] =
            serde_json::json!(cfg_dir.join("cache.db").to_string_lossy().to_string());
    }
    let config_json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    write_config_file(&config_path, &config_json)?;

    let bin = match singbox_binary_path(&app) {
        Ok(b) => b,
        Err(e) => {
            log::error!("{}", e);
            let _ = std::fs::remove_file(&config_path);
            push_log(&app, &log_buffer, &e);
            return Err(e);
        }
    };

    let version = match check_singbox_version(&bin) {
        Ok(v) => v,
        Err(e) => {
            log::error!("{}", e);
            let _ = std::fs::remove_file(&config_path);
            push_log(&app, &log_buffer, &e);
            return Err(e);
        }
    };
    push_log(&app, &log_buffer, &format!("Using sing-box {} — validating config...", version));
    if let Err(e) = check_config(&bin, &config_path) {
        log::error!("{}", e);
        let _ = std::fs::remove_file(&config_path);
        push_log(&app, &log_buffer, &e);
        return Err(e);
    }
    push_log(&app, &log_buffer, "Config OK. Starting sing-box (TUN mode needs administrator/root rights)...");

    let mut cmd = Command::new(&bin);
    cmd.arg("run")
        .arg("-c")
        .arg(&config_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = std::fs::remove_file(&config_path);
            let msg = format!("Failed to start sing-box: {}", e);
            log::error!("{}", msg);
            push_log(&app, &log_buffer, &msg);
            return Err(msg);
        }
    };
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let child_arc = Arc::new(Mutex::new(child));

    // Session row is created only after sing-box actually started.
    let session_id = match storage::create_session(&app, &server_id) {
        Ok(id) => id,
        Err(e) => {
            kill_and_wait(&child_arc);
            let _ = std::fs::remove_file(&config_path);
            return Err(format!("sing-box started but session could not be created: {}", e));
        }
    };

    vpn.generation += 1;
    let generation = vpn.generation;
    let connected_at = now_secs();
    vpn.child = Some(child_arc.clone());
    vpn.server_id = Some(server_id.clone());
    vpn.session_id = Some(session_id.clone());
    vpn.connected_at = Some(connected_at);
    vpn.config_path = Some(config_path);

    if let Some(out) = stdout {
        spawn_reader(out, app.clone(), false);
    }
    if let Some(err) = stderr {
        spawn_reader(err, app.clone(), true);
    }
    spawn_monitor(app.clone(), child_arc, generation);

    push_log(
        &app,
        &log_buffer,
        "sing-box started. If the tunnel does not come up, the sing-box log lines above will say why (usually: missing administrator rights for the TUN interface).",
    );
    emit_status(
        &app,
        &VpnStatus {
            connected: true,
            server_id: Some(server_id),
            session_id: Some(session_id.clone()),
            connected_at: Some(connected_at),
        },
    );

    Ok(session_id)
}

/// Stop sing-box and close the session.
#[tauri::command]
pub fn vpn_disconnect(
    app: AppHandle,
    state: tauri::State<'_, Mutex<VpnState>>,
    log_buffer: tauri::State<'_, LogBuffer>,
) -> Result<(), String> {
    let mut vpn = state.lock().map_err(|e| e.to_string())?;
    push_log(&app, &log_buffer, "Disconnecting...");
    disconnect_locked(&app, &mut vpn, &log_buffer)
}

/// Get the current VPN status.
#[tauri::command]
pub fn vpn_status(state: tauri::State<'_, Mutex<VpnState>>) -> Result<VpnStatus, String> {
    let vpn = state.lock().map_err(|e| e.to_string())?;
    Ok(VpnStatus {
        connected: vpn.child.is_some(),
        server_id: vpn.server_id.clone(),
        session_id: vpn.session_id.clone(),
        connected_at: vpn.connected_at,
    })
}

/// Get recent log lines from the buffer.
#[tauri::command]
pub fn get_logs(log_buffer: tauri::State<'_, LogBuffer>) -> Result<Vec<String>, String> {
    let lines = log_buffer
        .lines
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    Ok(lines)
}

/// Clear the log buffer.
#[tauri::command]
pub fn clear_logs(log_buffer: tauri::State<'_, LogBuffer>) -> Result<(), String> {
    let mut lines = log_buffer
        .lines
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    lines.clear();
    Ok(())
}
