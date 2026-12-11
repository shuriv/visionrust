// config.rs — Parse and export proxy URIs, global app settings, and
// sing-box 1.12–1.14+ JSON config generation.
//
// Supported protocols (7):
//   VLESS, VMess, Shadowsocks, Trojan, Hysteria2, TUIC, WireGuard.
// Transports: tcp, ws, grpc, http/h2, httpupgrade.
// Xray's `xhttp`/`splithttp`/`kcp`/`quic` have no sing-box equivalent and are
// rejected with a clear error instead of being silently mistranslated.
//
// Requires sing-box >= 1.12 (DNS server format, rule-set routing,
// WireGuard endpoints, Clash API).

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::net::IpAddr;

/// Default DNS servers assigned to imported servers.
pub const DEFAULT_DNS: &str = "https://1.1.1.1/dns-query,1.1.1.1";

/// Default TUN MTU (used when a stored value is outside the sane range).
pub const DEFAULT_MTU: u16 = 1420;

/// Default local mixed (SOCKS5 + HTTP) proxy port.
pub const DEFAULT_MIXED_PORT: u16 = 2080;

/// Remote sing-box binary rule-sets (SagerNet official repositories).
const GEOIP_CN_URL: &str =
    "https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs";
const GEOSITE_CN_URL: &str =
    "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-cn.srs";
const GEOIP_RU_URL: &str =
    "https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-ru.srs";
const GEOSITE_RU_URL: &str =
    "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-category-ru.srs";
const GEOSITE_ADS_URL: &str =
    "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-category-ads-all.srs";

/// Protocol type for a server.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Protocol {
    Vless,
    Vmess,
    Shadowsocks,
    Trojan,
    Hysteria2,
    Tuic,
    Wireguard,
}

impl Default for Protocol {
    fn default() -> Self {
        Protocol::Vless
    }
}

/// Global application settings stored in SQLite (`app_settings` table).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    /// `"proxy"` (System Proxy, no admin required) | `"tun"` (full VPN interface)
    #[serde(default = "default_connection_mode")]
    pub connection_mode: String,
    /// Local mixed SOCKS5+HTTP proxy port (default 2080)
    #[serde(default = "default_mixed_port")]
    pub mixed_port: u16,
    /// Global default routing mode: `"bypass-lan"` | `"global"` | `"bypass-ru"` | `"bypass-cn"`
    #[serde(default = "default_routing_mode")]
    pub routing_mode: String,
    /// Global DNS server list (comma-separated)
    #[serde(default = "default_dns_string")]
    pub dns_servers: String,
    /// Block ads & trackers via SagerNet geosite-category-ads-all rule-set
    #[serde(default)]
    pub ad_block: bool,
    /// Route IPv6 traffic through TUN / allow IPv6 DNS
    #[serde(default)]
    pub ipv6_enabled: bool,
    /// Strict route in TUN mode (prevents direct fallback while sing-box runs)
    #[serde(default = "default_true")]
    pub kill_switch: bool,
    /// Default TUN MTU
    #[serde(default = "default_mtu")]
    pub mtu: u16,
    /// sing-box log level: `"debug"` | `"info"` | `"warn"` | `"error"`
    #[serde(default = "default_log_level")]
    pub log_level: String,
    /// Hide main window to system tray when clicking close
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    /// Launch hidden in system tray on startup
    #[serde(default)]
    pub start_minimized: bool,
    /// Automatically connect on app startup
    #[serde(default)]
    pub auto_connect: bool,
    /// Automatically switch to a significantly faster / healthy server
    #[serde(default)]
    pub auto_switch: bool,
    /// Health & latency check interval in seconds (min 15)
    #[serde(default = "default_auto_switch_interval")]
    pub auto_switch_interval_sec: u32,
    /// Latency ceiling (ms) above which failover triggers immediately
    #[serde(default = "default_auto_switch_threshold")]
    pub auto_switch_threshold_ms: u32,
    /// Refresh subscriptions automatically on startup
    #[serde(default = "default_true")]
    pub auto_update_subs: bool,
    /// Custom bypass domains / CIDRs (newline or comma separated) -> direct
    #[serde(default)]
    pub custom_bypass_rules: String,
    /// Custom proxy domains / CIDRs (newline or comma separated) -> proxy-out
    #[serde(default)]
    pub custom_proxy_rules: String,
}

fn default_connection_mode() -> String {
    #[cfg(target_os = "android")]
    {
        "tun".to_string()
    }
    #[cfg(not(target_os = "android"))]
    {
        "proxy".to_string()
    }
}
fn default_mixed_port() -> u16 {
    DEFAULT_MIXED_PORT
}
fn default_routing_mode() -> String {
    "bypass-lan".to_string()
}
fn default_dns_string() -> String {
    DEFAULT_DNS.to_string()
}
fn default_true() -> bool {
    true
}
fn default_mtu() -> u16 {
    DEFAULT_MTU
}
fn default_log_level() -> String {
    "info".to_string()
}
fn default_auto_switch_interval() -> u32 {
    60
}
fn default_auto_switch_threshold() -> u32 {
    450
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            connection_mode: default_connection_mode(),
            mixed_port: default_mixed_port(),
            routing_mode: default_routing_mode(),
            dns_servers: default_dns_string(),
            ad_block: false,
            ipv6_enabled: false,
            kill_switch: true,
            mtu: DEFAULT_MTU,
            log_level: default_log_level(),
            minimize_to_tray: true,
            start_minimized: false,
            auto_connect: false,
            auto_switch: false,
            auto_switch_interval_sec: default_auto_switch_interval(),
            auto_switch_threshold_ms: default_auto_switch_threshold(),
            auto_update_subs: true,
            custom_bypass_rules: String::new(),
            custom_proxy_rules: String::new(),
        }
    }
}

impl AppSettings {
    pub fn normalize(&mut self) {
        self.connection_mode = match self.connection_mode.trim().to_lowercase().as_str() {
            "tun" => "tun".to_string(),
            _ => "proxy".to_string(),
        };
        if self.mixed_port < 1024 {
            self.mixed_port = DEFAULT_MIXED_PORT;
        }
        self.routing_mode = match self.routing_mode.trim().to_lowercase().as_str() {
            "global" => "global".to_string(),
            "bypass-ru" => "bypass-ru".to_string(),
            "bypass-cn" => "bypass-cn".to_string(),
            _ => "bypass-lan".to_string(),
        };
        if !(576..=9000).contains(&self.mtu) {
            self.mtu = DEFAULT_MTU;
        }
        self.log_level = match self.log_level.trim().to_lowercase().as_str() {
            "debug" => "debug".to_string(),
            "warn" => "warn".to_string(),
            "error" => "error".to_string(),
            _ => "info".to_string(),
        };
        if self.auto_switch_interval_sec < 15 {
            self.auto_switch_interval_sec = 15;
        }
        if self.auto_switch_threshold_ms < 50 {
            self.auto_switch_threshold_ms = 50;
        }
        if self.dns_servers.trim().is_empty() {
            self.dns_servers = DEFAULT_DNS.to_string();
        }
    }
}

/// Runtime options passed into `generate_singbox_config_with_options`.
#[derive(Debug, Clone)]
pub struct GenerateOptions {
    pub settings: AppSettings,
    /// Optional Clash API bind address (`127.0.0.1:<port>`) + bearer secret.
    pub clash_api: Option<(String, String)>,
    /// Absolute path for sing-box `cache.db` (needed for remote rule-sets).
    pub cache_db_path: Option<String>,
    /// On Android, sing-box runs a local mixed inbound WITHOUT `set_system_proxy`
    /// because `hev-socks5-tunnel` feeds the Android VpnService TUN into it.
    pub android_tun_bridge: bool,
    /// Optional per-server kill-switch override.
    pub kill_switch_override: Option<bool>,
}

impl Default for GenerateOptions {
    fn default() -> Self {
        Self {
            settings: AppSettings::default(),
            clash_api: None,
            cache_db_path: None,
            android_tun_bridge: false,
            kill_switch_override: None,
        }
    }
}

/// A proxy server as stored in the DB / sent from the frontend.
/// Despite the legacy struct name `VlessServer`, it holds all 7 protocol types.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VlessServer {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub uuid: String, // VLESS/VMess/TUIC UUID, Trojan/Hysteria2/SS password, or WG private key
    #[serde(default)]
    pub encryption: String, // VLESS encryption, VMess security, SS method, or TUIC password
    #[serde(default)]
    pub network: String, // tcp | ws | grpc | http | httpupgrade
    #[serde(default)]
    pub flow: String, // VLESS flow (e.g. xtls-rprx-vision)
    #[serde(default)]
    pub sni: String, // TLS SNI
    #[serde(default)]
    pub security: String, // tls | reality | none
    #[serde(default)]
    pub ws_path: String, // for ws/http/httpupgrade transport
    #[serde(default)]
    pub ws_host: String, // for ws/http/httpupgrade transport
    #[serde(default)]
    pub grpc_service_name: String, // for grpc transport
    #[serde(default)]
    pub reality_public_key: String, // for reality
    #[serde(default)]
    pub reality_short_id: String, // for reality
    #[serde(default)]
    pub mtu: u16,
    #[serde(default)]
    pub dns_servers: String, // comma-separated
    #[serde(default)]
    pub routing: String, // bypass-lan | global | bypass-ru | bypass-cn
    #[serde(default)]
    pub protocol: String, // vless | vmess | shadowsocks | trojan | hysteria2 | tuic | wireguard
    // VMess-specific
    #[serde(default)]
    pub alter_id: u16,
    // Hysteria2-specific
    #[serde(default)]
    pub obfs: String, // Hysteria2 obfs type (salamander)
    #[serde(default)]
    pub obfs_password: String,
    #[serde(default)]
    pub up_mbps: u32,
    #[serde(default)]
    pub down_mbps: u32,
    // TLS behaviour (all TLS protocols)
    #[serde(default)]
    pub tls_insecure: bool,
    #[serde(default)]
    pub alpn: String, // comma-separated ALPN list, e.g. "h2,http/1.1"
    #[serde(default)]
    pub utls_fingerprint: String, // default "chrome"
    // Hysteria2 extra
    #[serde(default)]
    pub pin_sha256: String,
    #[serde(default)]
    pub server_ports: String, // port-hopping ranges, e.g. "5000:6000"
    // Shadowsocks extra
    #[serde(default)]
    pub plugin: String,
    #[serde(default)]
    pub plugin_opts: String,
    // TUIC extra
    #[serde(default)]
    pub tuic_congestion_control: String, // bbr | cubic | new_reno
    #[serde(default)]
    pub tuic_udp_relay_mode: String, // native | quic
    // WireGuard extra
    #[serde(default)]
    pub wg_private_key: String,
    #[serde(default)]
    pub wg_public_key: String,
    #[serde(default)]
    pub wg_preshared_key: String,
    #[serde(default)]
    pub wg_local_address: String, // comma-separated CIDRs, e.g. "10.0.0.2/32"
    #[serde(default)]
    pub wg_reserved: String, // comma-separated bytes "1,2,3" or base64
    // Provenance for subscription imports (empty for manual entries)
    #[serde(default)]
    pub subscription_url: String,
    // Cached latency from last ping (ms), if measured
    #[serde(default)]
    pub last_ping_ms: Option<i64>,
    // DB-maintained fields
    #[serde(default)]
    pub is_active: bool,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub configs_count: i64,
    #[serde(default)]
    pub sessions_count: i64,
}

