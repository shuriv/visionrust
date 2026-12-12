// vpn.rs — sing-box process lifecycle, Clash API live traffic streaming,
// failsafe system proxy cleanup, and Auto-Switch Fastest Server engine.

use std::io::{BufRead, BufReader, Read};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

use crate::config::{generate_singbox_config_with_options, GenerateOptions, Protocol};
use crate::storage;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const MAX_LOG_LINES: usize = 600;

/// Ring buffer of recent sing-box log lines, shared as Tauri state.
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

pub fn push_log(app: &AppHandle, buffer: &LogBuffer, line: &str) {
    let timestamped = format!("[{}] {}", chrono::Local::now().format("%H:%M:%S"), line);
    {
        let mut lines = buffer.lines.lock().unwrap_or_else(|e| e.into_inner());
        lines.push(timestamped.clone());
        if lines.len() > MAX_LOG_LINES {
            let drain = lines.len() - MAX_LOG_LINES;
            lines.drain(..drain);
        }
    }
    let _ = app.emit("singbox-log", &timestamped);
}

/// Lock-free accumulated byte counters for the active session.
pub struct TrafficTotals {
    pub total_upload: AtomicU64,
    pub total_download: AtomicU64,
    pub up_bps: AtomicU64,
    pub down_bps: AtomicU64,
}

impl Default for TrafficTotals {
    fn default() -> Self {
        Self {
            total_upload: AtomicU64::new(0),
            total_download: AtomicU64::new(0),
            up_bps: AtomicU64::new(0),
            down_bps: AtomicU64::new(0),
        }
    }
}

/// Active VPN session state guarded by a Mutex (never held across slow I/O).
pub struct VpnState {
    pub active: bool,
    pub child: Option<Arc<Mutex<Child>>>,
    pub generation: u64,
    pub server_id: Option<String>,
    pub server_name: Option<String>,
    pub session_id: Option<String>,
    pub connected_at: Option<u64>,
    pub config_path: Option<PathBuf>,
    pub connection_mode: String,
    pub core_engine: String,
    pub mixed_port: u16,
    pub clash_addr: Option<String>,
    pub clash_secret: Option<String>,
    pub traffic: Arc<TrafficTotals>,
    pub cancel_flag: Arc<AtomicBool>,
}

impl Default for VpnState {
    fn default() -> Self {
        Self {
            active: false,
            child: None,
            generation: 0,
            server_id: None,
            server_name: None,
            session_id: None,
            connected_at: None,
            config_path: None,
            connection_mode: "proxy".to_string(),
            core_engine: "sing-box".to_string(),
            mixed_port: crate::config::DEFAULT_MIXED_PORT,
            clash_addr: None,
            clash_secret: None,
            traffic: Arc::new(TrafficTotals::default()),
            cancel_flag: Arc::new(AtomicBool::new(false)),
        }
    }
}

#[derive(serde::Serialize, Clone)]
pub struct VpnStatus {
    pub connected: bool,
    pub server_id: Option<String>,
    pub server_name: Option<String>,
    pub session_id: Option<String>,
    pub connected_at: Option<u64>,
    pub connection_mode: String,
    pub core_engine: String,
    pub upload_bytes: u64,
    pub download_bytes: u64,
    pub up_bps: u64,
    pub down_bps: u64,
}

#[derive(serde::Serialize, Clone)]
pub struct TrafficEvent {
    pub up_bps: u64,
    pub down_bps: u64,
    pub total_upload: u64,
    pub total_download: u64,
}

#[derive(serde::Serialize, Clone)]
pub struct AutoSwitchEvent {
    pub from_name: String,
    pub to_id: String,
    pub to_name: String,
    pub from_ms: Option<u64>,
    pub to_ms: u64,
    pub reason: String,
}

#[derive(serde::Serialize, Clone)]
pub struct ConnectFastestResult {
    pub server_id: String,
    pub server_name: String,
    pub latency_ms: u64,
    pub session_id: String,
}

#[derive(serde::Serialize, Clone)]
pub struct SystemInfo {
    pub platform: String,
    pub arch: String,
    pub is_elevated: bool,
    pub singbox_version: Option<String>,
}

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

fn sidecar_name() -> String {
    let triple = target_triple();
    if triple.is_empty() {
        "sing-box".to_string()
    } else {
        format!("sing-box-{}{}", triple, std::env::consts::EXE_SUFFIX)
    }
}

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

/// Pick an ephemeral free localhost port for sing-box's Clash API controller.
fn pick_ephemeral_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Cannot allocate Clash API port: {}", e))?;
    listener
        .local_addr()
        .map(|a| a.port())
        .map_err(|e| format!("Cannot read allocated port: {}", e))
}

/// Detect whether the process runs with Administrator (Windows) or root (Unix) privileges.
pub fn is_elevated() -> bool {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("net");
        cmd.args(["session"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        cmd.status().map(|s| s.success()).unwrap_or(false)
    }
    #[cfg(all(unix, not(target_os = "android"), not(target_os = "ios")))]
    {
        Command::new("id")
            .arg("-u")
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim() == "0")
            .unwrap_or(false)
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        true
    }
}

#[tauri::command]
pub fn get_system_info(app: AppHandle) -> SystemInfo {
    let sb_ver = singbox_binary_path(&app)
        .ok()
        .and_then(|b| check_singbox_version(&b).ok());
    SystemInfo {
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        is_elevated: is_elevated(),
        singbox_version: sb_ver,
    }
}

fn write_config_file(path: &Path, contents: &str) -> Result<(), String> {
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

fn run_capture(bin: &Path, args: &[&str]) -> Result<std::process::Output, String> {
    let mut cmd = Command::new(bin);
    cmd.args(args).stdin(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.output()
        .map_err(|e| format!("Failed to run {} {:?}: {}", bin.display(), args, e))
}

fn check_singbox_version(bin: &Path) -> Result<String, String> {
    let out = run_capture(bin, &["version"])?;
    let text = String::from_utf8_lossy(&out.stdout);
    let first = text.lines().next().unwrap_or("").trim();
    let version = first
        .strip_prefix("sing-box version ")
        .ok_or_else(|| format!("Cannot determine sing-box version from {:?}", first))?;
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
            "sing-box {} is too old — Vision requires sing-box >= 1.12.",
            version
        ));
    }
    Ok(version.to_string())
}

#[cfg(not(target_os = "android"))]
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
    Err(format!("sing-box rejected config: {}", summary))
}

