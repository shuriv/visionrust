// lib.rs — Vision VPN Tauri library entry point.
//
// All app logic lives here so both the desktop binary (main.rs) and any
// future mobile target can call `run()`.

pub mod config;
pub mod storage;
pub mod vpn;

use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_log::{Builder as LogBuilder, Target, TargetKind};
use vpn::{LogBuffer, VpnState};

pub fn run() {
    tauri::Builder::default()
        // File + stdout logging (release builds on Windows have no console,
        // so a log file in the app log dir is essential for diagnostics).
        .plugin(
            LogBuilder::default()
                .level(log::LevelFilter::Info)
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir {
                        file_name: Some("vision".into()),
                    }),
                ])
                .build(),
        )
        .setup(|app| {
            let db = storage::init_db(app.handle())?;
            app.manage(db);
            app.manage(Mutex::new(VpnState::default()));
            app.manage(LogBuffer::default());
            log::info!("Vision VPN backend started.");

            // Auto-connect: if the active server has an effective config
            // with auto_connect enabled, connect shortly after startup
            // (deferred so the webview/state are fully ready).
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(600));
                if let Some(server) = storage::find_active_server(&handle) {
                    if let Some(cfg) = storage::effective_config(&handle, &server.id) {
                        if cfg.auto_connect {
                            log::info!("Auto-connecting to {}...", server.name);
                            let _ = crate::vpn::vpn_connect(
                                handle.clone(),
                                handle.state(),
                                handle.state(),
                                server.id.clone(),
                            );
                        }
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // VPN
            vpn::vpn_connect,
            vpn::vpn_disconnect,
            vpn::vpn_status,
            vpn::get_logs,
            vpn::clear_logs,
            // Servers
            storage::list_servers,
            storage::get_server_by_id,
            storage::create_server,
            storage::update_server,
            storage::delete_server,
            storage::activate_server,
            storage::get_active_server,
            storage::import_vless_key,
            storage::import_subscription,
            storage::ping_server,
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
            // Kill sing-box on app exit so closing the window never orphans
            // a TUN interface owned by an invisible process.
            if let tauri::RunEvent::ExitRequested { .. } = event {
                vpn::shutdown(app_handle);
            }
        });
}