impl Default for VlessServer {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            address: String::new(),
            port: 0,
            uuid: String::new(),
            encryption: "none".to_string(),
            network: "tcp".to_string(),
            flow: String::new(),
            sni: String::new(),
            security: "none".to_string(),
            ws_path: String::new(),
            ws_host: String::new(),
            grpc_service_name: String::new(),
            reality_public_key: String::new(),
            reality_short_id: String::new(),
            mtu: DEFAULT_MTU,
            dns_servers: DEFAULT_DNS.to_string(),
            routing: "bypass-lan".to_string(),
            protocol: "vless".to_string(),
            alter_id: 0,
            obfs: String::new(),
            obfs_password: String::new(),
            up_mbps: 0,
            down_mbps: 0,
            tls_insecure: false,
            alpn: String::new(),
            utls_fingerprint: "chrome".to_string(),
            pin_sha256: String::new(),
            server_ports: String::new(),
            plugin: String::new(),
            plugin_opts: String::new(),
            tuic_congestion_control: "bbr".to_string(),
            tuic_udp_relay_mode: "native".to_string(),
            wg_private_key: String::new(),
            wg_public_key: String::new(),
            wg_preshared_key: String::new(),
            wg_local_address: String::new(),
            wg_reserved: String::new(),
            subscription_url: String::new(),
            last_ping_ms: None,
            is_active: false,
            created_at: String::new(),
            updated_at: String::new(),
            configs_count: 0,
            sessions_count: 0,
        }
    }
}

impl VlessServer {
    pub fn protocol(&self) -> Protocol {
        match self.protocol.to_lowercase().as_str() {
            "vmess" => Protocol::Vmess,
            "shadowsocks" | "ss" => Protocol::Shadowsocks,
            "trojan" => Protocol::Trojan,
            "hysteria2" | "hy2" => Protocol::Hysteria2,
            "tuic" => Protocol::Tuic,
            "wireguard" | "wg" => Protocol::Wireguard,
            _ => Protocol::Vless,
        }
    }

    /// Lowercase enum-like fields and repair out-of-range values.
    pub fn normalize(&mut self) {
        self.protocol = self.protocol.trim().to_lowercase();
        if self.protocol == "ss" {
            self.protocol = "shadowsocks".to_string();
        } else if self.protocol == "hy2" {
            self.protocol = "hysteria2".to_string();
        } else if self.protocol == "wg" {
            self.protocol = "wireguard".to_string();
        } else if self.protocol.is_empty() {
            self.protocol = "vless".to_string();
        }

        self.network = self.network.trim().to_lowercase();
        if self.network.is_empty() {
            self.network = "tcp".to_string();
        }
        self.security = self.security.trim().to_lowercase();
        if self.security.is_empty() {
            self.security = match self.protocol() {
                Protocol::Trojan | Protocol::Hysteria2 | Protocol::Tuic => "tls".to_string(),
                _ => "none".to_string(),
            };
        }
        // Only lowercase encryption for protocols where it is a cipher/mode name
        // (for TUIC, `encryption` stores the case-sensitive password!).
        if self.protocol() != Protocol::Tuic {
            self.encryption = self.encryption.trim().to_lowercase();
            if self.encryption.is_empty() {
                self.encryption = "none".to_string();
            }
        }
        self.routing = self.routing.trim().to_lowercase();
        if self.routing.is_empty() {
            self.routing = "bypass-lan".to_string();
        }
        if !(576..=9000).contains(&self.mtu) {
            self.mtu = DEFAULT_MTU;
        }
        if self.utls_fingerprint.trim().is_empty() {
            self.utls_fingerprint = "chrome".to_string();
        }
        if self.tuic_congestion_control.trim().is_empty() {
            self.tuic_congestion_control = "bbr".to_string();
        }
        if self.tuic_udp_relay_mode.trim().is_empty() {
            self.tuic_udp_relay_mode = "native".to_string();
        }
        if self.protocol() == Protocol::Wireguard && self.wg_private_key.is_empty() && !self.uuid.is_empty() {
            self.wg_private_key = self.uuid.clone();
        }
        if self.protocol() == Protocol::Wireguard && self.uuid.is_empty() && !self.wg_private_key.is_empty() {
            self.uuid = self.wg_private_key.clone();
        }
    }

    /// Validate a normalized server definition with user-facing errors.
    pub fn validate(&self) -> Result<(), String> {
        if self.address.trim().is_empty() {
            return Err("Server address is empty".to_string());
        }
        if self.port == 0 {
            return Err("Server port is missing or invalid".to_string());
        }
        match self.protocol() {
            Protocol::Vless | Protocol::Vmess | Protocol::Tuic => {
                if self.uuid.trim().is_empty() {
                    return Err("UUID is empty".to_string());
                }
            }
            Protocol::Trojan | Protocol::Hysteria2 => {
                if self.uuid.is_empty() {
                    return Err("Password is empty".to_string());
                }
            }
            Protocol::Shadowsocks => {
                if self.encryption == "none" || self.encryption.is_empty() {
                    return Err("Shadowsocks method (encryption) is empty".to_string());
                }
                if self.uuid.is_empty() {
                    return Err("Shadowsocks password is empty".to_string());
                }
            }
            Protocol::Wireguard => {
                let priv_key = if !self.wg_private_key.trim().is_empty() {
                    self.wg_private_key.trim()
                } else {
                    self.uuid.trim()
                };
                if priv_key.is_empty() {
                    return Err("WireGuard private key is empty".to_string());
                }
                if self.wg_public_key.trim().is_empty() {
                    return Err("WireGuard peer public key is empty".to_string());
                }
            }
        }
        if !matches!(
            self.protocol(),
            Protocol::Hysteria2 | Protocol::Tuic | Protocol::Wireguard | Protocol::Shadowsocks
        ) {
            match self.network.as_str() {
                "tcp" | "ws" | "grpc" | "http" | "h2" | "httpupgrade" => {}
                "xhttp" | "splithttp" => {
                    return Err(
                        "XHTTP transport is not supported by sing-box. Pick a server with \
                         TCP, WebSocket or gRPC transport."
                            .to_string(),
                    );
                }
                other => {
                    return Err(format!(
                        "Unsupported transport {:?}. Supported: tcp, ws, grpc, http, httpupgrade.",
                        other
                    ));
                }
            }
        }
        if self.security == "reality" {
            if !matches!(self.protocol(), Protocol::Vless | Protocol::Vmess) {
                return Err("Reality security is only supported for VLESS/VMess".to_string());
            }
            if self.reality_public_key.trim().is_empty() {
                return Err("Reality public key (pbk) is required but missing".to_string());
            }
        }
        if !self.flow.is_empty()
            && !(self.network == "tcp" && (self.security == "tls" || self.security == "reality"))
        {
            return Err(format!(
                "Flow {:?} requires TCP transport with TLS or Reality",
                self.flow
            ));
        }
        Ok(())
    }
}

/// Deterministic UUIDv5 for deduplicating imports of the same endpoint.
pub fn natural_server_id(
    protocol: &str,
    address: &str,
    port: u16,
    uuid: &str,
    network: &str,
    security: &str,
) -> String {
    let key = format!(
        "{}|{}|{}|{}|{}|{}",
        protocol.to_lowercase(),
        address.trim().to_lowercase(),
        port,
        uuid,
        network.to_lowercase(),
        security.to_lowercase()
    );
    uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_URL, key.as_bytes()).to_string()
}

/// Check if a host string is already a literal IPv4/IPv6 address.
fn is_ip_literal(host: &str) -> bool {
    let trimmed = host.trim().trim_start_matches('[').trim_end_matches(']');
    trimmed.parse::<IpAddr>().is_ok()
}

/// Parse user custom rules (newline or comma separated) into `(domains, cidrs)`.
fn parse_custom_rules(raw: &str) -> (Vec<String>, Vec<String>) {
    let mut domains = Vec::new();
    let mut cidrs = Vec::new();
    for token in raw.split(|c| c == '\n' || c == '\r' || c == ',' || c == ';') {
        let t = token.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        if t.contains('/') {
            // CIDR like 10.0.0.0/8 or 1.2.3.4/32
            if let Some((ip_part, prefix)) = t.split_once('/') {
                if ip_part.parse::<IpAddr>().is_ok() && prefix.parse::<u8>().is_ok() {
                    cidrs.push(t.to_string());
                    continue;
                }
            }
        }
        if let Ok(ip) = t.parse::<IpAddr>() {
            let suffix = if ip.is_ipv4() { "/32" } else { "/128" };
            cidrs.push(format!("{}{}", ip, suffix));
            continue;
        }
        // Strip optional protocol/path if user pasted a URL
        let cleaned = t
            .strip_prefix("https://")
            .or_else(|| t.strip_prefix("http://"))
            .unwrap_or(t)
            .split('/')
            .next()
            .unwrap_or(t)
            .trim_start_matches("*.")
            .trim_start_matches('.')
            .to_lowercase();
        if !cleaned.is_empty() && cleaned.contains('.') {
            domains.push(cleaned);
        }
    }
    (domains, cidrs)
}

