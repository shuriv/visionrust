// android_vpn.rs — Rust <-> Kotlin Tauri mobile plugin bridge for Android VpnService.
// Compiled only on Android targets (`#[cfg(target_os = "android")]`).

use serde::Serialize;
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    AppHandle, Manager, Runtime,
};

pub struct AndroidVpnHandle<R: Runtime>(pub PluginHandle<R>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StartVpnArgs {
    config_path: String,
    mixed_port: u16,
    server_name: String,
    per_app_mode: String,
    per_app_list: Vec<String>,
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("vision-vpn")
        .setup(|app, api| {
            let handle = api.register_android_plugin("com.vision.vpn", "VisionVpnPlugin")?;
            app.manage(AndroidVpnHandle(handle));
            Ok(())
        })
        .build()
}

pub fn start_android_vpn(
    app: &AppHandle,
    config_path: String,
    mixed_port: u16,
    server_name: String,
    per_app_mode: String,
    per_app_list: Vec<String>,
) -> Result<(), String> {
    let handle = app
        .try_state::<AndroidVpnHandle<tauri::Wry>>()
        .ok_or_else(|| "Android VPN plugin is not initialized".to_string())?;
    handle
        .0
        .run_mobile_plugin::<serde_json::Value>(
            "startVpn",
            StartVpnArgs {
                config_path,
                mixed_port,
                server_name,
                per_app_mode,
                per_app_list,
            },
        )
        .map(|_| ())
        .map_err(|e| format!("Android VpnService start failed: {}", e))
}

pub fn stop_android_vpn(app: &AppHandle) -> Result<(), String> {
    let handle = app
        .try_state::<AndroidVpnHandle<tauri::Wry>>()
        .ok_or_else(|| "Android VPN plugin is not initialized".to_string())?;
    handle
        .0
        .run_mobile_plugin::<serde_json::Value>("stopVpn", serde_json::json!({}))
        .map(|_| ())
        .map_err(|e| format!("Android VpnService stop failed: {}", e))
}

pub fn take_pending_deep_link(app: &AppHandle) -> Option<String> {
    let handle = app.try_state::<AndroidVpnHandle<tauri::Wry>>()?;
    let val = handle
        .0
        .run_mobile_plugin::<serde_json::Value>("getPendingDeepLink", serde_json::json!({}))
        .ok()?;
    val.get("uri")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}
