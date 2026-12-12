// storage.rs — SQLite-backed persistence for servers, subscriptions,
// per-server configs, global app settings, and sessions, plus parallel
// latency probing and subscription fetching.

use futures_util::stream::{self, StreamExt};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::net::{lookup_host, TcpStream};

use crate::config::{
    b64_decode_flexible, clamp_port, export_proxy_uri, generate_singbox_config_with_options,
    is_supported_proxy_uri, natural_server_id, parse_proxy_uri, AppSettings, GenerateOptions,
    Protocol, VlessServer,
};

/// Single shared SQLite connection guarded by a Mutex.
pub struct DbState(pub Mutex<Connection>);

/// Hard cap on subscription payloads (10 MiB).
const MAX_SUBSCRIPTION_BYTES: usize = 10 * 1024 * 1024;

/// Explicit column list for servers (never `SELECT *`).
const SERVER_COLUMNS: &str = "id, name, address, port, uuid, encryption, network, flow, sni, \
    security, ws_path, ws_host, grpc_service_name, reality_public_key, reality_short_id, \
    mtu, dns_servers, routing, is_active, created_at, updated_at, protocol, alter_id, \
    obfs, obfs_password, up_mbps, down_mbps, tls_insecure, alpn, utls_fingerprint, \
    pin_sha256, server_ports, plugin, plugin_opts, subscription_url, \
    tuic_congestion_control, tuic_udp_relay_mode, wg_private_key, wg_public_key, \
    wg_preshared_key, wg_local_address, wg_reserved, last_ping_ms";

pub fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Cannot get config dir: {}", e))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create config dir: {}", e))?;
    Ok(dir.join("vision.db"))
}

fn ensure_columns(
    conn: &Connection,
    table: &str,
    columns: &[(&str, &str)],
) -> Result<(), String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({})", table))
        .map_err(|e| e.to_string())?;
    let existing: HashSet<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    drop(stmt);
    for (name, decl) in columns {
        if !existing.contains(*name) {
            conn.execute(
                &format!("ALTER TABLE {} ADD COLUMN {} {}", table, name, decl),
                [],
            )
            .map_err(|e| format!("Cannot add column {}.{}: {}", table, name, e))?;
        }
    }
    Ok(())
}

/// Initialize schema on an open SQLite connection (used both at runtime and in unit tests).
pub fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA synchronous=NORMAL;
         PRAGMA busy_timeout=5000;
         PRAGMA foreign_keys=ON;",
    )
    .map_err(|e| format!("Cannot set DB pragmas: {}", e))?;

    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS servers (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            address TEXT NOT NULL,
            port INTEGER NOT NULL,
            uuid TEXT NOT NULL,
            encryption TEXT DEFAULT 'none',
            network TEXT DEFAULT 'tcp',
            flow TEXT DEFAULT '',
            sni TEXT DEFAULT '',
            security TEXT DEFAULT 'none',
            ws_path TEXT DEFAULT '',
            ws_host TEXT DEFAULT '',
            grpc_service_name TEXT DEFAULT '',
            reality_public_key TEXT DEFAULT '',
            reality_short_id TEXT DEFAULT '',
            mtu INTEGER DEFAULT 1420,
            dns_servers TEXT DEFAULT 'https://1.1.1.1/dns-query,1.1.1.1',
            routing TEXT DEFAULT 'bypass-lan',
            is_active INTEGER DEFAULT 0,
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now')),
            protocol TEXT DEFAULT 'vless',
            alter_id INTEGER DEFAULT 0,
            obfs TEXT DEFAULT '',
            obfs_password TEXT DEFAULT '',
            up_mbps INTEGER DEFAULT 0,
            down_mbps INTEGER DEFAULT 0,
            tls_insecure INTEGER DEFAULT 0,
            alpn TEXT DEFAULT '',
            utls_fingerprint TEXT DEFAULT 'chrome',
            pin_sha256 TEXT DEFAULT '',
            server_ports TEXT DEFAULT '',
            plugin TEXT DEFAULT '',
            plugin_opts TEXT DEFAULT '',
            subscription_url TEXT DEFAULT '',
            tuic_congestion_control TEXT DEFAULT 'bbr',
            tuic_udp_relay_mode TEXT DEFAULT 'native',
            wg_private_key TEXT DEFAULT '',
            wg_public_key TEXT DEFAULT '',
            wg_preshared_key TEXT DEFAULT '',
            wg_local_address TEXT DEFAULT '',
            wg_reserved TEXT DEFAULT '',
            last_ping_ms INTEGER DEFAULT NULL
        );

        CREATE TABLE IF NOT EXISTS configs (
            id TEXT PRIMARY KEY,
            server_id TEXT NOT NULL,
            name TEXT NOT NULL,
            mtu INTEGER DEFAULT 1420,
            dns_servers TEXT DEFAULT 'https://1.1.1.1/dns-query,1.1.1.1',
            routing TEXT DEFAULT 'bypass-lan',
            auto_connect INTEGER DEFAULT 0,
            kill_switch INTEGER DEFAULT 1,
            split_tunnel INTEGER DEFAULT 0,
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            server_id TEXT NOT NULL,
            connected_at TEXT DEFAULT (datetime('now')),
            disconnected TEXT DEFAULT '',
            upload_bytes INTEGER DEFAULT 0,
            download_bytes INTEGER DEFAULT 0,
            duration_sec INTEGER DEFAULT 0,
            FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS subscriptions (
            url TEXT PRIMARY KEY,
            name TEXT NOT NULL DEFAULT '',
            upload_bytes INTEGER DEFAULT 0,
            download_bytes INTEGER DEFAULT 0,
            total_bytes INTEGER DEFAULT 0,
            expire_at INTEGER DEFAULT 0,
            update_interval_hours INTEGER DEFAULT 24,
            web_page_url TEXT DEFAULT '',
            announce TEXT DEFAULT '',
            last_updated TEXT DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS app_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS app_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        ",
    )
    .map_err(|e| format!("Cannot init schema: {}", e))?;

    // Additive migrations for databases created by Vision v1.x.
    ensure_columns(
        conn,
        "servers",
        &[
            ("protocol", "TEXT DEFAULT 'vless'"),
            ("alter_id", "INTEGER DEFAULT 0"),
            ("obfs", "TEXT DEFAULT ''"),
            ("obfs_password", "TEXT DEFAULT ''"),
            ("up_mbps", "INTEGER DEFAULT 0"),
            ("down_mbps", "INTEGER DEFAULT 0"),
            ("tls_insecure", "INTEGER DEFAULT 0"),
            ("alpn", "TEXT DEFAULT ''"),
            ("utls_fingerprint", "TEXT DEFAULT 'chrome'"),
            ("pin_sha256", "TEXT DEFAULT ''"),
            ("server_ports", "TEXT DEFAULT ''"),
            ("plugin", "TEXT DEFAULT ''"),
            ("plugin_opts", "TEXT DEFAULT ''"),
            ("subscription_url", "TEXT DEFAULT ''"),
            ("tuic_congestion_control", "TEXT DEFAULT 'bbr'"),
            ("tuic_udp_relay_mode", "TEXT DEFAULT 'native'"),
            ("wg_private_key", "TEXT DEFAULT ''"),
            ("wg_public_key", "TEXT DEFAULT ''"),
            ("wg_preshared_key", "TEXT DEFAULT ''"),
            ("wg_local_address", "TEXT DEFAULT ''"),
            ("wg_reserved", "TEXT DEFAULT ''"),
            ("last_ping_ms", "INTEGER DEFAULT NULL"),
        ],
    )?;
    ensure_columns(
        conn,
        "configs",
        &[
            ("created_at", "TEXT DEFAULT ''"),
            ("updated_at", "TEXT DEFAULT ''"),
        ],
    )?;
    ensure_columns(conn, "subscriptions", &[("announce", "TEXT DEFAULT ''")])?;
    conn.pragma_update(None, "user_version", 3)
        .map_err(|e| format!("Cannot set schema version: {}", e))?;

    Ok(())
}

pub fn init_db(app: &AppHandle) -> Result<DbState, String> {
    let path = db_path(app)?;
    let conn = Connection::open(&path).map_err(|e| format!("Cannot open DB: {}", e))?;
    init_schema(&conn)?;
    Ok(DbState(Mutex::new(conn)))
}

fn opt_string(row: &rusqlite::Row, col: &str) -> String {
    row.get::<_, Option<String>>(col)
        .ok()
        .flatten()
        .unwrap_or_default()
}

fn row_to_server(row: &rusqlite::Row) -> rusqlite::Result<VlessServer> {
    Ok(VlessServer {
        id: row.get("id")?,
        name: row.get("name")?,
        address: row.get("address")?,
        port: row.get("port")?,
        uuid: row.get("uuid")?,
        encryption: opt_string(row, "encryption"),
        network: opt_string(row, "network"),
        flow: opt_string(row, "flow"),
        sni: opt_string(row, "sni"),
        security: opt_string(row, "security"),
        ws_path: opt_string(row, "ws_path"),
        ws_host: opt_string(row, "ws_host"),
        grpc_service_name: opt_string(row, "grpc_service_name"),
        reality_public_key: opt_string(row, "reality_public_key"),
        reality_short_id: opt_string(row, "reality_short_id"),
        mtu: row.get::<_, Option<i64>>("mtu").ok().flatten().unwrap_or(1420) as u16,
        dns_servers: opt_string(row, "dns_servers"),
        routing: opt_string(row, "routing"),
        protocol: row
            .get::<_, Option<String>>("protocol")
            .ok()
            .flatten()
            .unwrap_or_else(|| "vless".to_string()),
        alter_id: row.get::<_, Option<i64>>("alter_id").ok().flatten().unwrap_or(0) as u16,
        obfs: opt_string(row, "obfs"),
        obfs_password: opt_string(row, "obfs_password"),
        up_mbps: row.get::<_, Option<i64>>("up_mbps").ok().flatten().unwrap_or(0) as u32,
        down_mbps: row.get::<_, Option<i64>>("down_mbps").ok().flatten().unwrap_or(0) as u32,
        tls_insecure: row.get::<_, Option<i64>>("tls_insecure").ok().flatten().unwrap_or(0) != 0,
        alpn: opt_string(row, "alpn"),
        utls_fingerprint: opt_string(row, "utls_fingerprint"),
        pin_sha256: opt_string(row, "pin_sha256"),
        server_ports: opt_string(row, "server_ports"),
        plugin: opt_string(row, "plugin"),
        plugin_opts: opt_string(row, "plugin_opts"),
        subscription_url: opt_string(row, "subscription_url"),
        tuic_congestion_control: opt_string(row, "tuic_congestion_control"),
        tuic_udp_relay_mode: opt_string(row, "tuic_udp_relay_mode"),
        wg_private_key: opt_string(row, "wg_private_key"),
        wg_public_key: opt_string(row, "wg_public_key"),
        wg_preshared_key: opt_string(row, "wg_preshared_key"),
        wg_local_address: opt_string(row, "wg_local_address"),
        wg_reserved: opt_string(row, "wg_reserved"),
        last_ping_ms: row.get::<_, Option<i64>>("last_ping_ms").ok().flatten(),
        is_active: row.get::<_, Option<i64>>("is_active").ok().flatten().unwrap_or(0) != 0,
        created_at: opt_string(row, "created_at"),
        updated_at: opt_string(row, "updated_at"),
        configs_count: row.get::<_, Option<i64>>("configs_count").ok().flatten().unwrap_or(0),
        sessions_count: row.get::<_, Option<i64>>("sessions_count").ok().flatten().unwrap_or(0),
    })
}