/// Backwards-compatible wrapper used by unit tests (default TUN mode).
pub fn generate_singbox_config(server: &VlessServer) -> Result<Value, String> {
    let mut opts = GenerateOptions::default();
    opts.settings.connection_mode = "tun".to_string();
    opts.settings.routing_mode = if server.routing.trim().is_empty() {
        "bypass-lan".to_string()
    } else {
        server.routing.clone()
    };
    opts.settings.dns_servers = if server.dns_servers.trim().is_empty() {
        DEFAULT_DNS.to_string()
    } else {
        server.dns_servers.clone()
    };
    opts.settings.mtu = if (576..=9000).contains(&server.mtu) {
        server.mtu
    } else {
        DEFAULT_MTU
    };
    generate_singbox_config_with_options(server, &opts)
}

/// Generate a complete, validated sing-box 1.12–1.14+ JSON config.
pub fn generate_singbox_config_with_options(
    server: &VlessServer,
    opts: &GenerateOptions,
) -> Result<Value, String> {
    let mut s = server.clone();
    s.normalize();
    s.validate()?;

    let mut settings = opts.settings.clone();
    settings.normalize();

    let effective_routing = if !s.routing.trim().is_empty() && s.routing != "bypass-lan" {
        s.routing.clone()
    } else {
        settings.routing_mode.clone()
    };

    let effective_dns = if !s.dns_servers.trim().is_empty() && s.dns_servers != DEFAULT_DNS {
        s.dns_servers.clone()
    } else {
        settings.dns_servers.clone()
    };

    let effective_mtu = if (576..=9000).contains(&s.mtu) && s.mtu != DEFAULT_MTU {
        s.mtu
    } else {
        settings.mtu
    };

    // --- DNS servers (sing-box 1.12+ format) ---
    let mut dns_servers: Vec<Value> = Vec::new();
    let mut remote_tag: Option<String> = None;
    let mut local_tag: Option<String> = None;
    let mut pending_domain_resolvers: Vec<usize> = Vec::new();

    let entries: Vec<String> = if effective_dns.trim().is_empty() {
        vec!["https://1.1.1.1/dns-query".to_string(), "1.1.1.1".to_string()]
    } else {
        effective_dns
            .split(',')
            .map(|e| e.trim().to_string())
            .filter(|e| !e.is_empty())
            .collect()
    };

    for entry in &entries {
        if entry.starts_with("https://") {
            let (host, port, path) = match url::Url::parse(entry) {
                Ok(u) => (
                    u.host_str().unwrap_or("1.1.1.1").to_string(),
                    u.port_or_known_default().unwrap_or(443),
                    u.path().to_string(),
                ),
                Err(_) => {
                    let raw = entry.trim_start_matches("https://");
                    let (h, p) = split_host_port(raw.split('/').next().unwrap_or(raw), 443);
                    (h, p, "/".to_string())
                }
            };
            let idx = dns_servers
                .iter()
                .filter(|d| d["tag"].as_str().is_some_and(|t| t.starts_with("remote-dns")))
                .count();
            let tag = format!("remote-dns-{}", idx);
            let mut obj = json!({
                "type": "https",
                "tag": tag.clone(),
                "server": host,
                "server_port": port,
                "detour": "proxy-out"
            });
            if path != "/" && !path.is_empty() {
                obj["path"] = json!(path);
            }
            if !is_ip_literal(&host) {
                pending_domain_resolvers.push(dns_servers.len());
            }
            if remote_tag.is_none() {
                remote_tag = Some(tag);
            }
            dns_servers.push(obj);
        } else if let Some(rest) = entry.strip_prefix("tls://") {
            let (host, port) = split_host_port(rest, 853);
            let idx = dns_servers
                .iter()
                .filter(|d| d["tag"].as_str().is_some_and(|t| t.starts_with("remote-dns")))
                .count();
            let tag = format!("remote-dns-{}", idx);
            let obj = json!({
                "type": "tls",
                "tag": tag.clone(),
                "server": host,
                "server_port": port,
                "detour": "proxy-out"
            });
            if !is_ip_literal(&host) {
                pending_domain_resolvers.push(dns_servers.len());
            }
            if remote_tag.is_none() {
                remote_tag = Some(tag);
            }
            dns_servers.push(obj);
        } else {
            let (host, port) = split_host_port(entry, 53);
            let idx = dns_servers
                .iter()
                .filter(|d| d["tag"].as_str().is_some_and(|t| t.starts_with("local-dns")))
                .count();
            let tag = format!("local-dns-{}", idx);
            if local_tag.is_none() && is_ip_literal(&host) {
                local_tag = Some(tag.clone());
            }
            let mut obj = json!({
                "type": "udp",
                "tag": tag,
                "server": host
            });
            if port != 53 {
                obj["server_port"] = json!(port);
            }
            dns_servers.push(obj);
        }
    }

    let remote_tag = match remote_tag {
        Some(t) => t,
        None => {
            dns_servers.push(json!({
                "type": "https",
                "tag": "remote-dns-0",
                "server": "1.1.1.1",
                "server_port": 443,
                "path": "/dns-query",
                "detour": "proxy-out"
            }));
            "remote-dns-0".to_string()
        }
    };
    let local_tag = match local_tag {
        Some(t) => t,
        None => {
            let idx = dns_servers
                .iter()
                .filter(|d| d["tag"].as_str().is_some_and(|t| t.starts_with("local-dns")))
                .count();
            let tag = format!("local-dns-{}", idx);
            dns_servers.push(json!({
                "type": "udp",
                "tag": tag.clone(),
                "server": "1.1.1.1"
            }));
            tag
        }
    };

    // sing-box 1.12+: any DNS server whose `server` is a domain name needs
    // `domain_resolver` pointing to an IP-based resolver.
    for idx in pending_domain_resolvers {
        dns_servers[idx]["domain_resolver"] = json!(local_tag);
    }

    let mut dns_block = json!({
        "servers": dns_servers,
        "final": remote_tag,
    });
    if !settings.ipv6_enabled {
        dns_block["strategy"] = json!("ipv4_only");
    }

    // --- Inbounds ---
    let mut inbounds: Vec<Value> = Vec::new();
    let kill_switch = opts.kill_switch_override.unwrap_or(settings.kill_switch);

    if opts.android_tun_bridge {
        // Android: VpnService TUN -> hev-socks5-tunnel -> local sing-box mixed inbound.
        inbounds.push(json!({
            "type": "mixed",
            "tag": "mixed-in",
            "listen": "127.0.0.1",
            "listen_port": settings.mixed_port,
            "set_system_proxy": false
        }));
    } else if settings.connection_mode == "tun" {
        let tun_addrs = if settings.ipv6_enabled {
            json!(["172.19.0.1/30", "fdfe:dcba:9876::1/126"])
        } else {
            json!(["172.19.0.1/30"])
        };
        inbounds.push(json!({
            "type": "tun",
            "tag": "tun-in",
            "address": tun_addrs,
            "mtu": effective_mtu,
            "auto_route": true,
            "strict_route": kill_switch,
            "stack": "system"
        }));
        // Also expose local SOCKS5/HTTP proxy alongside TUN for apps/CLI tools.
        inbounds.push(json!({
            "type": "mixed",
            "tag": "mixed-in",
            "listen": "127.0.0.1",
            "listen_port": settings.mixed_port,
            "set_system_proxy": false
        }));
    } else {
        // System Proxy mode — works on Windows, macOS, and Linux WITHOUT Admin/root!
        inbounds.push(json!({
            "type": "mixed",
            "tag": "mixed-in",
            "listen": "127.0.0.1",
            "listen_port": settings.mixed_port,
            "set_system_proxy": true
        }));
    }

    // --- Outbounds & Endpoints (WireGuard uses endpoints in sing-box 1.12+) ---
    let mut outbounds: Vec<Value> = Vec::new();
    let mut endpoints: Vec<Value> = Vec::new();

    if s.protocol() == Protocol::Wireguard {
        endpoints.push(generate_wireguard_endpoint(&s, effective_mtu));
        outbounds.push(json!({ "type": "direct", "tag": "direct" }));
    } else {
        outbounds.push(generate_outbound(&s));
        outbounds.push(json!({ "type": "direct", "tag": "direct" }));
    }

    // --- Routing rules + remote rule-sets ---
    let mut route_rules = vec![
        json!({ "action": "sniff" }),
        json!({ "protocol": "dns", "action": "hijack-dns" }),
    ];
    let mut rule_sets: Vec<Value> = Vec::new();

    // 1. Optional Ad & Tracker blocking
    if settings.ad_block {
        route_rules.push(json!({
            "rule_set": ["geosite-ads"],
            "action": "reject"
        }));
        rule_sets.push(json!({
            "tag": "geosite-ads",
            "type": "remote",
            "format": "binary",
            "url": GEOSITE_ADS_URL,
            "download_detour": "proxy-out"
        }));
    }

    // 2. Custom user bypass rules (direct)
    let (bypass_domains, bypass_cidrs) = parse_custom_rules(&settings.custom_bypass_rules);
    if !bypass_domains.is_empty() {
        route_rules.push(json!({
            "domain_suffix": bypass_domains,
            "action": "route",
            "outbound": "direct"
        }));
    }
    if !bypass_cidrs.is_empty() {
        route_rules.push(json!({
            "ip_cidr": bypass_cidrs,
            "action": "route",
            "outbound": "direct"
        }));
    }

    // 3. Custom user force-proxy rules (proxy-out)
    let (proxy_domains, proxy_cidrs) = parse_custom_rules(&settings.custom_proxy_rules);
    if !proxy_domains.is_empty() {
        route_rules.push(json!({
            "domain_suffix": proxy_domains,
            "action": "route",
            "outbound": "proxy-out"
        }));
    }
    if !proxy_cidrs.is_empty() {
        route_rules.push(json!({
            "ip_cidr": proxy_cidrs,
            "action": "route",
            "outbound": "proxy-out"
        }));
    }

    // 4. Built-in routing mode
    match effective_routing.as_str() {
        "global" => {}
        "bypass-ru" => {
            route_rules.push(json!({ "ip_is_private": true, "action": "route", "outbound": "direct" }));
            route_rules.push(json!({
                "rule_set": ["geoip-ru", "geosite-ru"],
                "action": "route",
                "outbound": "direct"
            }));
            rule_sets.push(json!({
                "tag": "geoip-ru",
                "type": "remote",
                "format": "binary",
                "url": GEOIP_RU_URL,
                "download_detour": "proxy-out"
            }));
            rule_sets.push(json!({
                "tag": "geosite-ru",
                "type": "remote",
                "format": "binary",
                "url": GEOSITE_RU_URL,
                "download_detour": "proxy-out"
            }));
        }
        "bypass-cn" => {
            route_rules.push(json!({ "ip_is_private": true, "action": "route", "outbound": "direct" }));
            route_rules.push(json!({
                "rule_set": ["geoip-cn", "geosite-cn"],
                "action": "route",
                "outbound": "direct"
            }));
            rule_sets.push(json!({
                "tag": "geoip-cn",
                "type": "remote",
                "format": "binary",
                "url": GEOIP_CN_URL,
                "download_detour": "proxy-out"
            }));
            rule_sets.push(json!({
                "tag": "geosite-cn",
                "type": "remote",
                "format": "binary",
                "url": GEOSITE_CN_URL,
                "download_detour": "proxy-out"
            }));
        }
        _ => {
            route_rules.push(json!({ "ip_is_private": true, "action": "route", "outbound": "direct" }));
        }
    }

    let mut route_block = json!({
        "rules": route_rules,
        "final": "proxy-out",
        "auto_detect_interface": true,
        "default_domain_resolver": local_tag
    });
    if !rule_sets.is_empty() {
        route_block["rule_set"] = json!(rule_sets);
    }

    let mut config = json!({
        "log": { "level": settings.log_level, "timestamp": true },
        "dns": dns_block,
        "inbounds": inbounds,
        "outbounds": outbounds,
        "route": route_block
    });

    if !endpoints.is_empty() {
        config["endpoints"] = json!(endpoints);
    }

    // --- Experimental: cache_file + Clash API ---
    let mut experimental = serde_json::Map::new();
    if !rule_sets.is_empty() || opts.cache_db_path.is_some() {
        let mut cache_file = json!({ "enabled": true });
        if let Some(path) = &opts.cache_db_path {
            cache_file["path"] = json!(path);
        }
        experimental.insert("cache_file".to_string(), cache_file);
    }
    if let Some((addr, secret)) = &opts.clash_api {
        experimental.insert(
            "clash_api".to_string(),
            json!({
                "external_controller": addr,
                "secret": secret
            }),
        );
    }
    if !experimental.is_empty() {
        config["experimental"] = Value::Object(experimental);
    }

    Ok(config)
}

