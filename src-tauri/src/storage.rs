// storage.rs — SQLite-backed storage for servers, configs, and sessions.
//
// The DB lives in the Tauri app config dir (e.g.
// ~/Library/Application Support/com.vision.vpn/vision.db on macOS,
// %APPDATA%/com.vision.vpn/vision.db on Windows).
//
// All access goes through the single managed connection (DbState). Schema
// evolution is handled by an additive column check in init_db (no table
// rebuilds, older databases gain missing columns in place).

use rusqlite::{params, Connection, OptionalExtension};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager};

use crate::config::{clamp_port, natural_server_id, VlessServer};

/// A connection + its path, kept behind a Mutex for thread-safe access.
pub struct DbState(pub Mutex<Connection>);

/// Hard cap on subscription payloads (10 MiB is far beyond any real panel).
const MAX_SUBSCRIPTION_BYTES: usize = 10 * 1024 * 1024;

/// Explicit column list for servers (never `SELECT *`: one malformed row
/// or a newly added column must not break listing).
const SERVER_COLUMNS: &str = "id, name, address, port, uuid, encryption, network, flow, sni, \
    security, ws_path, ws_host, grpc_service_name, reality_public_key, reality_short_id, \
    mtu, dns_servers, routing, is_active, created_at, updated_at, protocol, alter_id, \
    obfs, obfs_password, up_mbps, down_mbps, tls_insecure, alpn, utls_fingerprint, \
    pin_sha256, server_ports, plugin, plugin_opts, subscription_url";

pub fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Cannot get config dir: {}", e))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Cannot create config dir: {}", e))?;
    Ok(dir.join("vision.db"))
}

/// Add any missing columns to `table` (checked against PRAGMA table_info).
/// Internal-only identifiers are interpolated; user data is always bound.
fn ensure_columns(
    conn: &Connection,
    table: &str,
    columns: &[(&str, &str)],
) -> Result<(), String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({})", table))
        .map_err(|e| e.to_string())?;
    let existing: std::collections::HashSet<String> = stmt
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

pub fn init_db(app: &AppHandle) -> Result<DbState, String> {
    let path = db_path(app)?;
    let conn = Connection::open(&path).map_err(|e| format!("Cannot open DB: {}", e))?;

    // Single shared connection: enable WAL + busy timeout so a concurrent
    // write (session insert while the UI polls) waits instead of failing
    // with SQLITE_BUSY, and enforce foreign keys so cascades actually run.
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
            dns_servers TEXT DEFAULT '1.1.1.1,8.8.8.8',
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
            subscription_url TEXT DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS configs (
            id TEXT PRIMARY KEY,
            server_id TEXT NOT NULL,
            name TEXT NOT NULL,
            mtu INTEGER DEFAULT 1420,
            dns_servers TEXT DEFAULT '1.1.1.1,8.8.8.8',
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
        ",
    )
    .map_err(|e| format!("Cannot init schema: {}", e))?;

    // Additive migration for databases created by older builds.
    ensure_columns(
        &conn,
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
        ],
    )?;
    ensure_columns(
        &conn,
        "configs",
        &[
            ("created_at", "TEXT DEFAULT ''"),
            ("updated_at", "TEXT DEFAULT ''"),
        ],
    )?;
    conn.pragma_update(None, "user_version", 2)
        .map_err(|e| format!("Cannot set schema version: {}", e))?;

    Ok(DbState(Mutex::new(conn)))
}

fn opt_string(row: &rusqlite::Row, col: &str) -> String {
    row.get::<_, Option<String>>(col).ok().flatten().unwrap_or_default()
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
        protocol: row.get::<_, Option<String>>("protocol").ok().flatten().unwrap_or_else(|| "vless".to_string()),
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
        is_active: row.get::<_, Option<i64>>("is_active").ok().flatten().unwrap_or(0) != 0,
        created_at: opt_string(row, "created_at"),
        updated_at: opt_string(row, "updated_at"),
        // Only present in the list query; tolerant on single-row reads.
        configs_count: row.get::<_, Option<i64>>("configs_count").ok().flatten().unwrap_or(0),
        sessions_count: row.get::<_, Option<i64>>("sessions_count").ok().flatten().unwrap_or(0),
    })
}

