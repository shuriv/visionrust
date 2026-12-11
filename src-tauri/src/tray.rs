// tray.rs — Native desktop system tray with dynamic status, quick connect/disconnect,
// auto-switch fastest server, mode/routing switchers, server quick-pick submenu,
// and minimize-to-tray window management.

use std::sync::Mutex;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Runtime,
};

use crate::storage;
use crate::vpn::{self, VpnState};

pub const TRAY_ID: &str = "vision-tray";

/// Show and focus the main window (restoring it if minimized or hidden in tray).
pub fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Toggle main window visibility (used on tray left-click).
pub fn toggle_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window("main") {
        let visible = w.is_visible().unwrap_or(false);
        let minimized = w.is_minimized().unwrap_or(false);
        if visible && !minimized {
            let _ = w.hide();
        } else {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }
}

fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let (connected, active_name, active_id) = app
        .try_state::<Mutex<VpnState>>()
        .and_then(|s| {
            s.lock().ok().map(|v| {
                (
                    v.active,
                    v.server_name.clone(),
                    v.server_id.clone(),
                )
            })
        })
        .unwrap_or((false, None, None));

    let settings = storage::load_app_settings(app);
    let servers = storage::list_servers_internal(app).unwrap_or_default();
    let active_server = servers.iter().find(|s| s.is_active);
    let display_name = active_name
        .or_else(|| active_server.map(|s| s.name.clone()))
        .unwrap_or_else(|| "No server".to_string());

    let status_label = if connected {
        format!("● Connected — {}", display_name)
    } else {
        format!("○ Disconnected ({})", display_name)
    };
    let status_item = MenuItem::with_id(app, "tray_status", status_label, false, None::<&str>)?;

    let toggle_label = if connected { "Disconnect" } else { "Connect" };
    let toggle_item = MenuItem::with_id(
        app,
        "tray_toggle_vpn",
        toggle_label,
        !servers.is_empty() || connected,
        None::<&str>,
    )?;

    let fastest_item = MenuItem::with_id(
        app,
        "tray_fastest",
        "Connect Fastest Server",
        !servers.is_empty(),
        None::<&str>,
    )?;

    let sep1 = PredefinedMenuItem::separator(app)?;

    // Connection mode submenu
    let mode_proxy = CheckMenuItem::with_id(
        app,
        "tray_mode_proxy",
        "System Proxy (No Admin)",
        true,
        settings.connection_mode == "proxy",
        None::<&str>,
    )?;
    let mode_tun = CheckMenuItem::with_id(
        app,
        "tray_mode_tun",
        "TUN Mode (Full VPN)",
        true,
        settings.connection_mode == "tun",
        None::<&str>,
    )?;
    let mode_sub = Submenu::with_id_and_items(
        app,
        "tray_mode_sub",
        "Connection Mode",
        true,
        &[&mode_proxy, &mode_tun],
    )?;

    // Routing submenu
    let rt_lan = CheckMenuItem::with_id(
        app,
        "tray_rt_bypass-lan",
        "Bypass LAN",
        true,
        settings.routing_mode == "bypass-lan",
        None::<&str>,
    )?;
    let rt_ru = CheckMenuItem::with_id(
        app,
        "tray_rt_bypass-ru",
        "Bypass RU (Direct RU)",
        true,
        settings.routing_mode == "bypass-ru",
        None::<&str>,
    )?;
    let rt_cn = CheckMenuItem::with_id(
        app,
        "tray_rt_bypass-cn",
        "Bypass CN",
        true,
        settings.routing_mode == "bypass-cn",
        None::<&str>,
    )?;
    let rt_global = CheckMenuItem::with_id(
        app,
        "tray_rt_global",
        "Global Proxy",
        true,
        settings.routing_mode == "global",
        None::<&str>,
    )?;
    let routing_sub = Submenu::with_id_and_items(
        app,
        "tray_routing_sub",
        "Routing",
        true,
        &[&rt_lan, &rt_ru, &rt_cn, &rt_global],
    )?;

    // Servers quick-pick submenu (up to 15 servers)
    let mut server_items: Vec<CheckMenuItem<tauri::Wry>> = Vec::new();
    let current_id = active_id.or_else(|| active_server.map(|s| s.id.clone()));
    for s in servers.iter().take(15) {
        let ping_suffix = s
            .last_ping_ms
            .map(|ms| format!(" ({}ms)", ms))
            .unwrap_or_default();
        let label = format!("{}{}", s.name, ping_suffix);
        let checked = current_id.as_deref() == Some(s.id.as_str());
        server_items.push(CheckMenuItem::with_id(
            app,
            format!("tray_srv_{}", s.id),
            label,
            true,
            checked,
            None::<&str>,
        )?);
    }
    let server_refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = server_items
        .iter()
        .map(|i| i as &dyn tauri::menu::IsMenuItem<tauri::Wry>)
        .collect();
    let servers_sub = Submenu::with_id_and_items(
        app,
        "tray_servers_sub",
        format!("Servers ({})", servers.len()),
        !servers.is_empty(),
        &server_refs,
    )?;

    let sep2 = PredefinedMenuItem::separator(app)?;
    let show_item = MenuItem::with_id(app, "tray_show", "Show Vision", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "Quit Vision", true, None::<&str>)?;

    Menu::with_items(
        app,
        &[
            &status_item,
            &toggle_item,
            &fastest_item,
            &sep1,
            &mode_sub,
            &routing_sub,
            &servers_sub,
            &sep2,
            &show_item,
            &quit_item,
        ],
    )
}