/// Generate the proxy outbound JSON for non-WireGuard protocols.
fn generate_outbound(server: &VlessServer) -> Value {
    let mut out = match server.protocol() {
        Protocol::Vless => generate_vless_outbound(server),
        Protocol::Vmess => generate_vmess_outbound(server),
        Protocol::Shadowsocks => generate_ss_outbound(server),
        Protocol::Trojan => generate_trojan_outbound(server),
        Protocol::Hysteria2 => generate_hysteria2_outbound(server),
        Protocol::Tuic => generate_tuic_outbound(server),
        Protocol::Wireguard => unreachable!("WireGuard is generated as an endpoint"),
    };
    out["tag"] = json!("proxy-out");
    out
}

fn sni_or_address(server: &VlessServer) -> String {
    if server.sni.trim().is_empty() {
        server.address.clone()
    } else {
        server.sni.clone()
    }
}

/// Build a sing-box `tls` object honouring insecure/alpn/uTLS settings.
fn tls_block(server: &VlessServer, include_reality: bool, include_utls: bool) -> Value {
    let mut tls = json!({
        "enabled": true,
        "server_name": sni_or_address(server),
    });
    if server.tls_insecure {
        tls["insecure"] = json!(true);
    }
    if !server.alpn.trim().is_empty() {
        let alpn: Vec<&str> = server
            .alpn
            .split(',')
            .map(|a| a.trim())
            .filter(|a| !a.is_empty())
            .collect();
        if !alpn.is_empty() {
            tls["alpn"] = json!(alpn);
        }
    }
    if include_reality && server.security == "reality" {
        tls["reality"] = json!({
            "enabled": true,
            "public_key": server.reality_public_key,
            "short_id": server.reality_short_id,
        });
    }
    if include_utls {
        let fingerprint = if server.utls_fingerprint.trim().is_empty() {
            "chrome"
        } else {
            server.utls_fingerprint.trim()
        };
        tls["utls"] = json!({ "enabled": true, "fingerprint": fingerprint });
    }
    tls
}

fn generate_vless_outbound(server: &VlessServer) -> Value {
    let mut out = json!({
        "type": "vless",
        "server": server.address,
        "server_port": server.port,
        "uuid": server.uuid,
    });
    if !server.flow.is_empty() {
        out["flow"] = json!(server.flow);
    }
    add_tls_and_transport(&mut out, server);
    out
}

fn generate_vmess_outbound(server: &VlessServer) -> Value {
    let mut out = json!({
        "type": "vmess",
        "server": server.address,
        "server_port": server.port,
        "uuid": server.uuid,
        "security": if server.encryption.is_empty() || server.encryption == "none" {
            "auto".to_string()
        } else {
            server.encryption.clone()
        },
        "alter_id": server.alter_id,
    });
    add_tls_and_transport(&mut out, server);
    out
}

fn generate_ss_outbound(server: &VlessServer) -> Value {
    let mut out = json!({
        "type": "shadowsocks",
        "server": server.address,
        "server_port": server.port,
        "method": if server.encryption.is_empty() { "aes-256-gcm".to_string() } else { server.encryption.clone() },
        "password": server.uuid,
    });
    if !server.plugin.trim().is_empty() {
        out["plugin"] = json!(server.plugin);
    }
    if !server.plugin_opts.trim().is_empty() {
        out["plugin_opts"] = json!(server.plugin_opts);
    }
    out
}

fn generate_trojan_outbound(server: &VlessServer) -> Value {
    let mut out = json!({
        "type": "trojan",
        "server": server.address,
        "server_port": server.port,
        "password": server.uuid,
    });
    out["tls"] = tls_block(server, false, true);
    add_transport(&mut out, server);
    out
}

fn hy2_server_ports(server: &VlessServer) -> Vec<String> {
    server
        .server_ports
        .split(',')
        .map(|e| e.trim())
        .filter(|e| !e.is_empty())
        .map(|e| match e.split_once('-') {
            Some((a, b))
                if !a.trim().is_empty()
                    && !b.trim().is_empty()
                    && a.trim().chars().all(|c| c.is_ascii_digit())
                    && b.trim().chars().all(|c| c.is_ascii_digit()) =>
            {
                format!("{}:{}", a.trim(), b.trim())
            }
            _ => e.to_string(),
        })
        .collect()
}

fn generate_hysteria2_outbound(server: &VlessServer) -> Value {
    let ports = hy2_server_ports(server);
    let first_port = ports
        .first()
        .and_then(|e| e.split(':').next())
        .and_then(|p| p.parse::<u16>().ok())
        .unwrap_or(server.port);

    let tls = tls_block(server, false, false);
    let mut out = json!({
        "type": "hysteria2",
        "server": server.address,
        "server_port": first_port,
        "password": server.uuid,
        "tls": tls,
    });
    if !ports.is_empty() {
        out["server_ports"] = json!(ports);
    }
    if !server.obfs.is_empty() {
        out["obfs"] = json!({
            "type": &server.obfs,
            "password": &server.obfs_password
        });
    }
    if server.up_mbps > 0 {
        out["up_mbps"] = json!(server.up_mbps);
    }
    if server.down_mbps > 0 {
        out["down_mbps"] = json!(server.down_mbps);
    }
    out
}

fn generate_tuic_outbound(server: &VlessServer) -> Value {
    let cc = match server.tuic_congestion_control.trim().to_lowercase().as_str() {
        "cubic" => "cubic",
        "new_reno" => "new_reno",
        _ => "bbr",
    };
    let udp_mode = match server.tuic_udp_relay_mode.trim().to_lowercase().as_str() {
        "quic" => "quic",
        _ => "native",
    };
    let mut tls = tls_block(server, false, false);
    if tls.get("alpn").is_none() {
        tls["alpn"] = json!(["h3"]);
    }
    let mut out = json!({
        "type": "tuic",
        "server": server.address,
        "server_port": server.port,
        "uuid": server.uuid,
        "congestion_control": cc,
        "udp_relay_mode": udp_mode,
        "tls": tls
    });
    if !server.encryption.is_empty() && server.encryption != "none" {
        out["password"] = json!(server.encryption);
    }
    out
}