/// Insert one server. `replace` selects INSERT OR REPLACE (subscription
/// imports keyed on the deterministic natural ID) vs plain INSERT
/// (manual creation, where a PK clash is a user-facing duplicate error).
#[derive(Clone, Copy, PartialEq)]
enum InsertMode {
    Replace,
    /// Insert, or update every mutable field on PK conflict — used by
    /// create_server so re-importing the same key (deterministic natural
    /// ID) updates in place instead of failing, while preserving
    /// is_active and created_at.
    Upsert,
}

fn insert_server(conn: &Connection, s: &VlessServer, mode: InsertMode) -> Result<(), String> {
    const COLS: &str = "id, name, address, port, uuid, encryption, network, flow, sni, \
         security, ws_path, ws_host, grpc_service_name, reality_public_key, reality_short_id, \
         mtu, dns_servers, routing, is_active, protocol, alter_id, obfs, obfs_password, \
         up_mbps, down_mbps, tls_insecure, alpn, utls_fingerprint, pin_sha256, server_ports, \
         plugin, plugin_opts, subscription_url";
    const VALS: &str = "?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, \
         ?17, ?18, 0, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33";
    let sql = match mode {
        InsertMode::Replace => {
            format!("INSERT OR REPLACE INTO servers ({}) VALUES ({})", COLS, VALS)
        }
        InsertMode::Upsert => format!(
            "INSERT INTO servers ({}) VALUES ({}) ON CONFLICT(id) DO UPDATE SET \
             name=excluded.name, address=excluded.address, port=excluded.port, \
             uuid=excluded.uuid, encryption=excluded.encryption, network=excluded.network, \
             flow=excluded.flow, sni=excluded.sni, security=excluded.security, \
             ws_path=excluded.ws_path, ws_host=excluded.ws_host, \
             grpc_service_name=excluded.grpc_service_name, \
             reality_public_key=excluded.reality_public_key, \
             reality_short_id=excluded.reality_short_id, mtu=excluded.mtu, \
             dns_servers=excluded.dns_servers, routing=excluded.routing, \
             protocol=excluded.protocol, alter_id=excluded.alter_id, obfs=excluded.obfs, \
             obfs_password=excluded.obfs_password, up_mbps=excluded.up_mbps, \
             down_mbps=excluded.down_mbps, tls_insecure=excluded.tls_insecure, \
             alpn=excluded.alpn, utls_fingerprint=excluded.utls_fingerprint, \
             pin_sha256=excluded.pin_sha256, server_ports=excluded.server_ports, \
             plugin=excluded.plugin, plugin_opts=excluded.plugin_opts, \
             subscription_url=excluded.subscription_url, updated_at=datetime('now')",
            COLS, VALS
        ),
    };
    conn.execute(
        &sql,
        params![
            s.id, s.name, s.address, s.port as i64, s.uuid,
            s.encryption, s.network, s.flow, s.sni, s.security,
            s.ws_path, s.ws_host, s.grpc_service_name,
            s.reality_public_key, s.reality_short_id,
            s.mtu as i64, s.dns_servers, s.routing,
            if s.protocol.is_empty() { "vless" } else { &s.protocol },
            s.alter_id as i64, s.obfs, s.obfs_password,
            s.up_mbps as i64, s.down_mbps as i64,
            s.tls_insecure as i64, s.alpn, s.utls_fingerprint,
            s.pin_sha256, s.server_ports, s.plugin, s.plugin_opts, s.subscription_url
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

// --- Server CRUD ---------------------------------------------------------

#[tauri::command]
pub fn list_servers(db: tauri::State<'_, DbState>) -> Result<Vec<VlessServer>, String> {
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

/// Internal helper (no Tauri state argument) — used by vpn.rs.
/// Goes through the shared managed connection instead of opening a
/// second one (which caused spurious SQLITE_BUSY failures).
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
    db: tauri::State<'_, DbState>,
    mut server: VlessServer,
) -> Result<VlessServer, String> {
    server.normalize();
    server.validate()?;
    if server.id.trim().is_empty() {
        server.id = uuid::Uuid::new_v4().to_string();
    }
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    insert_server(&conn, &server, InsertMode::Upsert)?;
    Ok(server)
}

#[tauri::command]
pub fn update_server(
    db: tauri::State<'_, DbState>,
    mut server: VlessServer,
) -> Result<VlessServer, String> {
    server.normalize();
    server.validate()?;
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let n = conn
        .execute(
            "UPDATE servers SET name=?2, address=?3, port=?4, uuid=?5, encryption=?6, \
             network=?7, flow=?8, sni=?9, security=?10, ws_path=?11, ws_host=?12, \
             grpc_service_name=?13, reality_public_key=?14, reality_short_id=?15, mtu=?16, \
             dns_servers=?17, routing=?18, protocol=?19, alter_id=?20, obfs=?21, \
             obfs_password=?22, up_mbps=?23, down_mbps=?24, tls_insecure=?25, alpn=?26, \
             utls_fingerprint=?27, pin_sha256=?28, server_ports=?29, plugin=?30, \
             plugin_opts=?31, subscription_url=?32, updated_at=datetime('now') WHERE id=?1",
            params![
                server.id, server.name, server.address, server.port as i64, server.uuid,
                server.encryption, server.network, server.flow, server.sni, server.security,
                server.ws_path, server.ws_host, server.grpc_service_name,
                server.reality_public_key, server.reality_short_id,
                server.mtu as i64, server.dns_servers, server.routing,
                if server.protocol.is_empty() { "vless" } else { &server.protocol },
                server.alter_id as i64, server.obfs, server.obfs_password,
                server.up_mbps as i64, server.down_mbps as i64,
                server.tls_insecure as i64, server.alpn, server.utls_fingerprint,
                server.pin_sha256, server.server_ports, server.plugin, server.plugin_opts,
                server.subscription_url
            ],
        )
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("Server not found".to_string());
    }
    Ok(server)
}

#[tauri::command]
pub fn delete_server(db: tauri::State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let n = conn
        .execute("DELETE FROM servers WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("Server not found".to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn activate_server(db: tauri::State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    // Verify first: zeroing is_active for a nonexistent id would silently
    // leave the user with no active server.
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
    Ok(())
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

/// Internal: the currently active server, if any (used by auto-connect).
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

/// Measure TCP connect latency to a server (used by the UI ping action).
#[tauri::command]
pub fn ping_server(app: AppHandle, id: String) -> Result<u64, String> {
    let server = get_server(&app, &id)?;
    let target = format!("{}:{}", server.address, server.port);
    let addr = target
        .to_socket_addrs()
        .map_err(|e| format!("Cannot resolve {}: {}", server.address, e))?
        .next()
        .ok_or_else(|| format!("Cannot resolve {}", server.address))?;
    let started = std::time::Instant::now();
    TcpStream::connect_timeout(&addr, Duration::from_secs(5))
        .map_err(|e| format!("Connection failed: {}", e))?;
    Ok(started.elapsed().as_millis() as u64)
}

// --- Per-server configs ----------------------------------------------------

/// One saved per-server configuration (MTU/DNS/routing overrides and
/// behaviour switches). When several exist for a server, the most
/// recently saved one is effective at connect time.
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
            config.id, config.server_id, config.name, config.mtu as i64,
            config.dns_servers, config.routing,
            config.auto_connect as i64, config.kill_switch as i64, config.split_tunnel as i64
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

/// The config applied at connect time for a server: most recently saved.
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

// --- Sessions ------------------------------------------------------------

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

/// Internal — creates a session record, returns its id (shared connection).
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

/// Internal — closes a session with final stats (shared connection).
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

    let stats = conn
        .query_row(&sql, [], |row| {
            Ok(SessionStats {
                total_upload: row.get("total_upload")?,
                total_download: row.get("total_download")?,
                total_duration: row.get("total_duration")?,
                count: row.get("count")?,
            })
        })
        .map_err(|e| e.to_string())?;

    Ok(stats)
}

#[derive(serde::Serialize)]
pub struct SessionStats {
    pub total_upload: i64,
    pub total_download: i64,
    pub total_duration: i64,
    pub count: i64,
}

// --- VLESS import ----------------------------------------------------------

#[tauri::command]
pub fn import_vless_key(uri: String) -> Result<VlessServer, String> {
    let server = crate::config::parse_proxy_uri(&uri)?;
    Ok(server)
}

// --- Subscription import ---------------------------------------------------

/// Result of importing a subscription — the list of servers that were added.
#[derive(serde::Serialize)]
pub struct SubscriptionResult {
    pub imported: usize,
    pub failed: usize,
    pub servers: Vec<VlessServer>,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

/// Fetch a subscription URL and import all servers from it.
///
/// Follows the standard subscription data flow used by v2rayNG / NekoBox:
///   1. HTTP GET with a VPN-client User-Agent (panels check this to decide
///      the payload format — without it, many panels return 403 or Clash YAML
///      instead of the encoded URI list)
///   2. Decode the payload: if it contains `://` it's plain text; otherwise
///      it's base64 — fix missing padding, try standard then URL-safe
///   3. Split into lines, filter by URI scheme
///   4. Parse each URI (vless/vmess/ss/trojan/hysteria2)
///
/// Import is transactional and deduplicated: servers carry a deterministic
/// natural ID, re-importing the same subscription replaces its previous
/// entries (preserving the active server) instead of duplicating forever.
#[tauri::command]
pub async fn import_subscription(
    db: tauri::State<'_, DbState>,
    url: String,
) -> Result<SubscriptionResult, String> {
    let mut warnings: Vec<String> = Vec::new();
    let parsed_url = url::Url::parse(&url).map_err(|e| format!("Invalid subscription URL: {}", e))?;
    if parsed_url.scheme() == "http" {
        warnings.push(
            "Subscription uses plain HTTP: server lists and credentials can be \
             intercepted or modified in transit. Prefer an HTTPS subscription URL."
                .to_string(),
        );
    }

    // --- Step 1: HTTP fetch with a VPN client User-Agent ---
    let client = reqwest::Client::builder()
        .user_agent("v2rayNG/1.8.5")
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let mut response = client
        .get(&url)
        .header("Accept", "*/*")
        .send()
        .await
        .map_err(|e| format!("Failed to fetch subscription: {}", e))?;

    if !response.status().is_success() {
        return Err(format!(
            "Subscription server returned HTTP {}",
            response.status()
        ));
    }

    // Stream the body with a hard size cap instead of buffering unbounded
    // amounts of data from a potentially hostile endpoint. The first bytes
    // of a subscription payload contain full credentials — never log them.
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

    log::info!("[subscription] Fetched {} bytes", raw_text.len());

    // --- Step 2: Decode the payload ---
    let content = decode_subscription_payload(&raw_text);

    log::info!(
        "[subscription] Decoded {} chars, {} lines",
        content.len(),
        content.lines().count()
    );

    // --- Step 3: Parse servers ---
    let mut servers: Vec<VlessServer> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut failed = 0usize;

    let trimmed = content.trim();
    if trimmed.starts_with('[') || trimmed.starts_with('{') {
        // --- JSON format: array of Xray-core configs ---
        log::info!("[subscription] Detected JSON format, parsing Xray configs...");
        match parse_xray_subscription(&content) {
            Ok((parsed, skipped)) => {
                servers = parsed;
                failed += skipped;
            }
            Err(e) => {
                failed += 1;
                log::warn!("[subscription] JSON parse failed: {}", e);
                errors.push(format!("JSON parse: {}", e));
            }
        }
    } else {
        // --- Plain text format: one URI per line ---
        log::info!("[subscription] Detected plain text format, parsing URIs...");
        for line in content.lines() {
            let line = line.trim();
            if line.is_empty() { continue; }

            let lower = line.to_lowercase();
            if !lower.starts_with("vless://")
                && !lower.starts_with("vmess://")
                && !lower.starts_with("ss://")
                && !lower.starts_with("trojan://")
                && !lower.starts_with("hysteria2://")
                && !lower.starts_with("hy2://")
            {
                continue;
            }

            match crate::config::parse_proxy_uri(line) {
                Ok(server) => servers.push(server),
                Err(e) => {
                    failed += 1;
                    errors.push(format!("Failed to parse: {}", e));
                    log::warn!("[subscription] Parse error: {}", e);
                }
            }
        }
    }

    // Normalize + validate each entry; invalid ones are counted, not fatal.
    let mut valid: Vec<VlessServer> = Vec::new();
    for mut server in servers {
        server.normalize();
        server.subscription_url = url.clone();
        match server.validate() {
            Ok(()) => valid.push(server),
            Err(e) => {
                failed += 1;
                errors.push(format!(
                    "Skipped invalid server {}:{} — {}",
                    server.address, server.port, e
                ));
                log::warn!("[subscription] Skipped invalid server: {}", e);
            }
        }
    }

    if valid.is_empty() {
        // Keep any previously imported servers for this URL untouched.
        log::info!("[subscription] No valid servers parsed ({} failed)", failed);
        return Ok(SubscriptionResult { imported: 0, failed, servers: valid, errors, warnings });
    }

    // --- Step 4: Save transactionally, prune stale entries ---
    let mut conn = db.0.lock().map_err(|e| e.to_string())?;
    let active_id: Option<String> = conn
        .query_row(
            "SELECT id FROM servers WHERE is_active = 1 LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let tx = conn.transaction().map_err(|e| e.to_string())?;

    // IDs previously imported from this URL (for stale pruning).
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

    for server in &valid {
        insert_server(&tx, server, InsertMode::Replace)?;
    }

    let new_ids: std::collections::HashSet<&str> =
        valid.iter().map(|s| s.id.as_str()).collect();
    for old_id in existing_ids.iter().filter(|id| !new_ids.contains(id.as_str())) {
        tx.execute("DELETE FROM servers WHERE id = ?1", params![old_id])
            .map_err(|e| e.to_string())?;
    }

    // INSERT OR REPLACE resets is_active; restore it for the previously
    // active server when it is still part of this subscription.
    if let Some(active) = &active_id {
        if new_ids.contains(active.as_str()) {
            tx.execute(
                "UPDATE servers SET is_active = 1 WHERE id = ?1",
                params![active],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    tx.commit().map_err(|e| e.to_string())?;

    let imported = valid.len();
    log::info!("[subscription] Imported {} servers ({} failed)", imported, failed);

    Ok(SubscriptionResult { imported, failed, servers: valid, errors, warnings })
}

/// Decode a subscription payload following the standard algorithm:
///
/// 1. If the raw text already contains `://` (plain text schemes), return as-is.
/// 2. Otherwise, it's base64 — fix missing padding, try standard then URL-safe.
///
/// Panels often trim the `=` padding to save bytes, so we calculate the
/// missing padding: `missing = len % 4`, append that many `=`.
fn decode_subscription_payload(raw: &str) -> String {
    let trimmed = raw.trim();

    // Step 1: If it already contains plain text schemes or JSON, it's not encoded
    if trimmed.contains("://") || trimmed.starts_with('[') || trimmed.starts_with('{') {
        return trimmed.to_string();
    }

    crate::config::b64_decode_flexible(trimmed)
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .filter(|s| s.contains("://") || s.starts_with('[') || s.starts_with('{'))
        .unwrap_or_else(|| raw.to_string())
}

// ---------------------------------------------------------------------------
// Xray-core JSON subscription parser
// ---------------------------------------------------------------------------

/// String value, or first element of a string array (panels use both forms
/// for fields like WS Host / HTTP host).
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

/// Parse a JSON array of Xray-core configs into VlessServers.
/// Returns the parsed servers and the number of skipped (failed) configs.
fn parse_xray_subscription(json_str: &str) -> Result<(Vec<VlessServer>, usize), String> {
    let parsed: serde_json::Value = serde_json::from_str(json_str)
        .map_err(|e| format!("Invalid JSON: {}", e))?;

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

/// Parse a single Xray-core config object into a VlessServer.
fn parse_xray_config(config: &serde_json::Value) -> Result<VlessServer, String> {
    let remarks = config.get("remarks")
        .and_then(|v| v.as_str())
        .unwrap_or("Unnamed")
        .to_string();

    // Find the "proxy" outbound (or the first non-direct/block outbound)
    let outbounds = config.get("outbounds")
        .and_then(|v| v.as_array())
        .ok_or("No outbounds in config")?;

    let proxy_out = outbounds.iter()
        .find(|o| o.get("tag").and_then(|t| t.as_str()) == Some("proxy"))
        .or_else(|| outbounds.iter().find(|o| {
            let proto = o.get("protocol").and_then(|p| p.as_str()).unwrap_or("");
            proto != "freedom" && proto != "blackhole" && proto != "direct" && proto != "block"
        }))
        .ok_or("No proxy outbound found")?;

    let protocol = proxy_out.get("protocol")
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

    // --- TLS / Reality / transport settings (stream level) ---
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

    // WS settings (with xhttpSettings as a legacy fallback for path/host).
    let mut ws_path = stream
        .and_then(|s| s.get("wsSettings"))
        .and_then(|w| w.get("path"))
        .and_then(|p| p.as_str())
        .or_else(|| {
            stream.and_then(|s| s.get("xhttpSettings")).and_then(|x| x.get("path")).and_then(|p| p.as_str())
        })
        .unwrap_or("")
        .to_string();
    let mut ws_host = json_str_or_first(
        stream
            .and_then(|s| s.get("wsSettings"))
            .and_then(|w| w.get("headers"))
            .and_then(|h| h.get("Host")),
    );
    if ws_host.is_empty() {
        ws_host = stream
            .and_then(|s| s.get("xhttpSettings"))
            .and_then(|x| x.get("host"))
            .and_then(|h| h.as_str())
            .unwrap_or("")
            .to_string();
    }

    // HTTP (h2) transport settings reuse ws_path/ws_host storage.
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

    // Extract per-protocol settings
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
            // Xray hysteria format: settings.address, settings.port, streamSettings.hysteriaSettings.auth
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
            let auth = hy
                .and_then(|h| h.get("auth"))
                .and_then(|a| a.as_str())
                .unwrap_or("")
                .to_string();
            // obfs may be a plain string or an object {type, password}.
            let (obfs, obfs_password) = match hy.and_then(|h| h.get("obfs")) {
                Some(serde_json::Value::String(s)) => (s.clone(), String::new()),
                Some(serde_json::Value::Object(o)) => (
                    o.get("type").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    o.get("password").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                ),
                _ => (String::new(), String::new()),
            };
            let obfs_password = if obfs_password.is_empty() {
                hy.and_then(|h| h.get("obfsPassword"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string()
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
    fn xray_reality_and_grpc_fields_parsed() {
        let json = r#"[{
            "remarks": "Reality Node",
            "outbounds": [{
                "tag": "proxy",
                "protocol": "vless",
                "settings": { "vnext": [{
                    "address": "example.com", "port": 443,
                    "users": [{ "id": "00000000-0000-0000-0000-000000000009", "encryption": "none", "flow": "xtls-rprx-vision" }]
                }]},
                "streamSettings": {
                    "network": "tcp", "security": "reality",
                    "realitySettings": { "serverName": "example.com", "publicKey": "BHE7F3MolBYNT1h6d1is6lXffF2KXqzbHlprp3rQQNY", "shortId": ["ab12", "cd34"], "fingerprint": "firefox" },
                    "tlsSettings": { "allowInsecure": true, "alpn": ["h2", "http/1.1"] }
                }
            }]
        }]"#;
        let (servers, failed) = parse_xray_subscription(json).unwrap();
        assert_eq!(failed, 0);
        assert_eq!(servers.len(), 1);
        let s = &servers[0];
        assert_eq!(s.reality_public_key, "BHE7F3MolBYNT1h6d1is6lXffF2KXqzbHlprp3rQQNY");
        assert_eq!(s.reality_short_id, "ab12");
        assert_eq!(s.utls_fingerprint, "firefox");
        assert!(s.tls_insecure);
        assert_eq!(s.alpn, "h2,http/1.1");
        assert_eq!(s.security, "reality");
        // Deterministic: parsing again yields the same ID (dedup key).
        let (again, _) = parse_xray_subscription(json).unwrap();
        assert_eq!(again[0].id, s.id);
    }
}
