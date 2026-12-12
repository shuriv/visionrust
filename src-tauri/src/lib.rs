// lib.rs — Vision VPN Tauri library entry point (desktop + mobile).

pub mod config;
pub mod cores;
pub mod storage;
pub mod vpn;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub mod tray;

#[cfg(target_os = "android")]
pub mod android_vpn;

use std::sync::Mutex;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_log::{Builder as LogBuilder, Target, TargetKind};
use vpn::{LogBuffer, VpnState};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn get_autostart_enabled(app: tauri::AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
fn get_autostart_enabled(_app: tauri::AppHandle) -> Result<bool, String> {
    Ok(false)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn set_autostart_enabled(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    let mgr = app.autolaunch();
    if enabled {
        mgr.enable().map_err(|e| e.to_string())?;
    } else {
        mgr.disable().map_err(|e| e.to_string())?;
    }
    mgr.is_enabled().map_err(|e| e.to_string())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
fn set_autostart_enabled(_app: tauri::AppHandle, _enabled: bool) -> Result<bool, String> {
    Ok(false)
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    vpn::shutdown(&app);
    app.exit(0);
}

#[tauri::command]
fn take_pending_deep_link(_app: tauri::AppHandle) -> Option<String> {
    #[cfg(target_os = "android")]
    {
        return android_vpn::take_pending_deep_link(&_app);
    }
    #[cfg(not(target_os = "android"))]
    {
        None
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Desktop-only plugins: single-instance deep-link handler, autostart, and global hotkeys.
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
                tray::show_main_window(app);
                for arg in argv.into_iter().skip(1) {
                    if storage::is_supported_deep_link(&arg) {
                        let _ = app.emit("import-uri-requested", &arg);
                    }
                }
            }))
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec!["--minimized"]),
            ))
            .plugin(tauri_plugin_global_shortcut::Builder::new().build());
    }

    builder = builder.plugin(
        LogBuilder::default()
            .level(log::LevelFilter::Info)
            .targets([
                Target::new(TargetKind::Stdout),
                Target::new(TargetKind::LogDir {
                    file_name: Some("vision".into()),
                }),
            ])
            .build(),
    );

    #[cfg(target_os = "android")]
    {
        builder = builder.plugin(android_vpn::init());
    }

    builder
        .setup(|app| {
            let db = storage::init_db(app.handle())?;
            app.manage(db);
            app.manage(Mutex::new(VpnState::default()));
            app.manage(LogBuffer::default());
            log::info!("Vision VPN v3.0.0 backend started.");

            let settings = storage::load_app_settings(app.handle());

            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                if let Err(e) = tray::setup_tray(app.handle()) {
                    log::warn!("System tray setup failed: {}", e);
                }

                vpn::apply_global_hotkeys(app.handle(), &settings);

                // Start minimized to tray if configured OR launched with `--minimized`.
                let launched_minimized = std::env::args().any(|a| a == "--minimized");
                if settings.start_minimized || launched_minimized {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.hide();
                    }
                }
            }

            // Spawn background monitors (sleep guard, Wi-Fi automation, periodic sub refresh).
            vpn::spawn_background_services(app.handle().clone());

            // Deferred startup tasks: cold-launch deep-link URI, subscription refresh, startup ping, auto-connect.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(800)).await;

                #[cfg(not(any(target_os = "android", target_os = "ios")))]
                {
                    for arg in std::env::args().skip(1) {
                        if storage::is_supported_deep_link(&arg) {
                            let _ = handle.emit("import-uri-requested", &arg);
                        }
                    }
                }

                if settings.auto_update_subs {
                    let _ = storage::refresh_all_subscriptions(handle.clone()).await;
                }

                if settings.ping_on_startup {
                    let _ = storage::ping_all_servers(handle.clone()).await;
                }

                let should_connect = if settings.auto_connect {
                    true
                } else if let Some(srv) = storage::find_active_server(&handle) {
                    storage::effective_config(&handle, &srv.id)
                        .map(|c| c.auto_connect)
                        .unwrap_or(false)
                } else {
                    false
                };

                if should_connect {
                    if settings.auto_switch {
                        log::info!("Auto-connecting to fastest server...");
                        let _ = vpn::connect_fastest_internal(handle.clone()).await;
                    } else if let Some(server) = storage::find_active_server(&handle) {
                        log::info!("Auto-connecting to {}...", server.name);
                        let _ = vpn::connect_internal(handle.clone(), server.id).await;
                    }
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let settings = storage::load_app_settings(window.app_handle());
                if settings.minimize_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                    return;
                }
                vpn::shutdown(window.app_handle());
            }
            #[cfg(any(target_os = "android", target_os = "ios"))]
            let _ = (window, event);
        })
        .invoke_handler(tauri::generate_handler![
            // VPN & Runtime
            vpn::vpn_connect,
            vpn::vpn_connect_fastest,
            vpn::vpn_disconnect,
            vpn::vpn_status,
            vpn::get_logs,
            vpn::clear_logs,
            vpn::get_system_info,
            vpn::get_clash_connections,
            vpn::close_clash_connection,
            vpn::get_runtime_metrics,
            vpn::reset_network,
            vpn::get_current_wifi_ssid,
            vpn::register_url_schemes,
            // Multi-core engine manager
            cores::get_installed_cores,
            cores::check_core_updates,
            cores::download_core_binary,
            // Settings & system
            storage::get_app_settings,
            storage::save_app_settings,
            storage::clear_dns_cache,
            storage::refresh_geo_rulesets,
            storage::export_full_backup,
            storage::import_full_backup,
            storage::webdav_sync_push,
            storage::webdav_sync_pull,
            get_autostart_enabled,
            set_autostart_enabled,
            quit_app,
            take_pending_deep_link,
            // Servers
            storage::list_servers,
            storage::create_server,
            storage::update_server,
            storage::delete_server,
            storage::activate_server,
            storage::get_active_server,
            storage::import_vless_key,
            storage::import_bulk_uris,
            storage::import_deep_link,
            storage::export_server_uri,
            storage::preview_singbox_config,
            storage::ping_server,
            storage::ping_all_servers,
            storage::check_ip_info,
            // Subscriptions
            storage::import_subscription,
            storage::list_subscriptions,
            storage::refresh_all_subscriptions,
            storage::delete_subscription,
            // Per-server configs
            storage::list_server_configs,
            storage::save_server_config,
            storage::delete_server_config,
            // Sessions
            storage::list_sessions,
            storage::get_session_stats,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::ExitRequested { .. } = event {
                vpn::shutdown(app_handle);
            }
        });
}