fn parse_wg_reserved(raw: &str) -> Option<Vec<u8>> {
    let t = raw.trim();
    if t.is_empty() {
        return None;
    }
    if t.contains(',') {
        let bytes: Result<Vec<u8>, _> = t.split(',').map(|p| p.trim().parse::<u8>()).collect();
        if let Ok(b) = bytes {
            if b.len() == 3 {
                return Some(b);
            }
        }
    }
    if let Ok(decoded) = b64_decode_flexible(t) {
        if decoded.len() == 3 {
            return Some(decoded);
        }
    }
    None
}

fn generate_wireguard_endpoint(server: &VlessServer, mtu: u16) -> Value {
    let private_key = if !server.wg_private_key.trim().is_empty() {
        server.wg_private_key.trim()
    } else {
        server.uuid.trim()
    };
    let addresses: Vec<String> = server
        .wg_local_address
        .split(',')
        .map(|a| a.trim().to_string())
        .filter(|a| !a.is_empty())
        .map(|a| {
            if a.contains('/') {
                a
            } else if a.contains(':') {
                format!("{}/128", a)
            } else {
                format!("{}/32", a)
            }
        })
        .collect();
    let addresses = if addresses.is_empty() {
        vec!["10.0.0.2/32".to_string()]
    } else {
        addresses
    };

    let mut peer = json!({
        "address": server.address,
        "port": server.port,
        "public_key": server.wg_public_key.trim(),
        "allowed_ips": ["0.0.0.0/0", "::/0"],
        "persistent_keepalive_interval": 25
    });
    if !server.wg_preshared_key.trim().is_empty() {
        peer["pre_shared_key"] = json!(server.wg_preshared_key.trim());
    }
    if let Some(res) = parse_wg_reserved(&server.wg_reserved) {
        peer["reserved"] = json!(res);
    }

    json!({
        "type": "wireguard",
        "tag": "proxy-out",
        "system": false,
        "mtu": mtu.min(1420),
        "address": addresses,
        "private_key": private_key,
        "peers": [peer]
    })
}

fn add_tls_and_transport(out: &mut Value, server: &VlessServer) {
    if server.security == "tls" || server.security == "reality" {
        out["tls"] = tls_block(server, true, true);
    }
    add_transport(out, server);
}

fn add_transport(out: &mut Value, server: &VlessServer) {
    let net = server.network.to_lowercase();
    match net.as_str() {
        "ws" => {
            out["transport"] = json!({
                "type": "ws",
                "path": if server.ws_path.is_empty() { "/".to_string() } else { server.ws_path.clone() },
                "headers": if server.ws_host.is_empty() {
                    json!({})
                } else {
                    json!({ "Host": server.ws_host.clone() })
                }
            });
        }
        "grpc" => {
            out["transport"] = json!({
                "type": "grpc",
                "service_name": server.grpc_service_name
            });
        }
        "http" | "h2" => {
            out["transport"] = json!({
                "type": "http",
                "path": if server.ws_path.is_empty() { "/".to_string() } else { server.ws_path.clone() },
                "host": if server.ws_host.is_empty() { vec![server.address.clone()] } else { vec![server.ws_host.clone()] }
            });
        }
        "httpupgrade" => {
            out["transport"] = json!({
                "type": "httpupgrade",
                "path": if server.ws_path.is_empty() { "/".to_string() } else { server.ws_path.clone() },
                "headers": if server.ws_host.is_empty() {
                    json!({})
                } else {
                    json!({ "Host": server.ws_host.clone() })
                }
            });
        }
        _ => {}
    }
}

// ===========================================================================
// Shared parsing helpers
// ===========================================================================

/// Base64-decode tolerating whitespace, missing padding and URL-safe alphabet.
pub fn b64_decode_flexible(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: String = input.chars().filter(|c| !c.is_whitespace()).collect();
    let rem = cleaned.len() % 4;
    let padded = if rem > 0 {
        format!("{}{}", cleaned, "=".repeat(4 - rem))
    } else {
        cleaned
    };
    base64::engine::general_purpose::STANDARD
        .decode(&padded)
        .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(&padded))
        .map_err(|e| format!("Invalid base64: {}", e))
}

/// "1" | "true" | "yes" (case-insensitive) -> true.
pub fn parse_bool_str(s: &str) -> bool {
    matches!(s.trim().to_lowercase().as_str(), "1" | "true" | "yes")
}

/// Split "host" / "host:port" / "[ipv6]:port" into (host, port).
pub fn split_host_port(s: &str, default_port: u16) -> (String, u16) {
    if let Some(rest) = s.strip_prefix('[') {
        if let Some(end) = rest.find(']') {
            let host = rest[..end].to_string();
            let port = rest[end + 1..]
                .strip_prefix(':')
                .and_then(|p| p.parse::<u16>().ok())
                .unwrap_or(default_port);
            return (host, port);
        }
    }
    match s.rsplit_once(':') {
        Some((h, p)) if !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()) => {
            (h.to_string(), p.parse().unwrap_or(default_port))
        }
        _ => (s.to_string(), default_port),
    }
}

fn percent_decode(s: &str) -> String {
    percent_encoding::percent_decode_str(s)
        .decode_utf8_lossy()
        .to_string()
}

fn percent_encode_component(s: &str) -> String {
    percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC).to_string()
}

fn query(url: &url::Url, key: &str, default: &str) -> String {
    url.query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.to_string())
        .unwrap_or_else(|| default.to_string())
}

fn query_any(url: &url::Url, keys: &[&str], default: &str) -> String {
    for k in keys {
        let v = query(url, k, "");
        if !v.is_empty() {
            return v;
        }
    }
    default.to_string()
}

fn query_bool(url: &url::Url, keys: &[&str]) -> bool {
    keys.iter().any(|k| parse_bool_str(&query(url, k, "")))
}

pub fn clamp_port(v: &serde_json::Value, default: u16) -> u16 {
    let n = v
        .as_u64()
        .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()));
    match n {
        Some(n) if (1..=65535).contains(&n) => n as u16,
        _ => default,
    }
}

/// Returns true if a line starts with any supported proxy URI scheme.
pub fn is_supported_proxy_uri(line: &str) -> bool {
    let lower = line.trim().to_lowercase();
    lower.starts_with("vless://")
        || lower.starts_with("vmess://")
        || lower.starts_with("ss://")
        || lower.starts_with("trojan://")
        || lower.starts_with("hysteria2://")
        || lower.starts_with("hy2://")
        || lower.starts_with("tuic://")
        || lower.starts_with("wireguard://")
        || lower.starts_with("wg://")
}

// ===========================================================================
// URI parsers for all 7 protocols
// ===========================================================================

pub fn parse_proxy_uri(uri: &str) -> Result<VlessServer, String> {
    let uri = uri.trim();
    let lower = uri.to_lowercase();
    if lower.starts_with("vless://") {
        parse_vless_uri(uri)
    } else if lower.starts_with("vmess://") {
        parse_vmess_uri(uri)
    } else if lower.starts_with("ss://") {
        parse_ss_uri(uri)
    } else if lower.starts_with("trojan://") {
        parse_trojan_uri(uri)
    } else if lower.starts_with("hysteria2://") || lower.starts_with("hy2://") {
        parse_hysteria2_uri(uri)
    } else if lower.starts_with("tuic://") {
        parse_tuic_uri(uri)
    } else if lower.starts_with("wireguard://") || lower.starts_with("wg://") {
        parse_wireguard_uri(uri)
    } else {
        Err(format!(
            "Unsupported protocol URI: {}",
            uri.chars().take(24).collect::<String>()
        ))
    }
}

pub fn parse_vless_uri(uri: &str) -> Result<VlessServer, String> {
    let url = url::Url::parse(uri).map_err(|e| format!("Invalid URI: {}", e))?;
    let uuid = percent_decode(url.username());
    if uuid.is_empty() {
        return Err("Missing UUID".to_string());
    }
    let host = url.host_str().ok_or("Missing host")?;
    let port = url.port().unwrap_or(443);

    let name = url
        .fragment()
        .map(percent_decode)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("{}:{}", host, port));

    let network = query(&url, "type", "tcp").to_lowercase();
    let security = query(&url, "security", "none").to_lowercase();

    let mut server = VlessServer {
        name,
        address: host.to_string(),
        port,
        uuid: uuid.clone(),
        encryption: query(&url, "encryption", "none"),
        network,
        flow: query(&url, "flow", ""),
        sni: query(&url, "sni", ""),
        security,
        ws_path: query(&url, "path", ""),
        ws_host: query(&url, "host", ""),
        grpc_service_name: query_any(&url, &["serviceName", "authority"], ""),
        reality_public_key: query(&url, "pbk", ""),
        reality_short_id: query(&url, "sid", ""),
        tls_insecure: query_bool(&url, &["allowInsecure", "allowinsecure", "insecure"]),
        alpn: query(&url, "alpn", ""),
        utls_fingerprint: query_any(&url, &["fp", "fingerprint"], ""),
        protocol: "vless".to_string(),
        ..Default::default()
    };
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