#[cfg(windows)]
fn enable_system_proxy(proxy_port: u16) {
    let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings";
    let server = format!("127.0.0.1:{}", proxy_port);
    let cmds: [&[&str]; 3] = [
        &["add", key, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", "1", "/f"],
        &["add", key, "/v", "ProxyServer", "/t", "REG_SZ", "/d", &server, "/f"],
        &[
            "add",
            key,
            "/v",
            "ProxyOverride",
            "/t",
            "REG_SZ",
            "/d",
            "localhost;127.*;10.*;172.16.*;192.168.*;<local>",
            "/f",
        ],
    ];
    for args in cmds {
        let mut c = Command::new("reg");
        c.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        let _ = c.status();
    }
}

#[cfg(target_os = "macos")]
fn enable_system_proxy(proxy_port: u16) {
    let port_str = proxy_port.to_string();
    for svc in ["Wi-Fi", "Ethernet"] {
        let _ = Command::new("networksetup")
            .args(["-setwebproxy", svc, "127.0.0.1", &port_str])
            .status();
        let _ = Command::new("networksetup")
            .args(["-setsecurewebproxy", svc, "127.0.0.1", &port_str])
            .status();
        let _ = Command::new("networksetup")
            .args(["-setsocksfirewallproxy", svc, "127.0.0.1", &port_str])
            .status();
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn enable_system_proxy(proxy_port: u16) {
    let port_str = proxy_port.to_string();
    let _ = Command::new("gsettings")
        .args(["set", "org.gnome.system.proxy", "mode", "manual"])
        .status();
    let _ = Command::new("gsettings")
        .args(["set", "org.gnome.system.proxy.http", "host", "127.0.0.1"])
        .status();
    let _ = Command::new("gsettings")
        .args(["set", "org.gnome.system.proxy.http", "port", &port_str])
        .status();
    let _ = Command::new("gsettings")
        .args(["set", "org.gnome.system.proxy.https", "host", "127.0.0.1"])
        .status();
    let _ = Command::new("gsettings")
        .args(["set", "org.gnome.system.proxy.https", "port", &port_str])
        .status();
}

/// Failsafe OS proxy cleanup on Windows so killing any core never strands the
/// system with a dead `127.0.0.1:<mixed_port>` HTTP/SOCKS proxy.
#[cfg(windows)]
fn cleanup_system_proxy(mixed_port: u16) {
    let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings";
    let expected1 = format!("127.0.0.1:{}", mixed_port);
    let expected2 = format!("127.0.0.1:{}", mixed_port.saturating_add(1));
    let mut query = Command::new("reg");
    query
        .args(["query", key, "/v", "ProxyServer"])
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);
    if let Ok(out) = query.output() {
        let stdout = String::from_utf8_lossy(&out.stdout);
        if stdout.contains(&expected1) || stdout.contains(&expected2) {
            let mut disable = Command::new("reg");
            disable
                .args(["add", key, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", "0", "/f"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW);
            let _ = disable.status();
        }
    }
}

#[cfg(target_os = "macos")]
fn cleanup_system_proxy(_mixed_port: u16) {
    for svc in ["Wi-Fi", "Ethernet"] {
        let _ = Command::new("networksetup")
            .args(["-setwebproxystate", svc, "off"])
            .status();
        let _ = Command::new("networksetup")
            .args(["-setsecurewebproxystate", svc, "off"])
            .status();
        let _ = Command::new("networksetup")
            .args(["-setsocksfirewallproxystate", svc, "off"])
            .status();
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn cleanup_system_proxy(_mixed_port: u16) {
    let _ = Command::new("gsettings")
        .args(["set", "org.gnome.system.proxy", "mode", "none"])
        .status();
}

/// Gracefully stop a child process (SIGTERM on Unix with 1.5s grace, then SIGKILL).
fn stop_and_wait(child: &Arc<Mutex<Child>>, mixed_port: u16, was_proxy_mode: bool) {
    let mut guard = child.lock().unwrap_or_else(|e| e.into_inner());
    if matches!(guard.try_wait(), Ok(Some(_))) {
        if was_proxy_mode {
            cleanup_system_proxy(mixed_port);
        }
        return;
    }

    #[cfg(unix)]
    {
        let pid = guard.id();
        let _ = Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let deadline = std::time::Instant::now() + Duration::from_millis(1500);
        while std::time::Instant::now() < deadline {
            if matches!(guard.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    let _ = guard.kill();
    let _ = guard.wait();

    if was_proxy_mode {
        cleanup_system_proxy(mixed_port);
    }
}

fn emit_status(app: &AppHandle, status: &VpnStatus) {
    let _ = app.emit("vpn-status-changed", status);
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    crate::tray::refresh_tray(app);
}

#[cfg(not(target_os = "android"))]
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

/// Stream live bandwidth (`{"up":..., "down":...}`) from sing-box's Clash API.
fn spawn_traffic_poller(
    app: AppHandle,
    clash_addr: String,
    clash_secret: String,
    traffic: Arc<TrafficTotals>,
    cancel_flag: Arc<AtomicBool>,
) {
    tauri::async_runtime::spawn(async move {
        let client = match reqwest::Client::builder()
            .no_proxy()
            .build()
        {
            Ok(c) => c,
            Err(_) => return,
        };
        let url = format!("http://{}/traffic", clash_addr);

        while !cancel_flag.load(Ordering::Relaxed) {
            let req = client
                .get(&url)
                .header("Authorization", format!("Bearer {}", clash_secret))
                .send()
                .await;

            match req {
                Ok(mut resp) if resp.status().is_success() => {
                    let mut buf = String::new();
                    while !cancel_flag.load(Ordering::Relaxed) {
                        match resp.chunk().await {
                            Ok(Some(chunk)) => {
                                buf.push_str(&String::from_utf8_lossy(&chunk));
                                while let Some(nl) = buf.find('\n') {
                                    let line = buf[..nl].trim().to_string();
                                    buf.drain(..=nl);
                                    if line.is_empty() {
                                        continue;
                                    }
                                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) {
                                        let up = v.get("up").and_then(|x| x.as_u64()).unwrap_or(0);
                                        let down = v.get("down").and_then(|x| x.as_u64()).unwrap_or(0);
                                        traffic.up_bps.store(up, Ordering::Relaxed);
                                        traffic.down_bps.store(down, Ordering::Relaxed);
                                        let total_up = traffic.total_upload.fetch_add(up, Ordering::Relaxed) + up;
                                        let total_down = traffic.total_download.fetch_add(down, Ordering::Relaxed) + down;
                                        let _ = app.emit(
                                            "vpn-traffic",
                                            &TrafficEvent {
                                                up_bps: up,
                                                down_bps: down,
                                                total_upload: total_up,
                                                total_download: total_down,
                                            },
                                        );
                                    }
                                }
                            }
                            _ => break,
                        }
                    }
                }
                _ => {
                    tokio::time::sleep(Duration::from_millis(600)).await;
                }
            }
        }
    });
}

/// Background Auto-Switch Watchdog: monitors latency of the active server and
/// seamlessly fails over or switches to a significantly faster server.
fn spawn_auto_switch_watchdog(
    app: AppHandle,
    generation: u64,
    active_server_id: String,
    cancel_flag: Arc<AtomicBool>,
) {
    tauri::async_runtime::spawn(async move {
        loop {
            let settings = storage::load_app_settings(&app);
            let interval = Duration::from_secs(settings.auto_switch_interval_sec.max(15) as u64);
            // Sleep in 1s chunks so cancellation stops promptly.
            let mut slept = Duration::ZERO;
            while slept < interval {
                if cancel_flag.load(Ordering::Relaxed) {
                    return;
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
                slept += Duration::from_secs(1);
            }

            if cancel_flag.load(Ordering::Relaxed) {
                return;
            }

            let settings = storage::load_app_settings(&app);
            if !settings.auto_switch {
                continue;
            }

            // Confirm we are still on the same active connection generation.
            let still_current = app
                .try_state::<Mutex<VpnState>>()
                .and_then(|s| s.lock().ok().map(|v| v.active && v.generation == generation))
                .unwrap_or(false);
            if !still_current {
                return;
            }

            let Ok(servers) = storage::list_servers_internal(&app) else {
                continue;
            };
            if servers.len() < 2 {
                continue;
            }

            // Probe all servers in parallel.
            let Ok(pings) = storage::ping_all_servers(app.clone()).await else {
                continue;
            };

            if cancel_flag.load(Ordering::Relaxed) {
                return;
            }

            let cur_ms = pings
                .iter()
                .find(|p| p.id == active_server_id)
                .and_then(|p| p.latency_ms);

            let best = pings
                .iter()
                .filter_map(|p| p.latency_ms.map(|ms| (&p.id, ms)))
                .min_by_key(|(_, ms)| *ms);

            let Some((best_id, best_ms)) = best else {
                continue;
            };
            if best_id == &active_server_id {
                continue;
            }

            // Hysteresis prevents flapping:
            //   1) Current server unreachable -> immediate failover.
            //   2) Current latency > threshold AND candidate is at least 25% faster.
            //   3) Candidate is BOTH >= 35ms lower AND <= 70% of current latency.
            let reason = match cur_ms {
                None => Some("failover"),
                Some(cm) if cm > settings.auto_switch_threshold_ms as u64 && best_ms * 4 < cm * 3 => {
                    Some("high_latency")
                }
                Some(cm) if best_ms + 35 < cm && best_ms * 10 < cm * 7 => Some("faster_server"),
                _ => None,
            };

            let Some(reason) = reason else {
                continue;
            };

            let from_name = servers
                .iter()
                .find(|s| s.id == active_server_id)
                .map(|s| s.name.clone())
                .unwrap_or_default();
            let to_name = servers
                .iter()
                .find(|s| &s.id == best_id)
                .map(|s| s.name.clone())
                .unwrap_or_default();

            if let Some(buf) = app.try_state::<LogBuffer>() {
                push_log(
                    &app,
                    &buf,
                    &format!(
                        "Auto-switch ({}): {} ({:?}ms) -> {} ({}ms)",
                        reason, from_name, cur_ms, to_name, best_ms
                    ),
                );
            }

            let _ = storage::activate_server_internal(&app, best_id);
            if connect_internal(app.clone(), best_id.clone()).await.is_ok() {
                let _ = app.emit(
                    "vpn-auto-switched",
                    &AutoSwitchEvent {
                        from_name,
                        to_id: best_id.clone(),
                        to_name,
                        from_ms: cur_ms,
                        to_ms: best_ms,
                        reason: reason.to_string(),
                    },
                );
            }
            // This generation has now been superseded; the new connection spawns its own watchdog.
            return;
        }
    });
}

#[cfg(not(target_os = "android"))]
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

#[cfg(not(target_os = "android"))]
fn cleanup_after_exit(app: &AppHandle, generation: u64, status_note: &str) {
    let Some(state) = app.try_state::<Mutex<VpnState>>() else {
        return;
    };
    let (
        session_id,
        connected_at,
        config_path,
        server_id,
        server_name,
        mode,
        core_engine,
        mixed_port,
        traffic,
    ) = {
        let mut vpn = state.lock().unwrap_or_else(|e| e.into_inner());
        if vpn.generation != generation || !vpn.active {
            return;
        }
        vpn.active = false;
        vpn.child = None;
        vpn.clash_addr = None;
        vpn.clash_secret = None;
        vpn.cancel_flag.store(true, Ordering::Relaxed);
        (
            vpn.session_id.take(),
            vpn.connected_at.take(),
            vpn.config_path.take(),
            vpn.server_id.take(),
            vpn.server_name.take(),
            vpn.connection_mode.clone(),
            vpn.core_engine.clone(),
            vpn.mixed_port,
            vpn.traffic.clone(),
        )
    };

    if mode == "proxy" {
        cleanup_system_proxy(mixed_port);
    }

    let up = traffic.total_upload.load(Ordering::Relaxed);
    let down = traffic.total_download.load(Ordering::Relaxed);
    if let (Some(sid), Some(started)) = (&session_id, connected_at) {
        let _ = storage::close_session(app, sid, now_secs().saturating_sub(started), up, down);
    }
    if let Some(path) = &config_path {
        let _ = std::fs::remove_file(path);
    }
    if let Some(buf) = app.try_state::<LogBuffer>() {
        push_log(
            app,
            &buf,
            &format!(
                "{} exited unexpectedly ({}). The tunnel is DOWN.",
                core_engine, status_note
            ),
        );
    }
    emit_status(
        app,
        &VpnStatus {
            connected: false,
            server_id,
            server_name,
            session_id,
            connected_at,
            connection_mode: mode,
            core_engine,
            upload_bytes: up,
            download_bytes: down,
            up_bps: 0,
            down_bps: 0,
        },
    );
}

/// Disconnect cleanly without holding the state lock during blocking stop/reap.
pub fn disconnect_internal(app: &AppHandle) -> Result<(), String> {
    let Some(state) = app.try_state::<Mutex<VpnState>>() else {
        return Ok(());
    };
    let (
        child,
        session_id,
        connected_at,
        config_path,
        server_id,
        server_name,
        mode,
        core_engine,
        mixed_port,
        traffic,
    ) = {
        let mut vpn = state.lock().unwrap_or_else(|e| e.into_inner());
        vpn.active = false;
        vpn.clash_addr = None;
        vpn.clash_secret = None;
        vpn.cancel_flag.store(true, Ordering::Relaxed);
        (
            vpn.child.take(),
            vpn.session_id.take(),
            vpn.connected_at.take(),
            vpn.config_path.take(),
            vpn.server_id.take(),
            vpn.server_name.take(),
            vpn.connection_mode.clone(),
            vpn.core_engine.clone(),
            vpn.mixed_port,
            vpn.traffic.clone(),
        )
    };

    #[cfg(target_os = "android")]
    {
        let _ = crate::android_vpn::stop_android_vpn(app);
    }

    if let Some(child) = child {
        stop_and_wait(&child, mixed_port, mode == "proxy");
        if let Some(buf) = app.try_state::<LogBuffer>() {
            push_log(app, &buf, &format!("{} process stopped cleanly.", core_engine));
        }
    } else if mode == "proxy" {
        cleanup_system_proxy(mixed_port);
    }

    let up = traffic.total_upload.load(Ordering::Relaxed);
    let down = traffic.total_download.load(Ordering::Relaxed);
    if let (Some(sid), Some(started)) = (&session_id, connected_at) {
        let _ = storage::close_session(app, sid, now_secs().saturating_sub(started), up, down);
    }
    if let Some(path) = &config_path {
        let _ = std::fs::remove_file(path);
    }

    emit_status(
        app,
        &VpnStatus {
            connected: false,
            server_id,
            server_name,
            session_id,
            connected_at,
            connection_mode: mode,
            core_engine,
            upload_bytes: up,
            download_bytes: down,
            up_bps: 0,
            down_bps: 0,
        },
    );
    Ok(())
}

/// Clean shutdown called on app exit — stops sing-box, restores proxy, closes
/// the DB session with real byte totals, and deletes the credential config file.
pub fn shutdown(app: &AppHandle) {
    let _ = disconnect_internal(app);
}

/// Wait until sing-box's Clash API `/version` responds 200 OK or the child exits early.
#[cfg(not(target_os = "android"))]
async fn wait_for_singbox_ready(
    child: &Arc<Mutex<Child>>,
    clash_addr: &str,
    clash_secret: &str,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(250))
        .build()
        .map_err(|e| e.to_string())?;
    let url = format!("http://{}/version", clash_addr);

    for _ in 0..36 {
        // Check if sing-box crashed right after launch
        let exited = {
            let mut g = child.lock().unwrap_or_else(|e| e.into_inner());
            g.try_wait()
        };
        if let Ok(Some(status)) = exited {
            return Err(format!(
                "sing-box exited immediately ({}). Check Statistics -> Logs for details \
                 (in TUN mode, Administrator/root privileges are required; try System Proxy mode).",
                status
            ));
        }

        if let Ok(resp) = client
            .get(&url)
            .header("Authorization", format!("Bearer {}", clash_secret))
            .send()
            .await
        {
            if resp.status().is_success() {
                return Ok(());
            }
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    // Even if Clash API was slow on a loaded system, verify the process is still alive.
    let alive = {
        let mut g = child.lock().unwrap_or_else(|e| e.into_inner());
        matches!(g.try_wait(), Ok(None))
    };
    if alive {
        Ok(())
    } else {
        Err("Core exited during startup. Check Statistics -> Logs.".to_string())
    }
}

/// Wait until a local TCP port (e.g. Xray SOCKS5 inbound) accepts connections or child exits.
#[cfg(not(target_os = "android"))]
async fn wait_for_tcp_port_ready(child: &Arc<Mutex<Child>>, port: u16) -> Result<(), String> {
    for _ in 0..36 {
        let exited = {
            let mut g = child.lock().unwrap_or_else(|e| e.into_inner());
            g.try_wait()
        };
        if let Ok(Some(status)) = exited {
            return Err(format!(
                "Core exited immediately ({}). Check Statistics -> Logs for details.",
                status
            ));
        }
        if tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_ok() {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let alive = {
        let mut g = child.lock().unwrap_or_else(|e| e.into_inner());
        matches!(g.try_wait(), Ok(None))
    };
    if alive {
        Ok(())
    } else {
        Err("Core exited during startup. Check Statistics -> Logs.".to_string())
    }
}

/// Core async connect implementation (callable from frontend command, tray, and auto-switch).
pub async fn connect_internal(app: AppHandle, server_id: String) -> Result<String, String> {
    // Disconnect any active tunnel cleanly first (no mutex held during wait).
    let _ = disconnect_internal(&app);

    let mut server = storage::get_server(&app, &server_id)?;
    let settings = storage::load_app_settings(&app);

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

    let log_buf = app.try_state::<LogBuffer>();
    let log = |msg: &str| {
        if let Some(b) = &log_buf {
            push_log(&app, b, msg);
        }
    };

    let core_engine = if cfg!(target_os = "android") {
        "sing-box".to_string()
    } else {
        settings.core_engine.clone()
    };

    log(&format!(
        "Connecting to {} ({}:{}, core: {}, mode: {})...",
        server.name,
        server.address,
        server.port,
        core_engine,
        settings.connection_mode.to_uppercase()
    ));

    if settings.connection_mode == "tun" && !cfg!(target_os = "android") && !is_elevated() {
        log("WARNING: TUN mode usually requires Administrator/root rights. If connection fails, switch to System Proxy mode or run Vision elevated.");
    }
    if core_engine == "sing-box" && server.protocol() == Protocol::Hysteria2 && !server.pin_sha256.trim().is_empty() {
        log("WARNING: pinSHA256 certificate pinning is not enforced on sing-box 1.14.");
    }

    let clash_port = pick_ephemeral_port()?;
    let clash_addr = format!("127.0.0.1:{}", clash_port);
    let clash_secret = uuid::Uuid::new_v4().to_string();

    let cfg_dir = config_dir(&app)?;
    let config_path = cfg_dir.join(format!("config-{}-{}.json", core_engine, server.id));
    let cache_db_path = cfg_dir.join("cache.db").to_string_lossy().to_string();

    let extra_servers = if settings.group_strategy != "manual" {
        storage::list_servers_internal(&app)
            .unwrap_or_default()
            .into_iter()
            .filter(|s| s.id != server.id)
            .take(15)
            .collect()
    } else {
        Vec::new()
    };

    let opts = GenerateOptions {
        settings: settings.clone(),
        clash_api: Some((clash_addr.clone(), clash_secret.clone())),
        cache_db_path: Some(cache_db_path),
        android_tun_bridge: cfg!(target_os = "android"),
        kill_switch_override,
        extra_servers,
    };

    let config = match core_engine.as_str() {
        "xray" => crate::cores::generate_xray_config(&server, &opts),
        "mihomo" => crate::cores::generate_mihomo_config(&server, &opts),
        _ => generate_singbox_config_with_options(&server, &opts),
    }
    .map_err(|e| {
        log(&format!("Cannot build {} config: {}", core_engine, e));
        e
    })?;
    let config_json = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    write_config_file(&config_path, &config_json)?;

    // --- Android VpnService path ---
    #[cfg(target_os = "android")]
    {
        let per_app_list = crate::config::parse_list_items(&settings.per_app_list);
        crate::android_vpn::start_android_vpn(
            &app,
            config_path.to_string_lossy().to_string(),
            settings.mixed_port,
            server.name.clone(),
            settings.per_app_mode.clone(),
            per_app_list,
        )?;
        let session_id = storage::create_session(&app, &server_id)?;
        let connected_at = now_secs();
        let traffic = Arc::new(TrafficTotals::default());
        let cancel_flag = Arc::new(AtomicBool::new(false));
        let generation = {
            let state = app.state::<Mutex<VpnState>>();
            let mut vpn = state.lock().unwrap_or_else(|e| e.into_inner());
            vpn.generation += 1;
            vpn.active = true;
            vpn.server_id = Some(server_id.clone());
            vpn.server_name = Some(server.name.clone());
            vpn.session_id = Some(session_id.clone());
            vpn.connected_at = Some(connected_at);
            vpn.config_path = Some(config_path);
            vpn.connection_mode = "tun".to_string();
            vpn.core_engine = "sing-box".to_string();
            vpn.mixed_port = settings.mixed_port;
            vpn.clash_addr = Some(clash_addr.clone());
            vpn.clash_secret = Some(clash_secret.clone());
            vpn.traffic = traffic.clone();
            vpn.cancel_flag = cancel_flag.clone();
            vpn.generation
        };
        spawn_traffic_poller(app.clone(), clash_addr, clash_secret, traffic, cancel_flag.clone());
        if settings.auto_switch {
            spawn_auto_switch_watchdog(app.clone(), generation, server_id.clone(), cancel_flag);
        }
        emit_status(
            &app,
            &VpnStatus {
                connected: true,
                server_id: Some(server_id),
                server_name: Some(server.name),
                session_id: Some(session_id.clone()),
                connected_at: Some(connected_at),
                connection_mode: "tun".to_string(),
                core_engine: "sing-box".to_string(),
                upload_bytes: 0,
                download_bytes: 0,
                up_bps: 0,
                down_bps: 0,
            },
        );
        return Ok(session_id);
    }

    // --- Desktop multi-core sidecar path (sing-box / xray / mihomo) ---
    #[cfg(not(target_os = "android"))]
    {
        let bin = match crate::cores::resolve_core_binary(&app, &core_engine) {
            Ok(b) => b,
            Err(e) => {
                let _ = std::fs::remove_file(&config_path);
                log(&e);
                return Err(e);
            }
        };

        // Validate version + config on blocking pool so async runtime stays snappy.
        let bin_clone = bin.clone();
        let cfg_clone = config_path.clone();
        let core_clone = core_engine.clone();
        let validation = tokio::task::spawn_blocking(move || -> Result<String, String> {
            match core_clone.as_str() {
                "sing-box" => {
                    let ver = check_singbox_version(&bin_clone)?;
                    check_config(&bin_clone, &cfg_clone)?;
                    Ok(ver)
                }
                "xray" => {
                    let ver = crate::cores::detect_core_version("xray", &bin_clone)
                        .unwrap_or_else(|| "xray".to_string());
                    let cfg_str = cfg_clone.to_string_lossy().to_string();
                    let out = run_capture(&bin_clone, &["run", "-test", "-c", &cfg_str])?;
                    if !out.status.success() {
                        let err = String::from_utf8_lossy(&out.stderr);
                        let out_s = String::from_utf8_lossy(&out.stdout);
                        let msg = if err.trim().is_empty() { out_s } else { err };
                        return Err(format!("Xray rejected config: {}", msg.trim()));
                    }
                    Ok(ver)
                }
                "mihomo" => {
                    let ver = crate::cores::detect_core_version("mihomo", &bin_clone)
                        .unwrap_or_else(|| "mihomo".to_string());
                    let cfg_str = cfg_clone.to_string_lossy().to_string();
                    let out = run_capture(&bin_clone, &["-t", "-f", &cfg_str])?;
                    if !out.status.success() {
                        let err = String::from_utf8_lossy(&out.stderr);
                        let out_s = String::from_utf8_lossy(&out.stdout);
                        let msg = if err.trim().is_empty() { out_s } else { err };
                        return Err(format!("Mihomo rejected config: {}", msg.trim()));
                    }
                    Ok(ver)
                }
                _ => Err(format!("Unknown core engine: {}", core_clone)),
            }
        })
        .await
        .map_err(|e| e.to_string())?;

        let version = match validation {
            Ok(v) => v,
            Err(e) => {
                let _ = std::fs::remove_file(&config_path);
                log(&e);
                return Err(e);
            }
        };
        log(&format!("{} {} validated config OK. Launching...", core_engine, version));

        let mut cmd = Command::new(&bin);
        match core_engine.as_str() {
            "mihomo" => {
                cmd.arg("-f").arg(&config_path);
            }
            _ => {
                cmd.arg("run").arg("-c").arg(&config_path);
            }
        }
        if let Some(parent) = bin.parent() {
            cmd.current_dir(parent);
        }
        cmd.stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                let _ = std::fs::remove_file(&config_path);
                let msg = format!("Failed to spawn {}: {}", core_engine, e);
                log(&msg);
                return Err(msg);
            }
        };

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        if let Some(out) = stdout {
            spawn_reader(out, app.clone(), false);
        }
        if let Some(err) = stderr {
            spawn_reader(err, app.clone(), true);
        }

        let child_arc = Arc::new(Mutex::new(child));
        let has_clash_api = core_engine == "sing-box" || core_engine == "mihomo";

        // Verify the core actually initialized its inbounds before reporting Connected!
        let ready_res = if has_clash_api {
            wait_for_singbox_ready(&child_arc, &clash_addr, &clash_secret).await
        } else {
            wait_for_tcp_port_ready(&child_arc, settings.mixed_port).await
        };
        if let Err(e) = ready_res {
            stop_and_wait(&child_arc, settings.mixed_port, settings.connection_mode == "proxy");
            let _ = std::fs::remove_file(&config_path);
            log(&e);
            return Err(e);
        }

        // For xray & mihomo in proxy mode, Vision sets OS system proxy explicitly (sing-box does it natively).
        if settings.connection_mode == "proxy" && core_engine != "sing-box" {
            let sys_port = if core_engine == "xray" {
                settings.mixed_port.saturating_add(1)
            } else {
                settings.mixed_port
            };
            enable_system_proxy(sys_port);
        }

        let session_id = match storage::create_session(&app, &server_id) {
            Ok(id) => id,
            Err(e) => {
                stop_and_wait(&child_arc, settings.mixed_port, settings.connection_mode == "proxy");
                let _ = std::fs::remove_file(&config_path);
                return Err(format!("Failed to record session: {}", e));
            }
        };

        let connected_at = now_secs();
        let traffic = Arc::new(TrafficTotals::default());
        let cancel_flag = Arc::new(AtomicBool::new(false));
        let generation = {
            let state = app.state::<Mutex<VpnState>>();
            let mut vpn = state.lock().unwrap_or_else(|e| e.into_inner());
            vpn.generation += 1;
            vpn.active = true;
            vpn.child = Some(child_arc.clone());
            vpn.server_id = Some(server_id.clone());
            vpn.server_name = Some(server.name.clone());
            vpn.session_id = Some(session_id.clone());
            vpn.connected_at = Some(connected_at);
            vpn.config_path = Some(config_path);
            vpn.connection_mode = settings.connection_mode.clone();
            vpn.core_engine = core_engine.clone();
            vpn.mixed_port = settings.mixed_port;
            vpn.clash_addr = if has_clash_api { Some(clash_addr.clone()) } else { None };
            vpn.clash_secret = if has_clash_api { Some(clash_secret.clone()) } else { None };
            vpn.traffic = traffic.clone();
            vpn.cancel_flag = cancel_flag.clone();
            vpn.generation
        };

        spawn_monitor(app.clone(), child_arc, generation);
        if has_clash_api {
            spawn_traffic_poller(
                app.clone(),
                clash_addr,
                clash_secret,
                traffic,
                cancel_flag.clone(),
            );
        }
        if settings.auto_switch {
            spawn_auto_switch_watchdog(app.clone(), generation, server_id.clone(), cancel_flag);
        }

        log(&format!(
            "Tunnel UP [{}] — {} ({} mode, local proxy 127.0.0.1:{}).",
            core_engine,
            server.name,
            settings.connection_mode.to_uppercase(),
            settings.mixed_port
        ));

        emit_status(
            &app,
            &VpnStatus {
                connected: true,
                server_id: Some(server_id),
                server_name: Some(server.name),
                session_id: Some(session_id.clone()),
                connected_at: Some(connected_at),
                connection_mode: settings.connection_mode,
                core_engine,
                upload_bytes: 0,
                download_bytes: 0,
                up_bps: 0,
                down_bps: 0,
            },
        );

        Ok(session_id)
    }
}

/// Ping all servers in parallel, activate the fastest reachable server, and connect!
pub async fn connect_fastest_internal(app: AppHandle) -> Result<ConnectFastestResult, String> {
    let servers = storage::list_servers_internal(&app)?;
    if servers.is_empty() {
        return Err("No servers configured. Add a server or subscription first.".to_string());
    }

    if let Some(buf) = app.try_state::<LogBuffer>() {
        push_log(
            &app,
            &buf,
            &format!("Auto-select: testing latency across {} servers...", servers.len()),
        );
    }

    let pings = storage::ping_all_servers(app.clone()).await?;
    let best = pings
        .iter()
        .filter_map(|p| p.latency_ms.map(|ms| (&p.id, ms)))
        .min_by_key(|(_, ms)| *ms)
        .ok_or_else(|| "All servers timed out or are unreachable.".to_string())?;

    let (best_id, best_ms) = best;
    let best_name = servers
        .iter()
        .find(|s| &s.id == best_id)
        .map(|s| s.name.clone())
        .unwrap_or_else(|| best_id.clone());

    storage::activate_server_internal(&app, best_id)?;
    let session_id = connect_internal(app.clone(), best_id.clone()).await?;

    Ok(ConnectFastestResult {
        server_id: best_id.clone(),
        server_name: best_name,
        latency_ms: best_ms,
        session_id,
    })
}

// ===========================================================================
// Tauri Commands
// ===========================================================================

#[tauri::command]
pub async fn vpn_connect(app: AppHandle, server_id: String) -> Result<String, String> {
    connect_internal(app, server_id).await
}

#[tauri::command]
pub async fn vpn_connect_fastest(app: AppHandle) -> Result<ConnectFastestResult, String> {
    connect_fastest_internal(app).await
}

#[tauri::command]
pub async fn vpn_disconnect(app: AppHandle) -> Result<(), String> {
    if let Some(buf) = app.try_state::<LogBuffer>() {
        push_log(&app, &buf, "Disconnecting...");
    }
    tokio::task::spawn_blocking(move || disconnect_internal(&app))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn vpn_status(state: tauri::State<'_, Mutex<VpnState>>) -> Result<VpnStatus, String> {
    let vpn = state.lock().map_err(|e| e.to_string())?;
    Ok(VpnStatus {
        connected: vpn.active,
        server_id: vpn.server_id.clone(),
        server_name: vpn.server_name.clone(),
        session_id: vpn.session_id.clone(),
        connected_at: vpn.connected_at,
        connection_mode: vpn.connection_mode.clone(),
        core_engine: vpn.core_engine.clone(),
        upload_bytes: vpn.traffic.total_upload.load(Ordering::Relaxed),
        download_bytes: vpn.traffic.total_download.load(Ordering::Relaxed),
        up_bps: vpn.traffic.up_bps.load(Ordering::Relaxed),
        down_bps: vpn.traffic.down_bps.load(Ordering::Relaxed),
    })
}

#[tauri::command]
pub fn get_logs(log_buffer: tauri::State<'_, LogBuffer>) -> Result<Vec<String>, String> {
    let lines = log_buffer
        .lines
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    Ok(lines)
}

#[tauri::command]
pub fn clear_logs(log_buffer: tauri::State<'_, LogBuffer>) -> Result<(), String> {
    let mut lines = log_buffer
        .lines
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    lines.clear();
    Ok(())
}

// ===========================================================================
// Clash API Live Memory Monitor & Packet / Connections Inspector
// ===========================================================================

#[derive(serde::Serialize, Clone, Debug)]
pub struct ClashConnection {
    pub id: String,
    pub host: String,
    pub dst_ip: String,
    pub dst_port: String,
    pub src_ip: String,
    pub network: String,
    pub rule: String,
    pub rule_payload: String,
    pub chains: Vec<String>,
    pub upload: u64,
    pub download: u64,
    pub start: String,
    pub process: String,
}

#[derive(serde::Serialize, Clone, Debug)]
pub struct RuntimeMetrics {
    pub core_engine: String,
    pub connected: bool,
    pub memory_inuse_bytes: u64,
    pub active_connections: usize,
    pub wifi_ssid: Option<String>,
}

fn active_clash_endpoint(app: &AppHandle) -> Option<(String, String, String)> {
    app.try_state::<Mutex<VpnState>>().and_then(|s| {
        s.lock().ok().and_then(|v| {
            if v.active {
                let addr = v.clash_addr.clone()?;
                let secret = v.clash_secret.clone()?;
                Some((addr, secret, v.core_engine.clone()))
            } else {
                None
            }
        })
    })
}

#[tauri::command]
pub async fn get_clash_connections(app: AppHandle) -> Result<Vec<ClashConnection>, String> {
    let Some((addr, secret, _)) = active_clash_endpoint(&app) else {
        return Ok(Vec::new());
    };
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(format!("http://{}/connections", addr))
        .header("Authorization", format!("Bearer {}", secret))
        .send()
        .await
        .map_err(|e| format!("Cannot read Clash connections: {}", e))?;
    if !resp.status().is_success() {
        return Ok(Vec::new());
    }
    let val: serde_json::Value = resp.json().await.unwrap_or_default();
    let arr = val
        .get("connections")
        .and_then(|c| c.as_array())
        .cloned()
        .unwrap_or_default();

    let mut out = Vec::with_capacity(arr.len());
    for item in arr.into_iter().take(200) {
        let meta = item.get("metadata").cloned().unwrap_or_default();
        let str_field = |obj: &serde_json::Value, key: &str| {
            obj.get(key)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string()
        };
        let chains = item
            .get("chains")
            .and_then(|c| c.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        out.push(ClashConnection {
            id: str_field(&item, "id"),
            host: str_field(&meta, "host"),
            dst_ip: str_field(&meta, "destinationIP"),
            dst_port: str_field(&meta, "destinationPort"),
            src_ip: str_field(&meta, "sourceIP"),
            network: str_field(&meta, "network"),
            rule: str_field(&item, "rule"),
            rule_payload: str_field(&item, "rulePayload"),
            chains,
            upload: item.get("upload").and_then(|v| v.as_u64()).unwrap_or(0),
            download: item.get("download").and_then(|v| v.as_u64()).unwrap_or(0),
            start: str_field(&item, "start"),
            process: str_field(&meta, "processPath"),
        });
    }
    Ok(out)
}

#[tauri::command]
pub async fn close_clash_connection(app: AppHandle, id: Option<String>) -> Result<(), String> {
    let Some((addr, secret, _)) = active_clash_endpoint(&app) else {
        return Ok(());
    };
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|e| e.to_string())?;
    let url = match id {
        Some(conn_id) if !conn_id.trim().is_empty() => {
            format!("http://{}/connections/{}", addr, conn_id)
        }
        _ => format!("http://{}/connections", addr),
    };
    let _ = client
        .delete(&url)
        .header("Authorization", format!("Bearer {}", secret))
        .send()
        .await;
    Ok(())
}

#[tauri::command]
pub async fn get_runtime_metrics(app: AppHandle) -> Result<RuntimeMetrics, String> {
    let wifi_ssid = tokio::task::spawn_blocking(detect_wifi_ssid)
        .await
        .ok()
        .flatten();

    let Some((addr, secret, core_engine)) = active_clash_endpoint(&app) else {
        let settings = storage::load_app_settings(&app);
        let connected = app
            .try_state::<Mutex<VpnState>>()
            .and_then(|s| s.lock().ok().map(|v| v.active))
            .unwrap_or(false);
        return Ok(RuntimeMetrics {
            core_engine: settings.core_engine,
            connected,
            memory_inuse_bytes: 0,
            active_connections: 0,
            wifi_ssid,
        });
    };

    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(1600))
        .build()
        .map_err(|e| e.to_string())?;

    // Clash API `/memory` streams one JSON line per second; read the first chunk cleanly.
    let mut memory_inuse_bytes = 0u64;
    if let Ok(mut resp) = client
        .get(format!("http://{}/memory", addr))
        .header("Authorization", format!("Bearer {}", secret))
        .send()
        .await
    {
        if let Ok(Ok(Some(chunk))) =
            tokio::time::timeout(Duration::from_millis(1200), resp.chunk()).await
        {
            let text = String::from_utf8_lossy(&chunk);
            if let Some(first_line) = text.lines().find(|l| l.trim().starts_with('{')) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(first_line) {
                    memory_inuse_bytes = v.get("inuse").and_then(|x| x.as_u64()).unwrap_or(0);
                }
            }
        }
    }

    let mut active_connections = 0usize;
    if let Ok(resp) = client
        .get(format!("http://{}/connections", addr))
        .header("Authorization", format!("Bearer {}", secret))
        .send()
        .await
    {
        if let Ok(v) = resp.json::<serde_json::Value>().await {
            active_connections = v
                .get("connections")
                .and_then(|c| c.as_array())
                .map(|a| a.len())
                .unwrap_or(0);
        }
    }

    Ok(RuntimeMetrics {
        core_engine,
        connected: true,
        memory_inuse_bytes,
        active_connections,
        wifi_ssid,
    })
}

// ===========================================================================
// "Fix Network" / Reset Network Recovery Tool
// ===========================================================================

#[tauri::command]
pub async fn reset_network(app: AppHandle) -> Result<Vec<String>, String> {
    let app_clone = app.clone();
    tokio::task::spawn_blocking(move || -> Result<Vec<String>, String> {
        let mut steps: Vec<String> = Vec::new();

        // 1. Stop any active Vision VPN session
        let _ = disconnect_internal(&app_clone);
        steps.push("Disconnected active VPN tunnel".to_string());

        // 2. Kill any orphaned core processes & force-clear OS proxy + DNS cache
        #[cfg(windows)]
        {
            for proc_name in ["sing-box.exe", "xray.exe", "mihomo.exe"] {
                let mut tk = Command::new("taskkill");
                tk.args(["/F", "/IM", proc_name])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .creation_flags(CREATE_NO_WINDOW);
                if tk.status().map(|s| s.success()).unwrap_or(false) {
                    steps.push(format!("Terminated stale {}", proc_name));
                }
            }
            let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings";
            let mut disable = Command::new("reg");
            disable
                .args(["add", key, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", "0", "/f"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW);
            if disable.status().map(|s| s.success()).unwrap_or(false) {
                steps.push("Disabled Windows system proxy (ProxyEnable=0)".to_string());
            }
            let mut del_srv = Command::new("reg");
            del_srv
                .args(["delete", key, "/v", "ProxyServer", "/f"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW);
            let _ = del_srv.status();

            let mut flush = Command::new("ipconfig");
            flush
                .args(["/flushdns"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW);
            if flush.status().map(|s| s.success()).unwrap_or(false) {
                steps.push("Flushed Windows DNS resolver cache".to_string());
            }
        }

        #[cfg(target_os = "macos")]
        {
            for bin in ["sing-box", "xray", "mihomo"] {
                let _ = Command::new("pkill").args(["-f", bin]).status();
            }
            cleanup_system_proxy(0);
            let _ = Command::new("dscacheutil").arg("-flushcache").status();
            steps.push("Reset macOS system proxy and flushed DNS cache".to_string());
        }

        #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
        {
            for bin in ["sing-box", "xray", "mihomo"] {
                let _ = Command::new("pkill").args(["-f", bin]).status();
            }
            cleanup_system_proxy(0);
            steps.push("Reset desktop proxy settings and cleaned core processes".to_string());
        }

        // 3. Remove stale temporary generated configs
        if let Ok(dir) = config_dir(&app_clone) {
            if let Ok(entries) = std::fs::read_dir(&dir) {
                let mut removed = 0usize;
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if name.starts_with("config-") && name.ends_with(".json") {
                        if std::fs::remove_file(entry.path()).is_ok() {
                            removed += 1;
                        }
                    }
                }
                if removed > 0 {
                    steps.push(format!("Cleaned {} temporary config file(s)", removed));
                }
            }
        }

        if let Some(buf) = app_clone.try_state::<LogBuffer>() {
            push_log(
                &app_clone,
                &buf,
                &format!("Network reset complete: {}", steps.join("; ")),
            );
        }

        Ok(steps)
    })
    .await
    .map_err(|e| e.to_string())?
}

// ===========================================================================
// Wi-Fi Trusted Networks Detection & Automation + Sleep Guard + URL Schemes
// ===========================================================================

pub fn detect_wifi_ssid() -> Option<String> {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("netsh");
        cmd.args(["wlan", "show", "interfaces"])
            .stdin(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW);
        let out = cmd.output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with("SSID") && !trimmed.starts_with("BSSID") {
                if let Some((_, val)) = trimmed.split_once(':') {
                    let ssid = val.trim().to_string();
                    if !ssid.is_empty() {
                        return Some(ssid);
                    }
                }
            }
        }
        None
    }
    #[cfg(target_os = "macos")]
    {
        let out = Command::new("networksetup")
            .args(["-getairportnetwork", "en0"])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        if let Some((_, val)) = text.split_once("Current Wi-Fi Network:") {
            let ssid = val.trim().to_string();
            if !ssid.is_empty() {
                return Some(ssid);
            }
        }
        None
    }
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
    {
        if let Ok(out) = Command::new("iwgetid").arg("-r").output() {
            let ssid = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !ssid.is_empty() {
                return Some(ssid);
            }
        }
        if let Ok(out) = Command::new("nmcli")
            .args(["-t", "-f", "active,ssid", "dev", "wifi"])
            .output()
        {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                if let Some(ssid) = line.strip_prefix("yes:") {
                    if !ssid.trim().is_empty() {
                        return Some(ssid.trim().to_string());
                    }
                }
            }
        }
        None
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        None
    }
}

#[tauri::command]
pub async fn get_current_wifi_ssid() -> Option<String> {
    tokio::task::spawn_blocking(detect_wifi_ssid)
        .await
        .ok()
        .flatten()
}

/// Spawn background monitors (Sleep Guard, Wi-Fi Trusted Networks, Periodic Subscription Refresh).
pub fn spawn_background_services(app: AppHandle) {
    // 1. Disconnect-on-Sleep detector (detects wall-clock jumps vs monotonic clock)
    let app_sleep = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut last_wall = SystemTime::now();
        let mut last_mono = std::time::Instant::now();
        loop {
            tokio::time::sleep(Duration::from_secs(5)).await;
            let now_wall = SystemTime::now();
            let now_mono = std::time::Instant::now();
            let wall_delta = now_wall
                .duration_since(last_wall)
                .unwrap_or(Duration::ZERO);
            let mono_delta = now_mono.saturating_duration_since(last_mono);
            last_wall = now_wall;
            last_mono = now_mono;

            // If wall clock jumped > 20s ahead of monotonic elapsed time, system slept/hibernated.
            if wall_delta > mono_delta + Duration::from_secs(20) {
                let settings = storage::load_app_settings(&app_sleep);
                let is_active = app_sleep
                    .try_state::<Mutex<VpnState>>()
                    .and_then(|s| s.lock().ok().map(|v| v.active))
                    .unwrap_or(false);
                if settings.disconnect_on_sleep && is_active {
                    if let Some(buf) = app_sleep.try_state::<LogBuffer>() {
                        push_log(
                            &app_sleep,
                            &buf,
                            "System resume from sleep detected — disconnecting VPN per policy.",
                        );
                    }
                    let _ = disconnect_internal(&app_sleep);
                    let _ = app_sleep.emit("vpn-sleep-disconnected", true);
                }
            }
        }
    });

    // 2. Wi-Fi Trusted Networks automation (desktop)
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let app_wifi = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut last_ssid: Option<String> = None;
            loop {
                tokio::time::sleep(Duration::from_secs(10)).await;
                let settings = storage::load_app_settings(&app_wifi);
                if !settings.wifi_automation {
                    last_ssid = None;
                    continue;
                }
                let current_ssid = tokio::task::spawn_blocking(detect_wifi_ssid)
                    .await
                    .ok()
                    .flatten();
                if current_ssid == last_ssid {
                    continue;
                }
                last_ssid = current_ssid.clone();

                let Some(ssid) = current_ssid else {
                    continue;
                };
                let trusted = crate::config::parse_list_items(&settings.trusted_wifi_ssids);
                let is_trusted = trusted
                    .iter()
                    .any(|t| t.eq_ignore_ascii_case(&ssid));
                let is_active = app_wifi
                    .try_state::<Mutex<VpnState>>()
                    .and_then(|s| s.lock().ok().map(|v| v.active))
                    .unwrap_or(false);

                if is_trusted && is_active {
                    if let Some(buf) = app_wifi.try_state::<LogBuffer>() {
                        push_log(
                            &app_wifi,
                            &buf,
                            &format!("Trusted Wi-Fi '{}' joined — disconnecting VPN.", ssid),
                        );
                    }
                    let _ = disconnect_internal(&app_wifi);
                    let _ = app_wifi.emit(
                        "vpn-wifi-event",
                        serde_json::json!({ "action": "disconnected", "ssid": ssid }),
                    );
                } else if !is_trusted && !is_active {
                    if let Some(srv) = storage::find_active_server(&app_wifi) {
                        if let Some(buf) = app_wifi.try_state::<LogBuffer>() {
                            push_log(
                                &app_wifi,
                                &buf,
                                &format!("Untrusted Wi-Fi '{}' joined — auto-connecting VPN.", ssid),
                            );
                        }
                        if connect_internal(app_wifi.clone(), srv.id).await.is_ok() {
                            let _ = app_wifi.emit(
                                "vpn-wifi-event",
                                serde_json::json!({ "action": "connected", "ssid": ssid }),
                            );
                        }
                    }
                }
            }
        });
    }

    // 3. Periodic Subscription Auto-Refresh loop
    let app_subs = app;
    tauri::async_runtime::spawn(async move {
        let mut last_refresh = std::time::Instant::now();
        loop {
            tokio::time::sleep(Duration::from_secs(60 * 15)).await;
            let settings = storage::load_app_settings(&app_subs);
            if !settings.auto_update_subs {
                continue;
            }
            let interval = Duration::from_secs(settings.sub_update_interval_hours.max(1) as u64 * 3600);
            if last_refresh.elapsed() >= interval {
                last_refresh = std::time::Instant::now();
                let _ = storage::refresh_all_subscriptions(app_subs.clone()).await;
            }
        }
    });
}

// ===========================================================================
// Desktop Global Hotkeys & URL Scheme Registration
// ===========================================================================

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn apply_global_hotkeys(app: &AppHandle, settings: &crate::config::AppSettings) {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if !settings.hotkeys_enabled {
        return;
    }

    // 1. Toggle VPN
    let hk_vpn = settings.hotkey_toggle_vpn.trim().to_string();
    if !hk_vpn.is_empty() {
        let _ = gs.on_shortcut(hk_vpn.as_str(), |app, _shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            let handle = app.clone();
            let active = handle
                .try_state::<Mutex<VpnState>>()
                .and_then(|s| s.lock().ok().map(|v| v.active))
                .unwrap_or(false);
            tauri::async_runtime::spawn(async move {
                if active {
                    let _ = disconnect_internal(&handle);
                } else if let Some(srv) = storage::find_active_server(&handle) {
                    let _ = connect_internal(handle, srv.id).await;
                }
            });
        });
    }

    // 2. Cycle Routing Mode (bypass-lan -> bypass-ru -> global)
    let hk_routing = settings.hotkey_switch_routing.trim().to_string();
    if !hk_routing.is_empty() {
        let _ = gs.on_shortcut(hk_routing.as_str(), |app, _shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            let handle = app.clone();
            let mut s = storage::load_app_settings(&handle);
            s.routing_mode = match s.routing_mode.as_str() {
                "bypass-lan" => "bypass-ru".to_string(),
                "bypass-ru" => "global".to_string(),
                _ => "bypass-lan".to_string(),
            };
            if let Some(db) = handle.try_state::<storage::DbState>() {
                if let Ok(saved) = storage::save_app_settings(handle.clone(), db, s) {
                    let _ = handle.emit("settings-changed", &saved);
                }
            }
            let active_id = handle
                .try_state::<Mutex<VpnState>>()
                .and_then(|st| st.lock().ok().and_then(|v| if v.active { v.server_id.clone() } else { None }));
            if let Some(sid) = active_id {
                tauri::async_runtime::spawn(async move {
                    let _ = connect_internal(handle, sid).await;
                });
            }
        });
    }

    // 3. Toggle Proxy / TUN mode
    let hk_proxy = settings.hotkey_toggle_mode.trim().to_string();
    if !hk_proxy.is_empty() {
        let _ = gs.on_shortcut(hk_proxy.as_str(), |app, _shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            let handle = app.clone();
            let mut s = storage::load_app_settings(&handle);
            s.connection_mode = if s.connection_mode == "proxy" {
                "tun".to_string()
            } else {
                "proxy".to_string()
            };
            if let Some(db) = handle.try_state::<storage::DbState>() {
                if let Ok(saved) = storage::save_app_settings(handle.clone(), db, s) {
                    let _ = handle.emit("settings-changed", &saved);
                }
            }
            let active_id = handle
                .try_state::<Mutex<VpnState>>()
                .and_then(|st| st.lock().ok().and_then(|v| if v.active { v.server_id.clone() } else { None }));
            if let Some(sid) = active_id {
                tauri::async_runtime::spawn(async move {
                    let _ = connect_internal(handle, sid).await;
                });
            }
        });
    }
}

/// Register Vision/Incy/Happ URL schemes in OS registry (Windows HKCU — no Admin required).
#[tauri::command]
pub fn register_url_schemes() -> Result<Vec<String>, String> {
    let schemes = [
        "vision",
        "happ",
        "v2rayng",
        "sub",
        "vless",
        "vmess",
        "trojan",
        "ss",
        "hysteria2",
        "hy2",
        "tuic",
        "wireguard",
    ];

    #[cfg(windows)]
    {
        let exe = std::env::current_exe()
            .map_err(|e| format!("Cannot resolve Vision executable path: {}", e))?;
        let cmd_val = format!("\"{}\" \"%1\"", exe.to_string_lossy());
        let mut registered = Vec::new();
        for scheme in schemes {
            let base_key = format!(r"HKCU\Software\Classes\{}", scheme);
            let open_key = format!(r"{}\shell\open\command", base_key);
            let title = format!("URL:Vision VPN ({})", scheme);
            for args in [
                vec!["add", &base_key, "/ve", "/t", "REG_SZ", "/d", &title, "/f"],
                vec!["add", &base_key, "/v", "URL Protocol", "/t", "REG_SZ", "/d", "", "/f"],
                vec!["add", &open_key, "/ve", "/t", "REG_SZ", "/d", &cmd_val, "/f"],
            ] {
                let mut c = Command::new("reg");
                c.args(&args)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .creation_flags(CREATE_NO_WINDOW);
                let _ = c.status();
            }
            registered.push(format!("{}://", scheme));
        }
        Ok(registered)
    }

    #[cfg(not(windows))]
    {
        Ok(schemes.iter().map(|s| format!("{}://", s)).collect())
    }
}