/// Rebuild the tray menu & tooltip whenever VPN state, servers, or settings change.
pub fn refresh_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };
    if let Ok(menu) = build_tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
    let tooltip = app
        .try_state::<Mutex<VpnState>>()
        .and_then(|s| {
            s.lock().ok().map(|v| {
                if v.active {
                    format!(
                        "Vision VPN — Connected ({})",
                        v.server_name.as_deref().unwrap_or("Active")
                    )
                } else {
                    "Vision VPN — Disconnected".to_string()
                }
            })
        })
        .unwrap_or_else(|| "Vision VPN".to_string());
    let _ = tray.set_tooltip(Some(&tooltip));
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = build_tray_menu(app)?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Vision VPN — Disconnected")
        .show_menu_on_left_click(cfg!(target_os = "macos"));

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder
        .on_tray_icon_event(|tray, event| {
            #[cfg(not(target_os = "macos"))]
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
            #[cfg(target_os = "macos")]
            let _ = (tray, event);
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref().to_string();
            let handle = app.clone();
            match id.as_str() {
                "tray_show" => show_main_window(&handle),
                "tray_quit" => {
                    vpn::shutdown(&handle);
                    handle.exit(0);
                }
                "tray_toggle_vpn" => {
                    let is_connected = handle
                        .try_state::<Mutex<VpnState>>()
                        .and_then(|s| s.lock().ok().map(|v| v.active))
                        .unwrap_or(false);
                    if is_connected {
                        tauri::async_runtime::spawn(async move {
                            let _ = vpn::disconnect_internal(&handle);
                        });
                    } else if let Some(srv) = storage::find_active_server(&handle) {
                        tauri::async_runtime::spawn(async move {
                            let _ = vpn::connect_internal(handle, srv.id).await;
                        });
                    }
                }
                "tray_fastest" => {
                    tauri::async_runtime::spawn(async move {
                        let _ = vpn::connect_fastest_internal(handle).await;
                    });
                }
                "tray_mode_proxy" | "tray_mode_tun" => {
                    let mode = if id == "tray_mode_tun" { "tun" } else { "proxy" };
                    let mut settings = storage::load_app_settings(&handle);
                    settings.connection_mode = mode.to_string();
                    if let Some(db) = handle.try_state::<storage::DbState>() {
                        if let Ok(saved) = storage::save_app_settings(handle.clone(), db, settings) {
                            let _ = handle.emit("settings-changed", &saved);
                        }
                    }
                    // If currently connected, reconnect with the new mode.
                    let active_id = handle
                        .try_state::<Mutex<VpnState>>()
                        .and_then(|s| s.lock().ok().and_then(|v| if v.active { v.server_id.clone() } else { None }));
                    if let Some(sid) = active_id {
                        tauri::async_runtime::spawn(async move {
                            let _ = vpn::connect_internal(handle, sid).await;
                        });
                    }
                }
                _ if id.starts_with("tray_rt_") => {
                    let routing = id.trim_start_matches("tray_rt_").to_string();
                    let mut settings = storage::load_app_settings(&handle);
                    settings.routing_mode = routing;
                    if let Some(db) = handle.try_state::<storage::DbState>() {
                        if let Ok(saved) = storage::save_app_settings(handle.clone(), db, settings) {
                            let _ = handle.emit("settings-changed", &saved);
                        }
                    }
                    let active_id = handle
                        .try_state::<Mutex<VpnState>>()
                        .and_then(|s| s.lock().ok().and_then(|v| if v.active { v.server_id.clone() } else { None }));
                    if let Some(sid) = active_id {
                        tauri::async_runtime::spawn(async move {
                            let _ = vpn::connect_internal(handle, sid).await;
                        });
                    }
                }
                _ if id.starts_with("tray_srv_") => {
                    let srv_id = id.trim_start_matches("tray_srv_").to_string();
                    let _ = storage::activate_server_internal(&handle, &srv_id);
                    let _ = handle.emit("active-server-changed", &srv_id);
                    let is_connected = handle
                        .try_state::<Mutex<VpnState>>()
                        .and_then(|s| s.lock().ok().map(|v| v.active))
                        .unwrap_or(false);
                    if is_connected {
                        tauri::async_runtime::spawn(async move {
                            let _ = vpn::connect_internal(handle, srv_id).await;
                        });
                    }
                }
                _ => {}
            }
        })
        .build(app)?;

    Ok(())
}