pub fn parse_vmess_uri(uri: &str) -> Result<VlessServer, String> {
    let b64 = uri
        .splitn(2, "://")
        .nth(1)
        .ok_or("Invalid VMess URI")?
        .trim();
    let decoded = b64_decode_flexible(b64)?;
    let json_str = String::from_utf8(decoded).map_err(|e| format!("Invalid VMess UTF-8: {}", e))?;
    let vmess: serde_json::Value =
        serde_json::from_str(&json_str).map_err(|e| format!("Invalid VMess JSON: {}", e))?;

    let address = vmess.get("add").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let port = vmess.get("port").map(|v| clamp_port(v, 443)).unwrap_or(443);
    let uuid = vmess.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let alter_id = vmess
        .get("aid")
        .and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
        .unwrap_or(0)
        .min(u16::MAX as u64) as u16;
    let network = vmess
        .get("net")
        .and_then(|v| v.as_str())
        .unwrap_or("tcp")
        .to_lowercase();
    let tls_security = vmess.get("tls").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let sni = vmess.get("sni").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let ws_host = match vmess.get("host") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(a)) => a
            .first()
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        _ => String::new(),
    };
    let ws_path = vmess.get("path").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let name = vmess.get("ps").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let encryption = vmess
        .get("scy")
        .and_then(|v| v.as_str())
        .unwrap_or("auto")
        .to_string();
    let (ws_path, grpc_service_name) = if network == "grpc" {
        (String::new(), ws_path)
    } else {
        (ws_path, String::new())
    };
    let tls_insecure = vmess
        .get("allowInsecure")
        .map(|v| {
            v.as_bool()
                .unwrap_or_else(|| v.as_str().is_some_and(parse_bool_str))
        })
        .unwrap_or(false);
    let utls_fingerprint = vmess
        .get("fp")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let alpn = vmess
        .get("alpn")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    if address.is_empty() || uuid.is_empty() {
        return Err("Missing address or UUID in VMess config".to_string());
    }

    let security = if tls_security.to_lowercase() == "tls" {
        "tls".to_string()
    } else {
        "none".to_string()
    };

    let mut server = VlessServer {
        name: if name.is_empty() {
            format!("{}:{}", address, port)
        } else {
            name
        },
        address,
        port,
        uuid: uuid.clone(),
        encryption,
        network,
        sni,
        security,
        ws_path,
        ws_host,
        grpc_service_name,
        tls_insecure,
        alpn,
        utls_fingerprint,
        protocol: "vmess".to_string(),
        alter_id,
        ..Default::default()
    };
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

pub fn parse_ss_uri(uri: &str) -> Result<VlessServer, String> {
    let after_scheme = uri.splitn(2, "://").nth(1).ok_or("Invalid ss:// URI")?;

    let (main, name) = match after_scheme.find('#') {
        Some(pos) => (&after_scheme[..pos], percent_decode(&after_scheme[pos + 1..])),
        None => (after_scheme, String::new()),
    };

    let (main_noq, query_str) = match main.find('?') {
        Some(pos) => (&main[..pos], &main[pos + 1..]),
        None => (main, ""),
    };

    let mut params = std::collections::HashMap::new();
    for pair in query_str.split('&').filter(|p| !p.is_empty()) {
        if let Some(eq) = pair.find('=') {
            params.insert(percent_decode(&pair[..eq]), percent_decode(&pair[eq + 1..]));
        }
    }
    let (plugin, plugin_opts) = match params.get("plugin") {
        Some(raw) if !raw.trim().is_empty() => {
            let mut parts = raw.split(';');
            let pname = parts.next().unwrap_or("").trim().to_string();
            let prest: Vec<&str> = parts.collect();
            let popts = if prest.is_empty() {
                params.get("plugin-opts").cloned().unwrap_or_default()
            } else {
                prest.join(";")
            };
            (pname, popts)
        }
        _ => (String::new(), String::new()),
    };

    let (method, password, host, port) = if !main_noq.contains('@') {
        let decoded = b64_decode_flexible(main_noq)?;
        let s = String::from_utf8(decoded).map_err(|e| format!("Invalid SS UTF-8: {}", e))?;
        let (userinfo, host_port) = s.rsplit_once('@').ok_or("Missing @ in decoded ss:// URI")?;
        let (m, p) = userinfo.split_once(':').unwrap_or(("aes-256-gcm", ""));
        let (h, pt) = split_host_port(host_port, 443);
        (m.to_string(), p.to_string(), h, pt)
    } else {
        let (userinfo, host_port) = main_noq.rsplit_once('@').ok_or("Missing @ in ss:// URI")?;
        let (m, p) = if userinfo.contains(':') {
            let (m, p) = userinfo.split_once(':').unwrap_or(("aes-256-gcm", ""));
            (percent_decode(m), percent_decode(p))
        } else {
            let decoded = b64_decode_flexible(userinfo)?;
            let s = String::from_utf8(decoded).map_err(|e| format!("Invalid SS UTF-8: {}", e))?;
            let (m, p) = s.split_once(':').unwrap_or(("aes-256-gcm", ""));
            (m.to_string(), p.to_string())
        };
        let (h, pt) = split_host_port(host_port, 443);
        (m, p, h, pt)
    };

    if host.is_empty() {
        return Err("Missing host in ss:// URI".to_string());
    }
    let mut server = VlessServer {
        name: if name.trim().is_empty() {
            format!("{}:{}", host, port)
        } else {
            name
        },
        address: host,
        port,
        uuid: password.clone(),
        encryption: method,
        plugin,
        plugin_opts,
        protocol: "shadowsocks".to_string(),
        ..Default::default()
    };
    server.id = natural_server_id(
        &server.protocol,
        &server.address,
        server.port,
        &password,
        &server.network,
        &server.security,
    );
    Ok(server)
}

pub fn parse_trojan_uri(uri: &str) -> Result<VlessServer, String> {
    let url = url::Url::parse(uri).map_err(|e| format!("Invalid URI: {}", e))?;
    let password = percent_decode(url.username());
    if password.is_empty() {
        return Err("Missing password".to_string());
    }
    let host = url.host_str().ok_or("Missing host")?;
    let port = url.port().unwrap_or(443);

    let name = url
        .fragment()
        .map(percent_decode)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("{}:{}", host, port));

    let network = query(&url, "type", "tcp").to_lowercase();

    let mut server = VlessServer {
        name,
        address: host.to_string(),
        port,
        uuid: password.clone(),
        network,
        sni: query(&url, "sni", ""),
        security: "tls".to_string(),
        ws_path: query(&url, "path", ""),
        ws_host: query(&url, "host", ""),
        grpc_service_name: query_any(&url, &["serviceName", "authority"], ""),
        tls_insecure: query_bool(&url, &["allowInsecure", "allowinsecure", "insecure"]),
        alpn: query(&url, "alpn", ""),
        utls_fingerprint: query_any(&url, &["fp", "fingerprint"], ""),
        protocol: "trojan".to_string(),
        ..Default::default()
    };
    server.id = natural_server_id(
        &server.protocol,
        &server.address,
        server.port,
        &password,
        &server.network,
        &server.security,
    );
    Ok(server)
}

pub fn parse_hysteria2_uri(uri: &str) -> Result<VlessServer, String> {
    let lower = uri.to_lowercase();
    let rest = if let Some(r) = lower.find("://") {
        &uri[r + 3..]
    } else {
        return Err("Invalid hysteria2 URI".to_string());
    };

    let (main, fragment) = match rest.find('#') {
        Some(pos) => (&rest[..pos], Some(&rest[pos + 1..])),
        None => (rest, None),
    };
    let (authority, query_str) = match main.find('?') {
        Some(pos) => (&main[..pos], &main[pos + 1..]),
        None => (main, ""),
    };
    let (auth, host_port) = match authority.rfind('@') {
        Some(pos) => (&authority[..pos], &authority[pos + 1..]),
        None => return Err("Missing @ in hysteria2 URI".to_string()),
    };
    if auth.is_empty() {
        return Err("Missing auth password".to_string());
    }
    let auth_decoded = percent_decode(auth);

    let mut params = std::collections::HashMap::new();
    for pair in query_str.split('&').filter(|p| !p.is_empty()) {
        if let Some(eq) = pair.find('=') {
            params.insert(percent_decode(&pair[..eq]), percent_decode(&pair[eq + 1..]));
        }
    }
    let get_param = |keys: &[&str]| -> String {
        keys.iter().find_map(|k| params.get(*k)).cloned().unwrap_or_default()
    };

    let insecure_str = get_param(&["insecure", "allowInsecure", "allowinsecure"]);
    let tls_insecure = parse_bool_str(&insecure_str);

    let (host, port_str_raw) = if host_port.starts_with('[') {
        let (h, p) = split_host_port(host_port, 443);
        (h, p.to_string())
    } else {
        match host_port.rfind(':') {
            Some(pos) => (host_port[..pos].to_string(), host_port[pos + 1..].to_string()),
            None => (host_port.to_string(), "443".to_string()),
        }
    };
    if host.is_empty() {
        return Err("Missing host".to_string());
    }

    let entries: Vec<String> = port_str_raw
        .split(',')
        .map(|e| e.trim())
        .filter(|e| !e.is_empty())
        .map(|e| match e.split_once('-') {
            Some((a, b))
                if !a.is_empty()
                    && !b.is_empty()
                    && a.chars().all(|c| c.is_ascii_digit())
                    && b.chars().all(|c| c.is_ascii_digit()) =>
            {
                format!("{}:{}", a, b)
            }
            _ => e.to_string(),
        })
        .collect();
    let port: u16 = entries
        .first()
        .and_then(|e| e.split(':').next())
        .and_then(|p| p.parse::<u16>().ok())
        .unwrap_or(443);
    let server_ports = if port_str_raw.contains(',') || port_str_raw.contains('-') {
        entries.join(",")
    } else {
        String::new()
    };

    let name = fragment
        .map(percent_decode)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("{}:{}", host, port_str_raw));

    let mut server = VlessServer {
        name,
        address: host,
        port,
        uuid: auth_decoded.clone(),
        sni: get_param(&["sni"]),
        security: "tls".to_string(),
        obfs: get_param(&["obfs"]),
        obfs_password: get_param(&["obfs-password"]),
        up_mbps: get_param(&["up", "upmbps"]).parse().unwrap_or(0),
        down_mbps: get_param(&["down", "downmbps"]).parse().unwrap_or(0),
        tls_insecure,
        alpn: get_param(&["alpn"]),
        pin_sha256: get_param(&["pinSHA256"]),
        server_ports,
        protocol: "hysteria2".to_string(),
        ..Default::default()
    };
    server.id = natural_server_id(
        &server.protocol,
        &server.address,
        server.port,
        &auth_decoded,
        &server.network,
        &server.security,
    );
    Ok(server)
}