/// Upsert a server without ever deleting the existing row — preserves
/// `is_active`, `created_at`, foreign-keyed `configs`, and `sessions`.
pub fn upsert_server(conn: &Connection, s: &VlessServer) -> Result<(), String> {
    // 40 columns total (39 bound params + literal `0` for `is_active`).
    const SQL: &str = "INSERT INTO servers (
        id, name, address, port, uuid, encryption, network, flow, sni,
        security, ws_path, ws_host, grpc_service_name, reality_public_key, reality_short_id,
        mtu, dns_servers, routing, is_active, protocol, alter_id, obfs, obfs_password,
        up_mbps, down_mbps, tls_insecure, alpn, utls_fingerprint, pin_sha256, server_ports,
        plugin, plugin_opts, subscription_url, tuic_congestion_control, tuic_udp_relay_mode,
        wg_private_key, wg_public_key, wg_preshared_key, wg_local_address, wg_reserved
    ) VALUES (
        ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9,
        ?10, ?11, ?12, ?13, ?14, ?15,
        ?16, ?17, ?18, 0, ?19, ?20, ?21, ?22,
        ?23, ?24, ?25, ?26, ?27, ?28, ?29,
        ?30, ?31, ?32, ?33, ?34,
        ?35, ?36, ?37, ?38, ?39
    ) ON CONFLICT(id) DO UPDATE SET
        name=excluded.name,
        address=excluded.address,
        port=excluded.port,
        uuid=excluded.uuid,
        encryption=excluded.encryption,
        network=excluded.network,
        flow=excluded.flow,
        sni=excluded.sni,
        security=excluded.security,
        ws_path=excluded.ws_path,
        ws_host=excluded.ws_host,
        grpc_service_name=excluded.grpc_service_name,
        reality_public_key=excluded.reality_public_key,
        reality_short_id=excluded.reality_short_id,
        mtu=excluded.mtu,
        dns_servers=excluded.dns_servers,
        routing=excluded.routing,
        protocol=excluded.protocol,
        alter_id=excluded.alter_id,
        obfs=excluded.obfs,
        obfs_password=excluded.obfs_password,
        up_mbps=excluded.up_mbps,
        down_mbps=excluded.down_mbps,
        tls_insecure=excluded.tls_insecure,
        alpn=excluded.alpn,
        utls_fingerprint=excluded.utls_fingerprint,
        pin_sha256=excluded.pin_sha256,
        server_ports=excluded.server_ports,
        plugin=excluded.plugin,
        plugin_opts=excluded.plugin_opts,
        subscription_url=excluded.subscription_url,
        tuic_congestion_control=excluded.tuic_congestion_control,
        tuic_udp_relay_mode=excluded.tuic_udp_relay_mode,
        wg_private_key=excluded.wg_private_key,
        wg_public_key=excluded.wg_public_key,
        wg_preshared_key=excluded.wg_preshared_key,
        wg_local_address=excluded.wg_local_address,
        wg_reserved=excluded.wg_reserved,
        updated_at=datetime('now')";

    let proto = if s.protocol.is_empty() {
        "vless"
    } else {
        s.protocol.as_str()
    };

    conn.execute(
        SQL,
        params![
            s.id,
            s.name,
            s.address,
            s.port as i64,
            s.uuid,
            s.encryption,
            s.network,
            s.flow,
            s.sni,
            s.security,
            s.ws_path,
            s.ws_host,
            s.grpc_service_name,
            s.reality_public_key,
            s.reality_short_id,
            s.mtu as i64,
            s.dns_servers,
            s.routing,
            proto,
            s.alter_id as i64,
            s.obfs,
            s.obfs_password,
            s.up_mbps as i64,
            s.down_mbps as i64,
            s.tls_insecure as i64,
            s.alpn,
            s.utls_fingerprint,
            s.pin_sha256,
            s.server_ports,
            s.plugin,
            s.plugin_opts,
            s.subscription_url,
            s.tuic_congestion_control,
            s.tuic_udp_relay_mode,
            s.wg_private_key,
            s.wg_public_key,
            s.wg_preshared_key,
            s.wg_local_address,
            s.wg_reserved
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// If no server is currently active, mark `fallback_id` active.
fn ensure_any_active(conn: &Connection, fallback_id: &str) -> Result<(), String> {
    let has_active: Option<i64> = conn
        .query_row("SELECT 1 FROM servers WHERE is_active = 1 LIMIT 1", [], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if has_active.is_none() {
        conn.execute(
            "UPDATE servers SET is_active = 1 WHERE id = ?1",
            params![fallback_id],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ===========================================================================
// App Settings
// ===========================================================================

pub fn load_app_settings(app: &AppHandle) -> AppSettings {
    let Some(db) = app.try_state::<DbState>() else {
        return AppSettings::default();
    };
    let Ok(conn) = db.0.lock() else {
        return AppSettings::default();
    };
    let raw: Option<String> = conn
        .query_row("SELECT json FROM app_settings WHERE id = 1", [], |r| r.get(0))
        .optional()
        .ok()
        .flatten();
    let mut settings = raw
        .and_then(|s| serde_json::from_str::<AppSettings>(&s).ok())
        .unwrap_or_default();
    settings.normalize();
    settings
}

#[tauri::command]
pub fn get_app_settings(app: AppHandle) -> Result<AppSettings, String> {
    Ok(load_app_settings(&app))
}

#[tauri::command]
pub fn save_app_settings(
    app: AppHandle,
    db: tauri::State<'_, DbState>,
    mut settings: AppSettings,
) -> Result<AppSettings, String> {
    let _ = &app;
    settings.normalize();
    let serialized = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
    {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO app_settings (id, json) VALUES (1, ?1) \
             ON CONFLICT(id) DO UPDATE SET json = excluded.json",
            params![serialized],
        )
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        crate::tray::refresh_tray(&app);
        crate::vpn::apply_global_hotkeys(&app, &settings);
    }
    Ok(settings)
}

/// Get or generate a persistent stable device HWID stored locally in SQLite.
pub fn get_or_create_hwid(app: &AppHandle) -> String {
    let Some(db) = app.try_state::<DbState>() else {
        return uuid::Uuid::new_v4().simple().to_string();
    };
    let Ok(conn) = db.0.lock() else {
        return uuid::Uuid::new_v4().simple().to_string();
    };
    if let Ok(Some(existing)) = conn
        .query_row(
            "SELECT value FROM app_meta WHERE key = 'device_hwid'",
            [],
            |r| r.get::<_, String>(0),
        )
        .optional()
    {
        if !existing.trim().is_empty() {
            return existing;
        }
    }
    let generated = uuid::Uuid::new_v4().simple().to_string();
    let _ = conn.execute(
        "INSERT OR REPLACE INTO app_meta (key, value) VALUES ('device_hwid', ?1)",
        params![generated],
    );
    generated
}

// ===========================================================================
// Server CRUD
// ===========================================================================

pub fn list_servers_internal(app: &AppHandle) -> Result<Vec<VlessServer>, String> {
    let db = app
        .try_state::<DbState>()
        .ok_or("Database is not initialized")?;
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let sql = format!(
        "SELECT {}, \
         (SELECT COUNT(*) FROM configs c WHERE c.server_id = servers.id) AS configs_count, \
         (SELECT COUNT(*) FROM sessions s WHERE s.server_id = servers.id) AS sessions_count \
         FROM servers ORDER BY created_at DESC, rowid DESC",
        SERVER_COLUMNS
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let servers = stmt
        .query_map([], row_to_server)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(servers)
}

#[tauri::command]
pub fn list_servers(app: AppHandle) -> Result<Vec<VlessServer>, String> {
    list_servers_internal(&app)
}

pub fn get_server(app: &AppHandle, id: &str) -> Result<VlessServer, String> {
    let db = app
        .try_state::<DbState>()
        .ok_or("Database is not initialized")?;
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let sql = format!("SELECT {} FROM servers WHERE id = ?1", SERVER_COLUMNS);
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    stmt.query_row(params![id], row_to_server)
        .map_err(|e| format!("Server not found: {}", e))
}

#[tauri::command]
pub fn create_server(
    app: AppHandle,
    db: tauri::State<'_, DbState>,
    mut server: VlessServer,
) -> Result<VlessServer, String> {
    server.normalize();
    server.validate()?;
    if server.id.trim().is_empty() {
        server.id = uuid::Uuid::new_v4().to_string();
    }
    {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        upsert_server(&conn, &server)?;
        ensure_any_active(&conn, &server.id)?;
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    crate::tray::refresh_tray(&app);
    get_server(&app, &server.id)
}

#[tauri::command]
pub fn update_server(
    app: AppHandle,
    db: tauri::State<'_, DbState>,
    mut server: VlessServer,
) -> Result<VlessServer, String> {
    let _ = &app;
    server.normalize();
    server.validate()?;
    {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let n = conn
            .execute(
                "UPDATE servers SET name=?2, address=?3, port=?4, uuid=?5, encryption=?6, \
                 network=?7, flow=?8, sni=?9, security=?10, ws_path=?11, ws_host=?12, \
                 grpc_service_name=?13, reality_public_key=?14, reality_short_id=?15, mtu=?16, \
                 dns_servers=?17, routing=?18, protocol=?19, alter_id=?20, obfs=?21, \
                 obfs_password=?22, up_mbps=?23, down_mbps=?24, tls_insecure=?25, alpn=?26, \
                 utls_fingerprint=?27, pin_sha256=?28, server_ports=?29, plugin=?30, \
                 plugin_opts=?31, subscription_url=?32, tuic_congestion_control=?33, \
                 tuic_udp_relay_mode=?34, wg_private_key=?35, wg_public_key=?36, \
                 wg_preshared_key=?37, wg_local_address=?38, wg_reserved=?39, \
                 updated_at=datetime('now') WHERE id=?1",
                params![
                    server.id,
                    server.name,
                    server.address,
                    server.port as i64,
                    server.uuid,
                    server.encryption,
                    server.network,
                    server.flow,
                    server.sni,
                    server.security,
                    server.ws_path,
                    server.ws_host,
                    server.grpc_service_name,
                    server.reality_public_key,
                    server.reality_short_id,
                    server.mtu as i64,
                    server.dns_servers,
                    server.routing,
                    if server.protocol.is_empty() { "vless" } else { &server.protocol },
                    server.alter_id as i64,
                    server.obfs,
                    server.obfs_password,
                    server.up_mbps as i64,
                    server.down_mbps as i64,
                    server.tls_insecure as i64,
                    server.alpn,
                    server.utls_fingerprint,
                    server.pin_sha256,
                    server.server_ports,
                    server.plugin,
                    server.plugin_opts,
                    server.subscription_url,
                    server.tuic_congestion_control,
                    server.tuic_udp_relay_mode,
                    server.wg_private_key,
                    server.wg_public_key,
                    server.wg_preshared_key,
                    server.wg_local_address,
                    server.wg_reserved
                ],
            )
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("Server not found".to_string());
        }
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    crate::tray::refresh_tray(&app);
    Ok(server)
}

#[tauri::command]
pub fn delete_server(
    app: AppHandle,
    db: tauri::State<'_, DbState>,
    id: String,
) -> Result<(), String> {
    let _ = &app;
    {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let n = conn
            .execute("DELETE FROM servers WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("Server not found".to_string());
        }
        // If we just deleted the active server, auto-promote the next available one.
        let has_active: Option<i64> = conn
            .query_row("SELECT 1 FROM servers WHERE is_active = 1 LIMIT 1", [], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        if has_active.is_none() {
            if let Some(next_id) = conn
                .query_row(
                    "SELECT id FROM servers ORDER BY created_at DESC, rowid DESC LIMIT 1",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| e.to_string())?
            {
                let _ = conn.execute(
                    "UPDATE servers SET is_active = 1 WHERE id = ?1",
                    params![next_id],
                );
            }
        }
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    crate::tray::refresh_tray(&app);
    Ok(())
}

pub fn activate_server_internal(app: &AppHandle, id: &str) -> Result<(), String> {
    let db = app
        .try_state::<DbState>()
        .ok_or("Database is not initialized")?;
    {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let exists: Option<i64> = conn
            .query_row("SELECT 1 FROM servers WHERE id = ?1", params![id], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        if exists.is_none() {
            return Err("Server not found".to_string());
        }
        conn.execute("UPDATE servers SET is_active = 0", [])
            .map_err(|e| e.to_string())?;
        conn.execute("UPDATE servers SET is_active = 1 WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    crate::tray::refresh_tray(app);
    Ok(())
}

#[tauri::command]
pub fn activate_server(app: AppHandle, id: String) -> Result<(), String> {
    activate_server_internal(&app, &id)
}

#[tauri::command]
pub fn get_active_server(
    db: tauri::State<'_, DbState>,
) -> Result<Option<VlessServer>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let sql = format!(
        "SELECT {} FROM servers WHERE is_active = 1 LIMIT 1",
        SERVER_COLUMNS
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    stmt.query_row([], row_to_server)
        .optional()
        .map_err(|e| e.to_string())
}

pub fn find_active_server(app: &AppHandle) -> Option<VlessServer> {
    let db = app.try_state::<DbState>()?;
    let conn = db.0.lock().ok()?;
    let sql = format!(
        "SELECT {} FROM servers WHERE is_active = 1 LIMIT 1",
        SERVER_COLUMNS
    );
    let mut stmt = conn.prepare(&sql).ok()?;
    stmt.query_row([], row_to_server).optional().ok()?
}

#[tauri::command]
pub fn export_server_uri(app: AppHandle, id: String) -> Result<String, String> {
    let server = get_server(&app, &id)?;
    export_proxy_uri(&server)
}

#[tauri::command]
pub fn preview_singbox_config(app: AppHandle, id: String) -> Result<String, String> {
    let mut server = get_server(&app, &id)?;
    let settings = load_app_settings(&app);
    let mut kill_switch_override = None;
    if let Some(cfg) = effective_config(&app, &id) {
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
    let core = settings.core_engine.clone();
    let opts = GenerateOptions {
        settings,
        clash_api: None,
        cache_db_path: None,
        android_tun_bridge: cfg!(target_os = "android"),
        kill_switch_override,
        extra_servers: Vec::new(),
    };
    let val = match core.as_str() {
        "xray" => crate::cores::generate_xray_config(&server, &opts)?,
        "mihomo" => crate::cores::generate_mihomo_config(&server, &opts)?,
        _ => generate_singbox_config_with_options(&server, &opts)?,
    };
    serde_json::to_string_pretty(&val).map_err(|e| e.to_string())
}

// ===========================================================================
// Async Latency Probing (single + parallel batch)
// ===========================================================================

#[derive(serde::Serialize, Clone, Debug)]
pub struct ServerPingResult {
    pub id: String,
    pub latency_ms: Option<u64>,
    pub error: Option<String>,
}

/// Measure network RTT to a server respecting preferred IP family and timeout.
/// For TCP-based protocols (VLESS/VMess/SS/Trojan), requires a full TCP handshake.
/// For UDP/QUIC-based protocols (Hysteria2/TUIC/WireGuard), a TCP SYN-ACK OR immediate
/// RST (`ConnectionRefused`) proves reachability and measures true round-trip time.
pub async fn measure_server_latency(server: &VlessServer, timeout: Duration) -> Result<u64, String> {
    measure_server_latency_with_pref(server, timeout, "auto").await
}

pub async fn measure_server_latency_with_pref(
    server: &VlessServer,
    timeout: Duration,
    ip_preference: &str,
) -> Result<u64, String> {
    let target = format!("{}:{}", server.address.trim(), server.port);
    let addrs: Vec<SocketAddr> = tokio::time::timeout(timeout, lookup_host(&target))
        .await
        .map_err(|_| format!("DNS timeout for {}", server.address))?
        .map_err(|e| format!("Cannot resolve {}: {}", server.address, e))?
        .collect();

    let addr = match ip_preference {
        "ipv4_only" => addrs.into_iter().find(|a| a.is_ipv4()),
        "ipv6_only" => addrs.into_iter().find(|a| a.is_ipv6()),
        "prefer_ipv4" => addrs
            .iter()
            .copied()
            .find(|a| a.is_ipv4())
            .or_else(|| addrs.into_iter().next()),
        "prefer_ipv6" => addrs
            .iter()
            .copied()
            .find(|a| a.is_ipv6())
            .or_else(|| addrs.into_iter().next()),
        _ => addrs.into_iter().next(),
    }
    .ok_or_else(|| format!("Cannot resolve {} ({})", server.address, ip_preference))?;

    let is_udp_proto = matches!(
        server.protocol(),
        Protocol::Hysteria2 | Protocol::Tuic | Protocol::Wireguard
    );

    let started = Instant::now();
    match tokio::time::timeout(timeout, TcpStream::connect(addr)).await {
        Ok(Ok(_stream)) => Ok(started.elapsed().as_millis().max(1) as u64),
        Ok(Err(e)) if is_udp_proto && e.kind() == std::io::ErrorKind::ConnectionRefused => {
            // Host replied with TCP RST — accurate RTT for UDP-only endpoints.
            Ok(started.elapsed().as_millis().max(1) as u64)
        }
        Ok(Err(e)) => Err(format!("Connection failed: {}", e)),
        Err(_) => Err("Connection timed out".to_string()),
    }
}

/// Real HTTP 204 URL-test through the active local proxy (used when `ping_method == "http"` on the connected server).
async fn measure_http_url_test(test_url: &str, mixed_port: u16, timeout: Duration) -> Result<u64, String> {
    let proxy_url = format!("http://127.0.0.1:{}", mixed_port);
    let proxy = reqwest::Proxy::all(&proxy_url).map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .proxy(proxy)
        .timeout(timeout)
        .build()
        .map_err(|e| e.to_string())?;
    let started = Instant::now();
    let resp = client
        .get(test_url)
        .send()
        .await
        .map_err(|e| format!("URL test failed: {}", e))?;
    if resp.status().is_success() || resp.status().as_u16() == 204 {
        Ok(started.elapsed().as_millis().max(1) as u64)
    } else {
        Err(format!("URL test HTTP {}", resp.status()))
    }
}

pub fn update_server_pings_batch(app: &AppHandle, updates: &[(String, Option<i64>)]) {
    let Some(db) = app.try_state::<DbState>() else {
        return;
    };
    let Ok(mut conn) = db.0.lock() else {
        return;
    };
    if let Ok(tx) = conn.transaction() {
        for (id, ms) in updates {
            let _ = tx.execute(
                "UPDATE servers SET last_ping_ms = ?2 WHERE id = ?1",
                params![id, ms],
            );
        }
        let _ = tx.commit();
    };
}

#[tauri::command]
pub async fn ping_server(app: AppHandle, id: String) -> Result<u64, String> {
    let server = get_server(&app, &id)?;
    let settings = load_app_settings(&app);
    let timeout = Duration::from_millis(settings.ping_timeout_ms.clamp(500, 15000) as u64);

    // If HTTP URL-test is selected AND this server is currently connected, measure real end-to-end 204 latency!
    let connected_this = app
        .try_state::<Mutex<crate::vpn::VpnState>>()
        .and_then(|s| {
            s.lock()
                .ok()
                .map(|v| v.active && v.server_id.as_deref() == Some(id.as_str()))
        })
        .unwrap_or(false);

    let res = if settings.ping_method == "http" && connected_this {
        match measure_http_url_test(&settings.ping_test_url, settings.mixed_port, timeout).await {
            Ok(ms) => Ok(ms),
            Err(_) => {
                measure_server_latency_with_pref(&server, timeout, &settings.ip_preference).await
            }
        }
    } else {
        measure_server_latency_with_pref(&server, timeout, &settings.ip_preference).await
    };

    match res {
        Ok(ms) => {
            update_server_pings_batch(&app, &[(id, Some(ms as i64))]);
            Ok(ms)
        }
        Err(e) => {
            update_server_pings_batch(&app, &[(id, None)]);
            Err(e)
        }
    }
}

/// Ping all saved servers concurrently (up to 16 in flight) and persist results.
#[tauri::command]
pub async fn ping_all_servers(app: AppHandle) -> Result<Vec<ServerPingResult>, String> {
    let servers = list_servers_internal(&app)?;
    let settings = load_app_settings(&app);
    let timeout = Duration::from_millis(settings.ping_timeout_ms.clamp(500, 15000) as u64);
    let ip_pref = settings.ip_preference.clone();

    let results: Vec<ServerPingResult> = stream::iter(servers)
        .map(|s| {
            let pref = ip_pref.clone();
            async move {
                match measure_server_latency_with_pref(&s, timeout, &pref).await {
                    Ok(ms) => ServerPingResult {
                        id: s.id,
                        latency_ms: Some(ms),
                        error: None,
                    },
                    Err(e) => ServerPingResult {
                        id: s.id,
                        latency_ms: None,
                        error: Some(e),
                    },
                }
            }
        })
        .buffer_unordered(16)
        .collect()
        .await;

    let batch: Vec<(String, Option<i64>)> = results
        .iter()
        .map(|r| (r.id.clone(), r.latency_ms.map(|m| m as i64)))
        .collect();
    update_server_pings_batch(&app, &batch);

    Ok(results)
}

// ===========================================================================
// Live Exit IP & Geolocation Check
// ===========================================================================

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct IpInfo {
    pub ip: String,
    pub country: String,
    pub country_code: String,
    pub city: String,
    pub isp: String,
}

#[tauri::command]
pub async fn check_ip_info(app: AppHandle) -> Result<IpInfo, String> {
    let settings = load_app_settings(&app);
    let is_connected = app
        .try_state::<Mutex<crate::vpn::VpnState>>()
        .and_then(|s| s.lock().ok().map(|v| v.active))
        .unwrap_or(false);

    let mut builder = reqwest::Client::builder()
        .user_agent("VisionVPN/2.0")
        .timeout(Duration::from_secs(8));

    // When connected in proxy mode, explicitly route through our local mixed inbound
    // so the check accurately reflects the VPN exit IP even if reqwest bypasses OS proxy.
    if is_connected && settings.connection_mode == "proxy" {
        let proxy_url = format!("http://127.0.0.1:{}", settings.mixed_port);
        if let Ok(p) = reqwest::Proxy::all(&proxy_url) {
            builder = builder.proxy(p);
        }
    }

    let client = builder.build().map_err(|e| e.to_string())?;

    // Primary: ipwho.is (HTTPS, free, no API key, rich geo info)
    if let Ok(resp) = client.get("https://ipwho.is/").send().await {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<serde_json::Value>().await {
                if val.get("success").and_then(|v| v.as_bool()).unwrap_or(true) {
                    if let Some(ip) = val.get("ip").and_then(|v| v.as_str()) {
                        return Ok(IpInfo {
                            ip: ip.to_string(),
                            country: val
                                .get("country")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                            country_code: val
                                .get("country_code")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                            city: val
                                .get("city")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                            isp: val
                                .get("connection")
                                .and_then(|c| c.get("isp"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string(),
                        });
                    }
                }
            }
        }
    }

    // Fallback: api.ipify.org
    let resp = client
        .get("https://api.ipify.org?format=json")
        .send()
        .await
        .map_err(|e| format!("IP check failed: {}", e))?;
    let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let ip = val
        .get("ip")
        .and_then(|v| v.as_str())
        .ok_or("Invalid IP response")?
        .to_string();
    Ok(IpInfo {
        ip,
        country: String::new(),
        country_code: String::new(),
        city: String::new(),
        isp: String::new(),
    })
}

// ===========================================================================
// Per-server configs
// ===========================================================================

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
pub struct ServerConfig {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub server_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub mtu: u16,
    #[serde(default)]
    pub dns_servers: String,
    #[serde(default)]
    pub routing: String,
    #[serde(default)]
    pub auto_connect: bool,
    #[serde(default)]
    pub kill_switch: bool,
    #[serde(default)]
    pub split_tunnel: bool,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

const CONFIG_COLUMNS: &str = "id, server_id, name, mtu, dns_servers, routing, \
    auto_connect, kill_switch, split_tunnel, created_at, updated_at";

fn row_to_config(row: &rusqlite::Row) -> rusqlite::Result<ServerConfig> {
    Ok(ServerConfig {
        id: row.get("id")?,
        server_id: row.get("server_id")?,
        name: row.get("name")?,
        mtu: row.get::<_, Option<i64>>("mtu").ok().flatten().unwrap_or(1420) as u16,
        dns_servers: opt_string(row, "dns_servers"),
        routing: opt_string(row, "routing"),
        auto_connect: row.get::<_, Option<i64>>("auto_connect").ok().flatten().unwrap_or(0) != 0,
        kill_switch: row.get::<_, Option<i64>>("kill_switch").ok().flatten().unwrap_or(0) != 0,
        split_tunnel: row.get::<_, Option<i64>>("split_tunnel").ok().flatten().unwrap_or(0) != 0,
        created_at: opt_string(row, "created_at"),
        updated_at: opt_string(row, "updated_at"),
    })
}

#[tauri::command]
pub fn list_server_configs(
    db: tauri::State<'_, DbState>,
    server_id: String,
) -> Result<Vec<ServerConfig>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let sql = format!(
        "SELECT {} FROM configs WHERE server_id = ?1 ORDER BY updated_at DESC, rowid DESC",
        CONFIG_COLUMNS
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let configs = stmt
        .query_map(params![server_id], row_to_config)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(configs)
}

#[tauri::command]
pub fn save_server_config(
    db: tauri::State<'_, DbState>,
    mut config: ServerConfig,
) -> Result<ServerConfig, String> {
    if config.id.trim().is_empty() {
        config.id = uuid::Uuid::new_v4().to_string();
    }
    if config.mtu == 0 {
        config.mtu = 1420;
    }
    if config.dns_servers.trim().is_empty() {
        config.dns_servers = crate::config::DEFAULT_DNS.to_string();
    }
    if config.routing.trim().is_empty() {
        config.routing = "bypass-lan".to_string();
    }
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO configs (id, server_id, name, mtu, dns_servers, routing, \
         auto_connect, kill_switch, split_tunnel, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, datetime('now'), datetime('now')) \
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, mtu = excluded.mtu, \
         dns_servers = excluded.dns_servers, routing = excluded.routing, \
         auto_connect = excluded.auto_connect, kill_switch = excluded.kill_switch, \
         split_tunnel = excluded.split_tunnel, updated_at = datetime('now')",
        params![
            config.id,
            config.server_id,
            config.name,
            config.mtu as i64,
            config.dns_servers,
            config.routing,
            config.auto_connect as i64,
            config.kill_switch as i64,
            config.split_tunnel as i64
        ],
    )
    .map_err(|e| e.to_string())?;

    let sql = format!("SELECT {} FROM configs WHERE id = ?1", CONFIG_COLUMNS);
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    stmt.query_row(params![config.id], row_to_config)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_server_config(db: tauri::State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let n = conn
        .execute("DELETE FROM configs WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("Config not found".to_string());
    }
    Ok(())
}

pub fn effective_config(app: &AppHandle, server_id: &str) -> Option<ServerConfig> {
    let db = app.try_state::<DbState>()?;
    let conn = db.0.lock().ok()?;
    let sql = format!(
        "SELECT {} FROM configs WHERE server_id = ?1 ORDER BY updated_at DESC, rowid DESC LIMIT 1",
        CONFIG_COLUMNS
    );
    let mut stmt = conn.prepare(&sql).ok()?;
    stmt.query_row(params![server_id], row_to_config)
        .optional()
        .ok()?
}

// ===========================================================================
// Sessions
// ===========================================================================

#[derive(serde::Serialize)]
pub struct Session {
    pub id: String,
    pub server_id: String,
    pub connected_at: String,
    pub disconnected: String,
    pub upload_bytes: i64,
    pub download_bytes: i64,
    pub duration_sec: i64,
    pub server_name: Option<String>,
}

pub fn create_session(app: &AppHandle, server_id: &str) -> Result<String, String> {
    let db = app
        .try_state::<DbState>()
        .ok_or("Database is not initialized")?;
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO sessions (id, server_id) VALUES (?1, ?2)",
        params![id, server_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn close_session(
    app: &AppHandle,
    session_id: &str,
    duration_sec: u64,
    upload_bytes: u64,
    download_bytes: u64,
) -> Result<(), String> {
    let db = app
        .try_state::<DbState>()
        .ok_or("Database is not initialized")?;
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE sessions SET disconnected = datetime('now'), duration_sec = ?2, upload_bytes = ?3, download_bytes = ?4 WHERE id = ?1",
        params![session_id, duration_sec as i64, upload_bytes as i64, download_bytes as i64],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn list_sessions(
    db: tauri::State<'_, DbState>,
    range: Option<String>,
) -> Result<Vec<Session>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;

    let where_clause = match range.as_deref() {
        Some("today") => "WHERE date(s.connected_at) = date('now')",
        Some("week") => "WHERE s.connected_at >= datetime('now', '-7 days')",
        Some("month") => "WHERE s.connected_at >= datetime('now', '-30 days')",
        _ => "",
    };

    let sql = format!(
        "SELECT s.id, s.server_id, s.connected_at, s.disconnected, s.upload_bytes, s.download_bytes, s.duration_sec, srv.name as server_name
         FROM sessions s
         LEFT JOIN servers srv ON s.server_id = srv.id
         {}
         ORDER BY s.connected_at DESC
         LIMIT 50",
        where_clause
    );

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let sessions = stmt
        .query_map([], |row| {
            Ok(Session {
                id: row.get("id")?,
                server_id: row.get("server_id")?,
                connected_at: row.get("connected_at")?,
                disconnected: row.get("disconnected")?,
                upload_bytes: row.get("upload_bytes")?,
                download_bytes: row.get("download_bytes")?,
                duration_sec: row.get("duration_sec")?,
                server_name: row.get("server_name")?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(sessions)
}

#[tauri::command]
pub fn get_session_stats(
    db: tauri::State<'_, DbState>,
    range: Option<String>,
) -> Result<SessionStats, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;

    let where_clause = match range.as_deref() {
        Some("today") => "WHERE date(connected_at) = date('now')",
        Some("week") => "WHERE connected_at >= datetime('now', '-7 days')",
        Some("month") => "WHERE connected_at >= datetime('now', '-30 days')",
        _ => "",
    };

    let sql = format!(
        "SELECT COALESCE(SUM(upload_bytes), 0) as total_upload,
                COALESCE(SUM(download_bytes), 0) as total_download,
                COALESCE(SUM(duration_sec), 0) as total_duration,
                COUNT(*) as count
         FROM sessions {}",
        where_clause
    );

    conn.query_row(&sql, [], |row| {
        Ok(SessionStats {
            total_upload: row.get("total_upload")?,
            total_download: row.get("total_download")?,
            total_duration: row.get("total_duration")?,
            count: row.get("count")?,
        })
    })
    .map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
pub struct SessionStats {
    pub total_upload: i64,
    pub total_download: i64,
    pub total_duration: i64,
    pub count: i64,
}

// ===========================================================================
// URI & Bulk Import
// ===========================================================================

#[tauri::command]
pub fn import_vless_key(uri: String) -> Result<VlessServer, String> {
    parse_proxy_uri(&uri)
}

/// Import one or many proxy URIs (newline-separated or base64-encoded block)
/// or an Xray JSON payload in one transaction.
#[tauri::command]
pub fn import_bulk_uris(
    app: AppHandle,
    db: tauri::State<'_, DbState>,
    text: String,
) -> Result<SubscriptionResult, String> {
    let settings = load_app_settings(&app);
    let mut warnings: Vec<String> = Vec::new();
    let content = decode_subscription_payload(&text);
    let (parsed, mut failed, mut errors) = parse_payload_servers(&content);

    let mut valid: Vec<VlessServer> = Vec::new();
    for mut server in parsed {
        server.normalize();
        match server.validate() {
            Ok(()) => valid.push(server),
            Err(e) => {
                failed += 1;
                errors.push(format!("{}:{} — {}", server.address, server.port, e));
            }
        }
    }

    let (valid, filtered_out) = filter_and_dedup_servers(
        valid,
        &settings.sub_filter_regex,
        settings.sub_deduplicate,
    );
    if filtered_out > 0 {
        warnings.push(format!(
            "Filtered/deduplicated {} node(s) based on filter rules.",
            filtered_out
        ));
    }

    if valid.is_empty() {
        return Ok(SubscriptionResult {
            imported: 0,
            failed,
            servers: vec![],
            errors,
            warnings,
            subscription: None,
        });
    }

    {
        let mut conn = db.0.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        for s in &valid {
            upsert_server(&tx, s)?;
        }
        ensure_any_active(&tx, &valid[0].id)?;
        tx.commit().map_err(|e| e.to_string())?;
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    crate::tray::refresh_tray(&app);

    let imported = valid.len();
    Ok(SubscriptionResult {
        imported,
        failed,
        servers: valid,
        errors,
        warnings,
        subscription: None,
    })
}

// ===========================================================================
// Subscriptions Manager (with Happ/Incy panel header metadata)
// ===========================================================================

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct SubscriptionInfo {
    pub url: String,
    pub name: String,
    pub upload_bytes: i64,
    pub download_bytes: i64,
    pub total_bytes: i64,
    pub expire_at: i64, // Unix timestamp (seconds), 0 = unlimited/unknown
    pub update_interval_hours: i64,
    pub web_page_url: String,
    pub announce: String,
    pub last_updated: String,
    pub server_count: i64,
}

#[derive(serde::Serialize)]
pub struct SubscriptionResult {
    pub imported: usize,
    pub failed: usize,
    pub servers: Vec<VlessServer>,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
    pub subscription: Option<SubscriptionInfo>,
}

/// Parse `subscription-userinfo: upload=123; download=456; total=789; expire=1735689600`.
pub fn parse_subscription_userinfo(header: &str) -> (i64, i64, i64, i64) {
    let mut map: HashMap<String, i64> = HashMap::new();
    for part in header.split(';') {
        if let Some((k, v)) = part.split_once('=') {
            let key = k.trim().to_lowercase();
            // Panels sometimes send scientific notation or float bytes; parse via f64 fallback.
            let num = v
                .trim()
                .parse::<i64>()
                .or_else(|_| v.trim().parse::<f64>().map(|f| f as i64))
                .unwrap_or(0);
            map.insert(key, num.max(0));
        }
    }
    (
        *map.get("upload").unwrap_or(&0),
        *map.get("download").unwrap_or(&0),
        *map.get("total").unwrap_or(&0),
        *map.get("expire").unwrap_or(&0),
    )
}

/// Decode `profile-title` header (supports `base64:...` used by Happ/Hiddify/v2rayNG).
pub fn parse_profile_title(raw: &str) -> String {
    let t = raw.trim();
    if let Some(b64) = t.strip_prefix("base64:") {
        if let Ok(bytes) = b64_decode_flexible(b64) {
            if let Ok(s) = String::from_utf8(bytes) {
                if !s.trim().is_empty() {
                    return s.trim().to_string();
                }
            }
        }
    }
    t.to_string()
}

#[tauri::command]
pub fn list_subscriptions(db: tauri::State<'_, DbState>) -> Result<Vec<SubscriptionInfo>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT sub.url, sub.name, sub.upload_bytes, sub.download_bytes, sub.total_bytes, \
             sub.expire_at, sub.update_interval_hours, sub.web_page_url, sub.announce, sub.last_updated, \
             (SELECT COUNT(*) FROM servers s WHERE s.subscription_url = sub.url) AS server_count \
             FROM subscriptions sub ORDER BY sub.last_updated DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(SubscriptionInfo {
                url: row.get("url")?,
                name: opt_string(row, "name"),
                upload_bytes: row.get::<_, Option<i64>>("upload_bytes").ok().flatten().unwrap_or(0),
                download_bytes: row.get::<_, Option<i64>>("download_bytes").ok().flatten().unwrap_or(0),
                total_bytes: row.get::<_, Option<i64>>("total_bytes").ok().flatten().unwrap_or(0),
                expire_at: row.get::<_, Option<i64>>("expire_at").ok().flatten().unwrap_or(0),
                update_interval_hours: row
                    .get::<_, Option<i64>>("update_interval_hours")
                    .ok()
                    .flatten()
                    .unwrap_or(24),
                web_page_url: opt_string(row, "web_page_url"),
                announce: opt_string(row, "announce"),
                last_updated: opt_string(row, "last_updated"),
                server_count: row.get::<_, Option<i64>>("server_count").ok().flatten().unwrap_or(0),
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn delete_subscription(
    app: AppHandle,
    db: tauri::State<'_, DbState>,
    url: String,
    delete_servers: bool,
) -> Result<(), String> {
    let _ = &app;
    {
        let mut conn = db.0.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM subscriptions WHERE url = ?1", params![url])
            .map_err(|e| e.to_string())?;
        if delete_servers {
            tx.execute("DELETE FROM servers WHERE subscription_url = ?1", params![url])
                .map_err(|e| e.to_string())?;
        } else {
            tx.execute(
                "UPDATE servers SET subscription_url = '' WHERE subscription_url = ?1",
                params![url],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    crate::tray::refresh_tray(&app);
    Ok(())
}

/// Apply user's regex exclusion filter and optional deduplication to parsed nodes.
pub fn filter_and_dedup_servers(
    servers: Vec<VlessServer>,
    filter_regex: &str,
    deduplicate: bool,
) -> (Vec<VlessServer>, usize) {
    let compiled_re = if !filter_regex.trim().is_empty() {
        let pattern = if filter_regex.starts_with("(?") {
            filter_regex.trim().to_string()
        } else {
            format!("(?i){}", filter_regex.trim())
        };
        regex::Regex::new(&pattern).ok()
    } else {
        None
    };

    let mut seen: HashSet<(String, String, u16, String)> = HashSet::new();
    let mut kept = Vec::with_capacity(servers.len());
    let mut skipped = 0usize;

    for s in servers {
        if let Some(re) = &compiled_re {
            if re.is_match(&s.name) {
                skipped += 1;
                continue;
            }
        }
        if deduplicate {
            let key = (
                s.protocol.to_lowercase(),
                s.address.to_lowercase(),
                s.port,
                s.uuid.clone(),
            );
            if !seen.insert(key) {
                skipped += 1;
                continue;
            }
        }
        kept.push(s);
    }
    (kept, skipped)
}

#[tauri::command]
pub async fn import_subscription(
    app: AppHandle,
    url: String,
) -> Result<SubscriptionResult, String> {
    let mut warnings: Vec<String> = Vec::new();
    let settings = load_app_settings(&app);
    let parsed_url = url::Url::parse(&url).map_err(|e| format!("Invalid subscription URL: {}", e))?;
    if parsed_url.scheme() == "http" {
        warnings.push(
            "Subscription uses plain HTTP: credentials can be intercepted in transit. Prefer HTTPS."
                .to_string(),
        );
    }

    let ua = if settings.sub_user_agent.trim().is_empty() {
        "VisionVPN/3.0 v2rayNG/1.8.5".to_string()
    } else {
        settings.sub_user_agent.trim().to_string()
    };

    let is_connected = app
        .try_state::<Mutex<crate::vpn::VpnState>>()
        .and_then(|s| s.lock().ok().map(|v| v.active))
        .unwrap_or(false);

    let mut client_builder = reqwest::Client::builder()
        .user_agent(&ua)
        .timeout(Duration::from_secs(30));

    if settings.sub_via_proxy && is_connected && settings.connection_mode == "proxy" {
        let proxy_url = format!("http://127.0.0.1:{}", settings.mixed_port);
        if let Ok(p) = reqwest::Proxy::all(&proxy_url) {
            client_builder = client_builder.proxy(p);
        }
    }

    let client = client_builder
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let mut req = client.get(&url).header("Accept", "*/*");
    if settings.send_hwid {
        let hwid = get_or_create_hwid(&app);
        let os_label = match std::env::consts::OS {
            "windows" => "Windows",
            "macos" => "macOS",
            "linux" => "Linux",
            "android" => "Android",
            "ios" => "iOS",
            other => other,
        };
        req = req
            .header("x-hwid", &hwid)
            .header("x-device-os", os_label)
            .header("x-ver-os", std::env::consts::ARCH)
            .header("x-device-model", "VisionVPN-3.0");
    }

    let mut response = req
        .send()
        .await
        .map_err(|e| format!("Failed to fetch subscription: {}", e))?;

    if !response.status().is_success() {
        return Err(format!("Subscription server returned HTTP {}", response.status()));
    }

    // Extract Happ/Hiddify/Marzban/3x-ui subscription headers
    let headers = response.headers().clone();
    let (up_b, down_b, total_b, expire_at) = headers
        .get("subscription-userinfo")
        .and_then(|v| v.to_str().ok())
        .map(parse_subscription_userinfo)
        .unwrap_or((0, 0, 0, 0));

    let sub_name = headers
        .get("profile-title")
        .and_then(|v| v.to_str().ok())
        .map(parse_profile_title)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| parsed_url.host_str().unwrap_or("Subscription").to_string());

    let update_interval = headers
        .get("profile-update-interval")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<i64>().ok())
        .unwrap_or(24)
        .clamp(1, 720);

    let web_page_url = headers
        .get("profile-web-page-url")
        .or_else(|| headers.get("support-url"))
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    let announce = headers
        .get("announce")
        .and_then(|v| v.to_str().ok())
        .map(parse_profile_title)
        .unwrap_or_default();

    let mut body: Vec<u8> = Vec::new();
    loop {
        let chunk = response
            .chunk()
            .await
            .map_err(|e| format!("Failed to read subscription body: {}", e))?;
        match chunk {
            Some(bytes) => {
                if body.len() + bytes.len() > MAX_SUBSCRIPTION_BYTES {
                    return Err(format!(
                        "Subscription payload exceeds {} MiB limit",
                        MAX_SUBSCRIPTION_BYTES / 1024 / 1024
                    ));
                }
                body.extend_from_slice(&bytes);
            }
            None => break,
        }
    }
    let raw_text = String::from_utf8_lossy(&body).to_string();
    let content = decode_subscription_payload(&raw_text);
    let (parsed, mut failed, mut errors) = parse_payload_servers(&content);

    let mut valid: Vec<VlessServer> = Vec::new();
    for mut server in parsed {
        server.normalize();
        server.subscription_url = url.clone();
        match server.validate() {
            Ok(()) => valid.push(server),
            Err(e) => {
                failed += 1;
                errors.push(format!("Skipped {}:{} — {}", server.address, server.port, e));
            }
        }
    }

    let (mut valid, filtered_out) = filter_and_dedup_servers(
        valid,
        &settings.sub_filter_regex,
        settings.sub_deduplicate,
    );
    if filtered_out > 0 {
        warnings.push(format!(
            "Filtered/deduplicated {} node(s) based on subscription filter rules.",
            filtered_out
        ));
    }
    let valid = {
        // Re-bind immutable for downstream code
        let v = std::mem::take(&mut valid);
        v
    };

    if valid.is_empty() {
        return Ok(SubscriptionResult {
            imported: 0,
            failed,
            servers: valid,
            errors,
            warnings,
            subscription: None,
        });
    }

    let db = app
        .try_state::<DbState>()
        .ok_or("Database is not initialized")?;

    let sub_info = {
        let mut conn = db.0.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let existing_ids: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT id FROM servers WHERE subscription_url = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![url], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            rows
        };

        // Upsert preserves is_active, configs, and session history!
        for server in &valid {
            upsert_server(&tx, server)?;
        }

        let new_ids: HashSet<&str> = valid.iter().map(|s| s.id.as_str()).collect();
        for old_id in existing_ids.iter().filter(|id| !new_ids.contains(id.as_str())) {
            tx.execute("DELETE FROM servers WHERE id = ?1", params![old_id])
                .map_err(|e| e.to_string())?;
        }

        ensure_any_active(&tx, &valid[0].id)?;

        tx.execute(
            "INSERT INTO subscriptions (url, name, upload_bytes, download_bytes, total_bytes, \
             expire_at, update_interval_hours, web_page_url, announce, last_updated) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, datetime('now')) \
             ON CONFLICT(url) DO UPDATE SET \
             name=excluded.name, upload_bytes=excluded.upload_bytes, \
             download_bytes=excluded.download_bytes, total_bytes=excluded.total_bytes, \
             expire_at=excluded.expire_at, update_interval_hours=excluded.update_interval_hours, \
             web_page_url=excluded.web_page_url, announce=excluded.announce, \
             last_updated=datetime('now')",
            params![
                url,
                sub_name,
                up_b,
                down_b,
                total_b,
                expire_at,
                update_interval,
                web_page_url,
                announce
            ],
        )
        .map_err(|e| e.to_string())?;

        tx.commit().map_err(|e| e.to_string())?;

        SubscriptionInfo {
            url: url.clone(),
            name: sub_name,
            upload_bytes: up_b,
            download_bytes: down_b,
            total_bytes: total_b,
            expire_at,
            update_interval_hours: update_interval,
            web_page_url,
            announce,
            last_updated: chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string(),
            server_count: valid.len() as i64,
        }
    };

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    crate::tray::refresh_tray(&app);

    let imported = valid.len();
    log::info!("[subscription] Imported {} servers ({} failed)", imported, failed);

    Ok(SubscriptionResult {
        imported,
        failed,
        servers: valid,
        errors,
        warnings,
        subscription: Some(sub_info),
    })
}

#[tauri::command]
pub async fn refresh_all_subscriptions(app: AppHandle) -> Result<usize, String> {
    let urls: Vec<String> = {
        let db = app
            .try_state::<DbState>()
            .ok_or("Database is not initialized")?;
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare("SELECT url FROM subscriptions")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        rows
    };

    let mut total_imported = 0usize;
    let mut updated_subs = 0usize;
    for url in urls {
        if let Ok(res) = import_subscription(app.clone(), url).await {
            total_imported += res.imported;
            updated_subs += 1;
        }
    }
    let settings = load_app_settings(&app);
    if settings.notify_on_sub_update && updated_subs > 0 {
        let _ = app.emit(
            "subscriptions-updated",
            serde_json::json!({
                "subscriptions": updated_subs,
                "imported": total_imported
            }),
        );
    }
    Ok(total_imported)
}

// ===========================================================================
// Deep-Link / URL Scheme Parser (vision://, happ://, v2rayng://, sub://, proxy URIs)
// ===========================================================================

fn percent_decode_str(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn is_supported_deep_link(raw: &str) -> bool {
    let lower = raw.trim().to_lowercase();
    is_supported_proxy_uri(raw)
        || lower.starts_with("vision://")
        || lower.starts_with("happ://")
        || lower.starts_with("v2rayng://")
        || lower.starts_with("sub://")
}

/// Unwrap Incy/Happ/Vision/v2rayNG deep links into either a subscription HTTP(S) URL or a proxy URI.
pub fn unwrap_deep_link_payload(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if is_supported_proxy_uri(trimmed)
        || trimmed.starts_with("https://")
        || trimmed.starts_with("http://")
    {
        return Ok(trimmed.to_string());
    }

    let lower = trimmed.to_lowercase();
    if lower.starts_with("sub://") {
        let rest = &trimmed[6..];
        if rest.starts_with("http://") || rest.starts_with("https://") {
            return Ok(rest.to_string());
        }
        if let Ok(bytes) = b64_decode_flexible(rest) {
            if let Ok(decoded) = String::from_utf8(bytes) {
                return Ok(decoded.trim().to_string());
            }
        }
        return Ok(rest.to_string());
    }

    if lower.starts_with("vision://")
        || lower.starts_with("happ://")
        || lower.starts_with("v2rayng://")
    {
        if let Ok(parsed) = url::Url::parse(trimmed) {
            for (k, v) in parsed.query_pairs() {
                if k == "url" || k == "sub" || k == "config" || k == "link" {
                    let val = v.trim();
                    if !val.is_empty() {
                        return Ok(val.to_string());
                    }
                }
            }
            // Support happ://add/<url> or vision://add/<url> or vision://sub/<url>
            let after_scheme = trimmed
                .split_once("://")
                .map(|(_, r)| r)
                .unwrap_or("");
            for prefix in ["add/", "sub/", "import/", "install-config/", "install-sub/"] {
                if let Some(rest) = after_scheme.strip_prefix(prefix) {
                    let decoded = percent_decode_str(rest);
                    if !decoded.trim().is_empty() {
                        return Ok(decoded.trim().to_string());
                    }
                }
            }
            // Fallback: check if path/host is base64-encoded subscription URL
            if let Ok(bytes) = b64_decode_flexible(after_scheme.trim_matches('/')) {
                if let Ok(decoded) = String::from_utf8(bytes) {
                    if decoded.contains("://") {
                        return Ok(decoded.trim().to_string());
                    }
                }
            }
        }
        return Err(format!("Unsupported or empty deep link: {}", trimmed));
    }

    Err("Unrecognized URI or deep-link scheme".to_string())
}

#[tauri::command]
pub async fn import_deep_link(app: AppHandle, uri: String) -> Result<SubscriptionResult, String> {
    let payload = unwrap_deep_link_payload(&uri)?;
    if payload.starts_with("https://") || payload.starts_with("http://") {
        import_subscription(app, payload).await
    } else {
        let db = app
            .try_state::<DbState>()
            .ok_or("Database is not initialized")?;
        import_bulk_uris(app.clone(), db, payload)
    }
}

// ===========================================================================
// Full Backup / Restore & WebDAV Cloud Sync
// ===========================================================================

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct FullBackup {
    pub version: String,
    pub exported_at: String,
    pub settings: AppSettings,
    pub subscriptions: Vec<SubscriptionInfo>,
    pub servers: Vec<VlessServer>,
}

#[derive(serde::Serialize, Clone, Debug)]
pub struct RestoreResult {
    pub servers_restored: usize,
    pub subscriptions_restored: usize,
}

#[tauri::command]
pub fn export_full_backup(app: AppHandle) -> Result<String, String> {
    let settings = load_app_settings(&app);
    let servers = list_servers_internal(&app)?;
    let subscriptions = {
        let db = app
            .try_state::<DbState>()
            .ok_or("Database is not initialized")?;
        list_subscriptions(db)?
    };
    let backup = FullBackup {
        version: "3.0.0".to_string(),
        exported_at: chrono::Utc::now().to_rfc3339(),
        settings,
        subscriptions,
        servers,
    };
    serde_json::to_string_pretty(&backup).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_full_backup(app: AppHandle, json: String) -> Result<RestoreResult, String> {
    let mut backup: FullBackup =
        serde_json::from_str(&json).map_err(|e| format!("Invalid backup JSON: {}", e))?;
    backup.settings.normalize();

    let db = app
        .try_state::<DbState>()
        .ok_or("Database is not initialized")?;

    let mut servers_restored = 0usize;
    let mut subscriptions_restored = 0usize;
    {
        let mut conn = db.0.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        let serialized = serde_json::to_string(&backup.settings).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO app_settings (id, json) VALUES (1, ?1) \
             ON CONFLICT(id) DO UPDATE SET json = excluded.json",
            params![serialized],
        )
        .map_err(|e| e.to_string())?;

        for sub in &backup.subscriptions {
            tx.execute(
                "INSERT INTO subscriptions (url, name, upload_bytes, download_bytes, total_bytes, \
                 expire_at, update_interval_hours, web_page_url, announce, last_updated) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) \
                 ON CONFLICT(url) DO UPDATE SET name=excluded.name, upload_bytes=excluded.upload_bytes, \
                 download_bytes=excluded.download_bytes, total_bytes=excluded.total_bytes, \
                 expire_at=excluded.expire_at, update_interval_hours=excluded.update_interval_hours, \
                 web_page_url=excluded.web_page_url, announce=excluded.announce, \
                 last_updated=excluded.last_updated",
                params![
                    sub.url,
                    sub.name,
                    sub.upload_bytes,
                    sub.download_bytes,
                    sub.total_bytes,
                    sub.expire_at,
                    sub.update_interval_hours,
                    sub.web_page_url,
                    sub.announce,
                    sub.last_updated
                ],
            )
            .map_err(|e| e.to_string())?;
            subscriptions_restored += 1;
        }

        let mut first_id: Option<String> = None;
        for mut srv in backup.servers {
            srv.normalize();
            if srv.validate().is_ok() {
                if first_id.is_none() {
                    first_id = Some(srv.id.clone());
                }
                upsert_server(&tx, &srv)?;
                servers_restored += 1;
            }
        }
        if let Some(fid) = first_id {
            ensure_any_active(&tx, &fid)?;
        }
        tx.commit().map_err(|e| e.to_string())?;
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        crate::tray::refresh_tray(&app);
        crate::vpn::apply_global_hotkeys(&app, &backup.settings);
    }

    Ok(RestoreResult {
        servers_restored,
        subscriptions_restored,
    })
}

fn webdav_target_url(base: &str) -> Result<String, String> {
    let trimmed = base.trim();
    if trimmed.is_empty() {
        return Err("WebDAV URL is empty. Configure WebDAV URL in Settings -> System.".to_string());
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("WebDAV URL must start with https:// or http://".to_string());
    }
    if trimmed.ends_with(".json") {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("{}/vision-backup.json", trimmed.trim_end_matches('/')))
    }
}

#[tauri::command]
pub async fn webdav_sync_push(app: AppHandle) -> Result<String, String> {
    let settings = load_app_settings(&app);
    let url = webdav_target_url(&settings.webdav_url)?;
    let payload = export_full_backup(app.clone())?;

    let client = reqwest::Client::builder()
        .user_agent("VisionVPN/3.0")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client
        .put(&url)
        .header("Content-Type", "application/json")
        .body(payload);
    if !settings.webdav_username.trim().is_empty() {
        req = req.basic_auth(
            settings.webdav_username.trim(),
            Some(settings.webdav_password.as_str()),
        );
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("WebDAV upload failed: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("WebDAV server returned HTTP {}", resp.status()));
    }
    Ok(url)
}

#[tauri::command]
pub async fn webdav_sync_pull(app: AppHandle) -> Result<RestoreResult, String> {
    let settings = load_app_settings(&app);
    let url = webdav_target_url(&settings.webdav_url)?;

    let client = reqwest::Client::builder()
        .user_agent("VisionVPN/3.0")
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client.get(&url);
    if !settings.webdav_username.trim().is_empty() {
        req = req.basic_auth(
            settings.webdav_username.trim(),
            Some(settings.webdav_password.as_str()),
        );
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("WebDAV download failed: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("WebDAV server returned HTTP {}", resp.status()));
    }
    let body = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading WebDAV response: {}", e))?;
    import_full_backup(app, body)
}

// ===========================================================================
// DNS Cache Clear & Geo Rule-Sets Refresh
// ===========================================================================

#[tauri::command]
pub async fn clear_dns_cache(app: AppHandle) -> Result<String, String> {
    let mut actions: Vec<String> = Vec::new();

    // Flush active Clash API FakeIP cache if connected
    let clash_info = app
        .try_state::<Mutex<crate::vpn::VpnState>>()
        .and_then(|s| {
            s.lock().ok().and_then(|v| {
                if v.active {
                    v.clash_addr
                        .clone()
                        .zip(v.clash_secret.clone())
                } else {
                    None
                }
            })
        });
    if let Some((addr, secret)) = clash_info {
        if let Ok(client) = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
        {
            let _ = client
                .post(format!("http://{}/cache/fakeip/flush", addr))
                .header("Authorization", format!("Bearer {}", secret))
                .send()
                .await;
            actions.push("Flushed FakeIP memory cache".to_string());
        }
    }

    if let Ok(dir) = crate::vpn::config_dir(&app) {
        for fname in ["cache.db", "cache.db-wal", "cache.db-shm"] {
            let p = dir.join(fname);
            if p.exists() && std::fs::remove_file(&p).is_ok() {
                actions.push(format!("Removed {}", fname));
            }
        }
    }

    if actions.is_empty() {
        Ok("DNS cache is already clean.".to_string())
    } else {
        Ok(actions.join("; "))
    }
}

#[tauri::command]
pub async fn refresh_geo_rulesets(app: AppHandle) -> Result<String, String> {
    let res = clear_dns_cache(app.clone()).await?;
    let active_id = app
        .try_state::<Mutex<crate::vpn::VpnState>>()
        .and_then(|s| {
            s.lock()
                .ok()
                .and_then(|v| if v.active { v.server_id.clone() } else { None })
        });
    if let Some(sid) = active_id {
        let _ = crate::vpn::connect_internal(app, sid).await;
        return Ok("GeoIP/Geosite rule-set cache cleared and tunnel reconnected.".to_string());
    }
    Ok(format!("Rule-set cache reset ({}). Fresh bases will download on next connect.", res))
}

fn parse_payload_servers(content: &str) -> (Vec<VlessServer>, usize, Vec<String>) {
    let mut servers: Vec<VlessServer> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut failed = 0usize;

    let trimmed = content.trim();
    if trimmed.starts_with('[') || trimmed.starts_with('{') {
        match parse_xray_subscription(content) {
            Ok((parsed, skipped)) => {
                servers = parsed;
                failed += skipped;
            }
            Err(e) => {
                failed += 1;
                errors.push(format!("JSON parse: {}", e));
            }
        }
    } else {
        for line in content.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if !is_supported_proxy_uri(line) {
                continue;
            }
            match parse_proxy_uri(line) {
                Ok(server) => servers.push(server),
                Err(e) => {
                    failed += 1;
                    errors.push(format!("Failed to parse: {}", e));
                }
            }
        }
    }
    (servers, failed, errors)
}

fn decode_subscription_payload(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.contains("://") || trimmed.starts_with('[') || trimmed.starts_with('{') {
        return trimmed.to_string();
    }
    b64_decode_flexible(trimmed)
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .filter(|s| s.contains("://") || s.starts_with('[') || s.starts_with('{'))
        .unwrap_or_else(|| raw.to_string())
}

// ===========================================================================
// Xray-core JSON subscription parser
// ===========================================================================

fn json_str_or_first(v: Option<&serde_json::Value>) -> String {
    match v {
        Some(serde_json::Value::String(s)) => s.clone(),
        Some(serde_json::Value::Array(a)) => a
            .first()
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        _ => String::new(),
    }
}

fn parse_xray_subscription(json_str: &str) -> Result<(Vec<VlessServer>, usize), String> {
    let parsed: serde_json::Value =
        serde_json::from_str(json_str).map_err(|e| format!("Invalid JSON: {}", e))?;

    let configs: Vec<&serde_json::Value> = match &parsed {
        serde_json::Value::Array(arr) => arr.iter().collect(),
        serde_json::Value::Object(_) => vec![&parsed],
        _ => return Err("Expected JSON array or object".to_string()),
    };

    let mut servers = Vec::new();
    let mut failed = 0usize;
    for config in configs {
        match parse_xray_config(config) {
            Ok(server) => servers.push(server),
            Err(e) => {
                failed += 1;
                log::warn!("[subscription] Skipping Xray config: {}", e);
            }
        }
    }
    Ok((servers, failed))
}

fn parse_xray_config(config: &serde_json::Value) -> Result<VlessServer, String> {
    let remarks = config
        .get("remarks")
        .and_then(|v| v.as_str())
        .unwrap_or("Unnamed")
        .to_string();

    let outbounds = config
        .get("outbounds")
        .and_then(|v| v.as_array())
        .ok_or("No outbounds in config")?;

    let proxy_out = outbounds
        .iter()
        .find(|o| o.get("tag").and_then(|t| t.as_str()) == Some("proxy"))
        .or_else(|| {
            outbounds.iter().find(|o| {
                let proto = o.get("protocol").and_then(|p| p.as_str()).unwrap_or("");
                proto != "freedom" && proto != "blackhole" && proto != "direct" && proto != "block"
            })
        })
        .ok_or("No proxy outbound found")?;

    let protocol = proxy_out
        .get("protocol")
        .and_then(|p| p.as_str())
        .unwrap_or("vless")
        .to_lowercase();

    let stream = proxy_out.get("streamSettings");
    let network = stream
        .and_then(|s| s.get("network"))
        .and_then(|n| n.as_str())
        .unwrap_or("tcp")
        .to_lowercase();
    let security = stream
        .and_then(|s| s.get("security"))
        .and_then(|s| s.as_str())
        .unwrap_or("none")
        .to_lowercase();

    let tls_settings = stream.and_then(|s| s.get("tlsSettings"));
    let reality_settings = stream.and_then(|s| s.get("realitySettings"));

    let sni = tls_settings
        .and_then(|t| t.get("serverName"))
        .and_then(|s| s.as_str())
        .or_else(|| reality_settings.and_then(|r| r.get("serverName")).and_then(|s| s.as_str()))
        .unwrap_or("")
        .to_string();

    let tls_insecure = tls_settings
        .and_then(|t| t.get("allowInsecure"))
        .map(|v| {
            v.as_bool()
                .unwrap_or_else(|| v.as_str().is_some_and(crate::config::parse_bool_str))
        })
        .unwrap_or(false);

    let alpn = match tls_settings.and_then(|t| t.get("alpn")) {
        Some(serde_json::Value::Array(a)) => a
            .iter()
            .filter_map(|v| v.as_str())
            .collect::<Vec<_>>()
            .join(","),
        Some(serde_json::Value::String(s)) => s.clone(),
        _ => String::new(),
    };

    let utls_fingerprint = tls_settings
        .and_then(|t| t.get("fingerprint"))
        .and_then(|f| f.as_str())
        .or_else(|| reality_settings.and_then(|r| r.get("fingerprint")).and_then(|f| f.as_str()))
        .unwrap_or("")
        .to_string();

    let reality_public_key = reality_settings
        .and_then(|r| r.get("publicKey"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let reality_short_id = match reality_settings.and_then(|r| r.get("shortId")) {
        Some(serde_json::Value::Array(a)) => a
            .iter()
            .filter_map(|v| v.as_str())
            .find(|s| !s.is_empty())
            .unwrap_or("")
            .to_string(),
        Some(serde_json::Value::String(s)) => s.clone(),
        _ => String::new(),
    };

    let grpc_service_name = stream
        .and_then(|s| s.get("grpcSettings"))
        .and_then(|g| g.get("serviceName"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let mut ws_path = stream
        .and_then(|s| s.get("wsSettings"))
        .and_then(|w| w.get("path"))
        .and_then(|p| p.as_str())
        .unwrap_or("")
        .to_string();
    let mut ws_host = json_str_or_first(
        stream
            .and_then(|s| s.get("wsSettings"))
            .and_then(|w| w.get("headers"))
            .and_then(|h| h.get("Host")),
    );

    if network == "http" {
        if let Some(http) = stream.and_then(|s| s.get("httpSettings")) {
            let p = http.get("path").and_then(|v| v.as_str()).unwrap_or("");
            if !p.is_empty() {
                ws_path = p.to_string();
            }
            let h = json_str_or_first(http.get("host"));
            if !h.is_empty() {
                ws_host = h;
            }
        }
    }

    let (address, port, uuid, encryption, flow, protocol_out, alter_id, obfs, obfs_password, up_mbps, down_mbps) = match protocol.as_str() {
        "vless" => {
            let vnext = proxy_out.get("settings")
                .and_then(|s| s.get("vnext"))
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
                .ok_or("Missing vnext in vless settings")?;
            let address = vnext.get("address").and_then(|a| a.as_str()).unwrap_or("").to_string();
            let port = vnext.get("port").map(|v| clamp_port(v, 443)).unwrap_or(443);
            let user = vnext.get("users")
                .and_then(|u| u.as_array())
                .and_then(|a| a.first())
                .ok_or("Missing users in vnext")?;
            let uuid = user.get("id").and_then(|i| i.as_str()).unwrap_or("").to_string();
            let encryption = user.get("encryption").and_then(|e| e.as_str()).unwrap_or("none").to_string();
            let flow = user.get("flow").and_then(|f| f.as_str()).unwrap_or("").to_string();
            (address, port, uuid, encryption, flow, "vless".to_string(), 0u16, String::new(), String::new(), 0u32, 0u32)
        }
        "vmess" => {
            let vnext = proxy_out.get("settings")
                .and_then(|s| s.get("vnext"))
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
                .ok_or("Missing vnext in vmess settings")?;
            let address = vnext.get("address").and_then(|a| a.as_str()).unwrap_or("").to_string();
            let port = vnext.get("port").map(|v| clamp_port(v, 443)).unwrap_or(443);
            let user = vnext.get("users")
                .and_then(|u| u.as_array())
                .and_then(|a| a.first())
                .ok_or("Missing users in vnext")?;
            let uuid = user.get("id").and_then(|i| i.as_str()).unwrap_or("").to_string();
            let alter_id = user.get("alterId")
                .and_then(|a| a.as_u64().or_else(|| a.as_str().and_then(|s| s.parse::<u64>().ok())))
                .unwrap_or(0)
                .min(u16::MAX as u64) as u16;
            let encryption = user.get("security").and_then(|s| s.as_str()).unwrap_or("auto").to_string();
            (address, port, uuid, encryption, String::new(), "vmess".to_string(), alter_id, String::new(), String::new(), 0u32, 0u32)
        }
        "shadowsocks" => {
            let server = proxy_out.get("settings")
                .and_then(|s| s.get("servers"))
                .and_then(|s| s.as_array())
                .and_then(|a| a.first())
                .ok_or("Missing servers in shadowsocks settings")?;
            let address = server.get("address").and_then(|a| a.as_str()).unwrap_or("").to_string();
            let port = server.get("port").map(|v| clamp_port(v, 443)).unwrap_or(443);
            let password = server.get("password").and_then(|p| p.as_str()).unwrap_or("").to_string();
            let method = server.get("method").and_then(|m| m.as_str()).unwrap_or("aes-256-gcm").to_string();
            (address, port, password, method, String::new(), "shadowsocks".to_string(), 0u16, String::new(), String::new(), 0u32, 0u32)
        }
        "trojan" => {
            let servers = proxy_out.get("settings")
                .and_then(|s| s.get("servers"))
                .and_then(|s| s.as_array())
                .and_then(|a| a.first())
                .ok_or("Missing servers in trojan settings")?;
            let address = servers.get("address").and_then(|a| a.as_str()).unwrap_or("").to_string();
            let port = servers.get("port").map(|v| clamp_port(v, 443)).unwrap_or(443);
            let password = servers.get("password").and_then(|p| p.as_str()).unwrap_or("").to_string();
            (address, port, password, String::new(), String::new(), "trojan".to_string(), 0u16, String::new(), String::new(), 0u32, 0u32)
        }
        "hysteria" | "hysteria2" => {
            let address = proxy_out.get("settings")
                .and_then(|s| s.get("address"))
                .and_then(|a| a.as_str())
                .unwrap_or("")
                .to_string();
            let port = proxy_out.get("settings")
                .and_then(|s| s.get("port"))
                .map(|v| clamp_port(v, 443))
                .unwrap_or(443);
            let hy = stream.and_then(|s| s.get("hysteriaSettings"));
            let auth = hy.and_then(|h| h.get("auth")).and_then(|a| a.as_str()).unwrap_or("").to_string();
            let (obfs, obfs_password) = match hy.and_then(|h| h.get("obfs")) {
                Some(serde_json::Value::String(s)) => (s.clone(), String::new()),
                Some(serde_json::Value::Object(o)) => (
                    o.get("type").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    o.get("password").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                ),
                _ => (String::new(), String::new()),
            };
            let obfs_password = if obfs_password.is_empty() {
                hy.and_then(|h| h.get("obfsPassword")).and_then(|v| v.as_str()).unwrap_or("").to_string()
            } else {
                obfs_password
            };
            let up_mbps = hy.and_then(|h| h.get("up")).and_then(|u| u.as_u64()).unwrap_or(0) as u32;
            let down_mbps = hy.and_then(|h| h.get("down")).and_then(|d| d.as_u64()).unwrap_or(0) as u32;
            (address, port, auth, String::new(), String::new(), "hysteria2".to_string(), 0u16, obfs, obfs_password, up_mbps, down_mbps)
        }
        _ => return Err(format!("Unsupported protocol: {}", protocol)),
    };

    if address.is_empty() {
        return Err("Missing server address".to_string());
    }

    let mut server = VlessServer {
        name: remarks,
        address,
        port,
        uuid: uuid.clone(),
        encryption,
        network,
        flow,
        sni,
        security,
        ws_path,
        ws_host,
        grpc_service_name,
        reality_public_key,
        reality_short_id,
        protocol: protocol_out,
        alter_id,
        obfs,
        obfs_password,
        up_mbps,
        down_mbps,
        tls_insecure,
        alpn,
        utls_fingerprint,
        ..Default::default()
    };
    server.normalize();
    server.id = natural_server_id(
        &server.protocol,
        &server.address,
        server.port,
        &uuid,
        &server.network,
        &server.security,
    );
    Ok(server)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_schema_upsert_and_preserve_fk_sessions() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let mut s = parse_proxy_uri(
            "vless://00000000-0000-0000-0000-000000000001@127.0.0.1:443?security=tls&type=tcp#Node1",
        )
        .unwrap();
        s.normalize();
        upsert_server(&conn, &s).unwrap();
        ensure_any_active(&conn, &s.id).unwrap();

        // Create a session linked via FK
        conn.execute(
            "INSERT INTO sessions (id, server_id, duration_sec) VALUES ('sess-1', ?1, 42)",
            params![s.id],
        )
        .unwrap();

        // Re-upsert same server with renamed title — MUST NOT delete session or reset is_active!
        s.name = "Node1 Renamed".to_string();
        upsert_server(&conn, &s).unwrap();

        let (name, active): (String, i64) = conn
            .query_row(
                "SELECT name, is_active FROM servers WHERE id = ?1",
                params![s.id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(name, "Node1 Renamed");
        assert_eq!(active, 1);

        let sess_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM sessions WHERE server_id = ?1", params![s.id], |r| r.get(0))
            .unwrap();
        assert_eq!(sess_count, 1, "Upsert must never cascade-delete sessions!");
    }

    #[test]
    fn subscription_headers_parsed() {
        let (up, down, total, exp) = parse_subscription_userinfo(
            "upload=1048576; download=2097152; total=107374182400; expire=1798761600",
        );
        assert_eq!(up, 1_048_576);
        assert_eq!(down, 2_097_152);
        assert_eq!(total, 107_374_182_400);
        assert_eq!(exp, 1_798_761_600);

        assert_eq!(
            parse_profile_title("base64:VmlzaW9uIFBybw=="),
            "Vision Pro"
        );
        assert_eq!(parse_profile_title("My Panel"), "My Panel");
    }

    #[test]
    fn deep_link_unwrapping_and_node_filtering() {
        assert_eq!(
            unwrap_deep_link_payload("vision://install-config?url=https%3A%2F%2Fsub.example.com%2Fabc").unwrap(),
            "https://sub.example.com/abc"
        );
        assert_eq!(
            unwrap_deep_link_payload("happ://add/https://sub.example.com/xyz").unwrap(),
            "https://sub.example.com/xyz"
        );
        assert_eq!(
            unwrap_deep_link_payload("sub://aHR0cHM6Ly9zdWIuZXhhbXBsZS5jb20vZGVm").unwrap(),
            "https://sub.example.com/def"
        );

        let mut s1 = parse_proxy_uri("vless://00000000-0000-0000-0000-000000000001@1.1.1.1:443?security=tls#DE Frankfurt").unwrap();
        let mut s2 = parse_proxy_uri("vless://00000000-0000-0000-0000-000000000002@2.2.2.2:443?security=tls#Осталось 5 дней").unwrap();
        let mut s3 = parse_proxy_uri("vless://00000000-0000-0000-0000-000000000001@1.1.1.1:443?security=tls#DE Frankfurt Duplicate").unwrap();
        s1.normalize();
        s2.normalize();
        s3.normalize();
        let (kept, skipped) = filter_and_dedup_servers(vec![s1, s2, s3], "осталось|тг канал", true);
        assert_eq!(kept.len(), 1);
        assert_eq!(skipped, 2);
    }
}