/// Parse `tuic://uuid:password@host:port?congestion_control=bbr&alpn=h3&sni=...#name`
pub fn parse_tuic_uri(uri: &str) -> Result<VlessServer, String> {
    let url = url::Url::parse(uri).map_err(|e| format!("Invalid TUIC URI: {}", e))?;
    let uuid = percent_decode(url.username());
    let password = url.password().map(percent_decode).unwrap_or_default();
    if uuid.is_empty() {
        return Err("Missing UUID in TUIC URI".to_string());
    }
    let host = url.host_str().ok_or("Missing host in TUIC URI")?;
    let port = url.port().unwrap_or(443);
    let name = url
        .fragment()
        .map(percent_decode)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("{}:{}", host, port));

    let mut server = VlessServer {
        name,
        address: host.to_string(),
        port,
        uuid: uuid.clone(),
        encryption: password,
        security: "tls".to_string(),
        sni: query(&url, "sni", ""),
        alpn: query(&url, "alpn", "h3"),
        tls_insecure: query_bool(&url, &["allow_insecure", "allowInsecure", "insecure"]),
        tuic_congestion_control: query_any(&url, &["congestion_control", "cc"], "bbr"),
        tuic_udp_relay_mode: query(&url, "udp_relay_mode", "native"),
        protocol: "tuic".to_string(),
        ..Default::default()
    };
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

/// Parse `wireguard://private_key@host:port?publickey=...&address=...&reserved=...&mtu=...#name`
pub fn parse_wireguard_uri(uri: &str) -> Result<VlessServer, String> {
    let normalized = if uri.to_lowercase().starts_with("wg://") {
        format!("wireguard://{}", &uri[5..])
    } else {
        uri.to_string()
    };
    let url = url::Url::parse(&normalized).map_err(|e| format!("Invalid WireGuard URI: {}", e))?;
    let private_key = percent_decode(url.username());
    if private_key.is_empty() {
        return Err("Missing private key in WireGuard URI".to_string());
    }
    let host = url.host_str().ok_or("Missing host in WireGuard URI")?;
    let port = url.port().unwrap_or(51820);
    let public_key = query_any(&url, &["publickey", "public_key", "peer_public_key", "pbk"], "");
    if public_key.is_empty() {
        return Err("Missing peer public key in WireGuard URI".to_string());
    }
    let name = url
        .fragment()
        .map(percent_decode)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("{}:{}", host, port));
    let mtu = query(&url, "mtu", "1420").parse::<u16>().unwrap_or(1420);

    let mut server = VlessServer {
        name,
        address: host.to_string(),
        port,
        uuid: private_key.clone(),
        wg_private_key: private_key.clone(),
        wg_public_key: public_key,
        wg_preshared_key: query_any(&url, &["presharedkey", "preshared_key", "psk"], ""),
        wg_local_address: query_any(&url, &["address", "ip"], "10.0.0.2/32"),
        wg_reserved: query(&url, "reserved", ""),
        mtu,
        protocol: "wireguard".to_string(),
        ..Default::default()
    };
    server.id = natural_server_id(
        &server.protocol,
        &server.address,
        server.port,
        &private_key,
        &server.network,
        &server.security,
    );
    Ok(server)
}

// ===========================================================================
// URI exporter (for Share / Copy URI / QR Code)
// ===========================================================================

fn format_host_port(host: &str, port: u16) -> String {
    if host.contains(':') && !host.starts_with('[') {
        format!("[{}]:{}", host, port)
    } else {
        format!("{}:{}", host, port)
    }
}

/// Export a stored server back into a standard shareable proxy URI.
pub fn export_proxy_uri(server: &VlessServer) -> Result<String, String> {
    let mut s = server.clone();
    s.normalize();
    s.validate()?;

    let frag = percent_encode_component(&s.name);
    let hp = format_host_port(&s.address, s.port);

    match s.protocol() {
        Protocol::Vless => {
            let mut qs: Vec<(String, String)> = Vec::new();
            qs.push(("encryption".into(), if s.encryption.is_empty() { "none".into() } else { s.encryption.clone() }));
            qs.push(("type".into(), s.network.clone()));
            qs.push(("security".into(), s.security.clone()));
            if !s.flow.is_empty() { qs.push(("flow".into(), s.flow.clone())); }
            if !s.sni.is_empty() { qs.push(("sni".into(), s.sni.clone())); }
            if !s.utls_fingerprint.is_empty() && s.security != "none" {
                qs.push(("fp".into(), s.utls_fingerprint.clone()));
            }
            if !s.alpn.is_empty() { qs.push(("alpn".into(), s.alpn.clone())); }
            if s.tls_insecure { qs.push(("allowInsecure".into(), "1".into())); }
            if s.security == "reality" {
                if !s.reality_public_key.is_empty() { qs.push(("pbk".into(), s.reality_public_key.clone())); }
                if !s.reality_short_id.is_empty() { qs.push(("sid".into(), s.reality_short_id.clone())); }
            }
            if !s.ws_path.is_empty() { qs.push(("path".into(), s.ws_path.clone())); }
            if !s.ws_host.is_empty() { qs.push(("host".into(), s.ws_host.clone())); }
            if !s.grpc_service_name.is_empty() { qs.push(("serviceName".into(), s.grpc_service_name.clone())); }
            let query_str: String = url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs(qs)
                .finish();
            Ok(format!("vless://{}@{}?{}#{}", percent_encode_component(&s.uuid), hp, query_str, frag))
        }
        Protocol::Vmess => {
            let obj = json!({
                "v": "2",
                "ps": s.name,
                "add": s.address,
                "port": s.port,
                "id": s.uuid,
                "aid": s.alter_id,
                "scy": if s.encryption.is_empty() { "auto" } else { &s.encryption },
                "net": s.network,
                "type": "none",
                "host": s.ws_host,
                "path": if s.network == "grpc" { &s.grpc_service_name } else { &s.ws_path },
                "tls": if s.security == "tls" { "tls" } else { "" },
                "sni": s.sni,
                "alpn": s.alpn,
                "fp": s.utls_fingerprint,
                "allowInsecure": s.tls_insecure,
            });
            let encoded = base64::engine::general_purpose::STANDARD.encode(obj.to_string());
            Ok(format!("vmess://{}", encoded))
        }
        Protocol::Shadowsocks => {
            let userinfo = base64::engine::general_purpose::URL_SAFE_NO_PAD
                .encode(format!("{}:{}", s.encryption, s.uuid));
            let mut uri = format!("ss://{}@{}", userinfo, hp);
            if !s.plugin.is_empty() {
                let raw_plugin = if s.plugin_opts.is_empty() {
                    s.plugin.clone()
                } else {
                    format!("{};{}", s.plugin, s.plugin_opts)
                };
                uri.push_str(&format!("?plugin={}", percent_encode_component(&raw_plugin)));
            }
            uri.push_str(&format!("#{}", frag));
            Ok(uri)
        }
        Protocol::Trojan => {
            let mut qs: Vec<(String, String)> = Vec::new();
            qs.push(("type".into(), s.network.clone()));
            if !s.sni.is_empty() { qs.push(("sni".into(), s.sni.clone())); }
            if !s.alpn.is_empty() { qs.push(("alpn".into(), s.alpn.clone())); }
            if !s.utls_fingerprint.is_empty() { qs.push(("fp".into(), s.utls_fingerprint.clone())); }
            if s.tls_insecure { qs.push(("allowInsecure".into(), "1".into())); }
            if !s.ws_path.is_empty() { qs.push(("path".into(), s.ws_path.clone())); }
            if !s.ws_host.is_empty() { qs.push(("host".into(), s.ws_host.clone())); }
            if !s.grpc_service_name.is_empty() { qs.push(("serviceName".into(), s.grpc_service_name.clone())); }
            let query_str: String = url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs(qs)
                .finish();
            Ok(format!("trojan://{}@{}?{}#{}", percent_encode_component(&s.uuid), hp, query_str, frag))
        }
        Protocol::Hysteria2 => {
            let mut qs: Vec<(String, String)> = Vec::new();
            if !s.sni.is_empty() { qs.push(("sni".into(), s.sni.clone())); }
            if s.tls_insecure { qs.push(("insecure".into(), "1".into())); }
            if !s.obfs.is_empty() {
                qs.push(("obfs".into(), s.obfs.clone()));
                if !s.obfs_password.is_empty() {
                    qs.push(("obfs-password".into(), s.obfs_password.clone()));
                }
            }
            if s.up_mbps > 0 { qs.push(("up".into(), s.up_mbps.to_string())); }
            if s.down_mbps > 0 { qs.push(("down".into(), s.down_mbps.to_string())); }
            if !s.alpn.is_empty() { qs.push(("alpn".into(), s.alpn.clone())); }
            let port_part = if !s.server_ports.is_empty() {
                format!("{}:{}", s.address, s.server_ports.replace(':', "-"))
            } else {
                hp
            };
            let query_str: String = url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs(qs)
                .finish();
            let q = if query_str.is_empty() { String::new() } else { format!("?{}", query_str) };
            Ok(format!("hysteria2://{}@{}{}#{}", percent_encode_component(&s.uuid), port_part, q, frag))
        }
        Protocol::Tuic => {
            let mut qs: Vec<(String, String)> = Vec::new();
            qs.push(("congestion_control".into(), s.tuic_congestion_control.clone()));
            qs.push(("udp_relay_mode".into(), s.tuic_udp_relay_mode.clone()));
            if !s.sni.is_empty() { qs.push(("sni".into(), s.sni.clone())); }
            if !s.alpn.is_empty() { qs.push(("alpn".into(), s.alpn.clone())); }
            if s.tls_insecure { qs.push(("allow_insecure".into(), "1".into())); }
            let query_str: String = url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs(qs)
                .finish();
            let userinfo = if !s.encryption.is_empty() && s.encryption != "none" {
                format!("{}:{}", percent_encode_component(&s.uuid), percent_encode_component(&s.encryption))
            } else {
                percent_encode_component(&s.uuid)
            };
            Ok(format!("tuic://{}@{}?{}#{}", userinfo, hp, query_str, frag))
        }
        Protocol::Wireguard => {
            let mut qs: Vec<(String, String)> = Vec::new();
            qs.push(("publickey".into(), s.wg_public_key.clone()));
            if !s.wg_local_address.is_empty() { qs.push(("address".into(), s.wg_local_address.clone())); }
            if !s.wg_preshared_key.is_empty() { qs.push(("presharedkey".into(), s.wg_preshared_key.clone())); }
            if !s.wg_reserved.is_empty() { qs.push(("reserved".into(), s.wg_reserved.clone())); }
            qs.push(("mtu".into(), s.mtu.to_string()));
            let query_str: String = url::form_urlencoded::Serializer::new(String::new())
                .extend_pairs(qs)
                .finish();
            Ok(format!(
                "wireguard://{}@{}?{}#{}",
                percent_encode_component(&s.wg_private_key),
                hp,
                query_str,
                frag
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vless_reality_full_parse_and_export() {
        let s = parse_vless_uri(
            "vless://00000000-0000-0000-0000-000000000002@127.0.0.1:443?security=reality&encryption=none&pbk=BHE7F3MolBYNT1h6d1is6lXffF2KXqzbHlprp3rQQNY&sid=ab12&sni=example.com&type=tcp&flow=xtls-rprx-vision&fp=safari&allowInsecure=1&alpn=h2#Reality%20Node",
        )
        .unwrap();
        assert_eq!(s.name, "Reality Node");
        assert_eq!(s.reality_public_key, "BHE7F3MolBYNT1h6d1is6lXffF2KXqzbHlprp3rQQNY");
        assert_eq!(s.reality_short_id, "ab12");
        assert_eq!(s.utls_fingerprint, "safari");
        assert!(s.tls_insecure);
        assert_eq!(s.alpn, "h2");
        let cfg = generate_singbox_config(&s).unwrap();
        let out = &cfg["outbounds"][0];
        assert_eq!(out["tls"]["reality"]["public_key"], "BHE7F3MolBYNT1h6d1is6lXffF2KXqzbHlprp3rQQNY");
        assert_eq!(out["tls"]["utls"]["fingerprint"], "safari");
        assert_eq!(out["tls"]["insecure"], true);
        assert_eq!(out["flow"], "xtls-rprx-vision");

        // Round-trip export
        let exported = export_proxy_uri(&s).unwrap();
        let reparsed = parse_proxy_uri(&exported).unwrap();
        assert_eq!(reparsed.id, s.id);
        assert_eq!(reparsed.reality_public_key, s.reality_public_key);
    }

    #[test]
    fn tuic_parse_and_config() {
        let uri = "tuic://00000000-0000-0000-0000-000000000010:myPass123@tuic.example.com:443?congestion_control=bbr&alpn=h3&sni=tuic.example.com&udp_relay_mode=quic#TUIC%20Node";
        let s = parse_proxy_uri(uri).unwrap();
        assert_eq!(s.protocol(), Protocol::Tuic);
        assert_eq!(s.uuid, "00000000-0000-0000-0000-000000000010");
        assert_eq!(s.encryption, "myPass123"); // case preserved!
        assert_eq!(s.tuic_udp_relay_mode, "quic");
        let cfg = generate_singbox_config(&s).unwrap();
        assert_eq!(cfg["outbounds"][0]["type"], "tuic");
        assert_eq!(cfg["outbounds"][0]["password"], "myPass123");
        assert_eq!(cfg["outbounds"][0]["udp_relay_mode"], "quic");
    }

    #[test]
    fn wireguard_parse_and_endpoint_config() {
        let uri = "wireguard://YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWE%3D@198.51.100.1:51820?publickey=YmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmI%3D&address=10.0.0.2/32&reserved=1,2,3&mtu=1280#WG%20Server";
        let s = parse_proxy_uri(uri).unwrap();
        assert_eq!(s.protocol(), Protocol::Wireguard);
        assert_eq!(s.port, 51820);
        let cfg = generate_singbox_config(&s).unwrap();
        assert_eq!(cfg["endpoints"][0]["type"], "wireguard");
        assert_eq!(cfg["endpoints"][0]["tag"], "proxy-out");
        assert_eq!(cfg["endpoints"][0]["peers"][0]["reserved"], json!([1, 2, 3]));
        assert_eq!(cfg["outbounds"][0]["type"], "direct");
    }

    #[test]
    fn proxy_mode_and_clash_api_and_adblock_and_bypass_ru() {
        let s = parse_vless_uri(
            "vless://00000000-0000-0000-0000-000000000011@127.0.0.1:443?security=none&type=tcp#ProxyTest",
        )
        .unwrap();
        let mut opts = GenerateOptions::default();
        opts.settings.connection_mode = "proxy".to_string();
        opts.settings.mixed_port = 2080;
        opts.settings.routing_mode = "bypass-ru".to_string();
        opts.settings.ad_block = true;
        opts.settings.custom_bypass_rules = "mybank.ru, 192.168.50.0/24".to_string();
        opts.settings.custom_proxy_rules = "openai.com".to_string();
        opts.clash_api = Some(("127.0.0.1:19090".to_string(), "secret123".to_string()));
        let cfg = generate_singbox_config_with_options(&s, &opts).unwrap();
        assert_eq!(cfg["inbounds"][0]["type"], "mixed");
        assert_eq!(cfg["inbounds"][0]["set_system_proxy"], true);
        assert_eq!(cfg["inbounds"][0]["listen_port"], 2080);
        assert_eq!(cfg["experimental"]["clash_api"]["external_controller"], "127.0.0.1:19090");
        assert_eq!(cfg["experimental"]["clash_api"]["secret"], "secret123");
        let rs = cfg["route"]["rule_set"].as_array().unwrap();
        let tags: Vec<&str> = rs.iter().map(|r| r["tag"].as_str().unwrap()).collect();
        assert!(tags.contains(&"geosite-ads"));
        assert!(tags.contains(&"geoip-ru"));
        assert!(tags.contains(&"geosite-ru"));
    }

    #[test]
    fn domain_doh_sets_domain_resolver() {
        let mut s = parse_vless_uri(
            "vless://00000000-0000-0000-0000-000000000007@example.com:443?security=none&type=tcp#D",
        )
        .unwrap();
        s.dns_servers = "https://dns.google/dns-query,1.1.1.1".to_string();
        let cfg = generate_singbox_config(&s).unwrap();
        let servers = cfg["dns"]["servers"].as_array().unwrap();
        let doh = servers.iter().find(|d| d["server"] == "dns.google").unwrap();
        assert_eq!(doh["domain_resolver"], "local-dns-0");
        assert_eq!(doh["path"], "/dns-query");
    }

    #[test]
    fn xhttp_is_rejected() {
        let s = parse_vless_uri(
            "vless://00000000-0000-0000-0000-000000000004@example.com:443?security=tls&type=xhttp&path=/x#X",
        )
        .unwrap();
        assert!(generate_singbox_config(&s).unwrap_err().contains("XHTTP"));
    }

    #[test]
    fn hysteria2_range_and_ss_sip002() {
        let hy = parse_hysteria2_uri("hysteria2://secret@127.0.0.1:5000-6000?insecure=1&sni=hy.example.com#HY2").unwrap();
        assert_eq!(hy.port, 5000);
        assert_eq!(hy.server_ports, "5000:6000");

        let ui = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode("aes-256-gcm:secret");
        let ss = parse_ss_uri(&format!("ss://{}@127.0.0.1:8389?plugin=obfs-local%3Bobfs%3Dhttp#SS", ui)).unwrap();
        assert_eq!(ss.port, 8389);
        assert_eq!(ss.plugin, "obfs-local");
    }

    #[test]
    fn dump_sample_configs() {
        let dir = match std::env::var("VISION_DUMP_CONFIGS") {
            Ok(d) => d,
            Err(_) => return,
        };
        let samples: Vec<(&str, &str, &str, &str)> = vec![
            (
                "vless-proxy-ru",
                "vless://00000000-0000-0000-0000-000000000001@127.0.0.1:443?security=reality&encryption=none&pbk=BHE7F3MolBYNT1h6d1is6lXffF2KXqzbHlprp3rQQNY&sid=ab12&sni=example.com&type=tcp&flow=xtls-rprx-vision#reality",
                "proxy",
                "bypass-ru",
            ),
            (
                "vless-tun-adblock",
                "vless://00000000-0000-0000-0000-000000000002@example.com:443?security=tls&type=ws&path=%2Fws&host=cdn.example.com#ws",
                "tun",
                "bypass-cn",
            ),
            (
                "tuic-proxy",
                "tuic://00000000-0000-0000-0000-000000000003:pw@example.com:443?congestion_control=bbr&alpn=h3&sni=example.com#tuic",
                "proxy",
                "bypass-lan",
            ),
            (
                "wireguard-proxy",
                "wireguard://YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWE%3D@198.51.100.1:51820?publickey=YmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmJiYmI%3D&address=10.0.0.2/32&reserved=1,2,3#wg",
                "proxy",
                "bypass-lan",
            ),
            (
                "hysteria2-tun",
                "hysteria2://secret@127.0.0.1:5000-6000?insecure=1&sni=hy.example.com#hy2",
                "tun",
                "global",
            ),
        ];
        std::fs::create_dir_all(&dir).unwrap();
        for (name, uri, mode, routing) in samples {
            let s = parse_proxy_uri(uri).unwrap();
            let mut opts = GenerateOptions::default();
            opts.settings.connection_mode = mode.to_string();
            opts.settings.routing_mode = routing.to_string();
            opts.settings.ad_block = name.contains("adblock");
            opts.clash_api = Some(("127.0.0.1:19090".to_string(), "test".to_string()));
            let cfg = generate_singbox_config_with_options(&s, &opts).unwrap();
            let path = format!("{}/{}.json", dir.trim_end_matches('/'), name);
            std::fs::write(&path, serde_json::to_string_pretty(&cfg).unwrap()).unwrap();
        }
    }
}
