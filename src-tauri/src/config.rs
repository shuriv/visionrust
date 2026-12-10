// config.rs — Parse proxy URIs into server definitions and generate
// sing-box JSON configs from them.
//
// Supported protocols: VLESS, VMess, Shadowsocks, Trojan, Hysteria2.
// Transports: tcp, ws, grpc, http/h2, httpupgrade. Xray's `xhttp`
// (and `splithttp`, `kcp`, `quic`) have no sing-box equivalent and are
// rejected with a clear error instead of being silently mistranslated.
//
// Requires sing-box >= 1.12 (DNS server format, rule-set routing).
// sing-box config reference: https://sing-box.sagernet.org/configuration/

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Default DNS servers assigned to imported servers: Cloudflare + Google
/// over plain UDP for the local resolver, DoH to Cloudflare via the proxy
/// is added by the generator when no explicit list is configured.
pub const DEFAULT_DNS: &str = "1.1.1.1,8.8.8.8";

/// Default TUN MTU (used when a stored value is outside the sane range).
pub const DEFAULT_MTU: u16 = 1420;

/// Remote sing-box rule-sets used by the `bypass-cn` routing mode.
const GEOIP_CN_URL: &str =
    "https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs";
const GEOSITE_CN_URL: &str =
    "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-cn.srs";

/// Protocol type for a server.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Protocol {
    Vless,
    Vmess,
    Shadowsocks,
    Trojan,
    Hysteria2,
}

impl Default for Protocol {
    fn default() -> Self {
        Protocol::Vless
    }
}

/// A proxy server as stored in the DB / sent from the frontend.
/// Despite the name "VlessServer", this struct holds all protocol types.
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
    pub uuid: String, // VLESS/VMess UUID, or password for Trojan/Hysteria2, or SS password
    #[serde(default)]
    pub encryption: String, // VLESS encryption, VMess security, or SS method
    #[serde(default)]
    pub network: String, // tcp | ws | grpc | http | httpupgrade
    #[serde(default)]
    pub flow: String, // VLESS flow (e.g. xtls-rprx-vision)
    #[serde(default)]
    pub sni: String, // TLS SNI
    #[serde(default)]
    pub security: String, // tls | reality | none
    #[serde(default)]
    pub ws_path: String, // for ws/http transport
    #[serde(default)]
    pub ws_host: String, // for ws/http transport
    #[serde(default)]
    pub grpc_service_name: String, // for grpc transport
    #[serde(default)]
    pub reality_public_key: String, // for reality
    #[serde(default)]
    pub reality_short_id: String,   // for reality
    #[serde(default)]
    pub mtu: u16,
    #[serde(default)]
    pub dns_servers: String, // comma-separated
    #[serde(default)]
    pub routing: String, // bypass-lan | global | bypass-cn
    #[serde(default)]
    pub protocol: String, // vless | vmess | shadowsocks | trojan | hysteria2
    // VMess-specific
    #[serde(default)]
    pub alter_id: u16, // VMess alterId
    // Hysteria2-specific
    #[serde(default)]
    pub obfs: String, // Hysteria2 obfs type (salamander)
    #[serde(default)]
    pub obfs_password: String, // Hysteria2 obfs password
    #[serde(default)]
    pub up_mbps: u32, // Hysteria2 upload bandwidth
    #[serde(default)]
    pub down_mbps: u32, // Hysteria2 download bandwidth
    // TLS behaviour (all protocols)
    #[serde(default)]
    pub tls_insecure: bool, // skip TLS certificate verification
    #[serde(default)]
    pub alpn: String, // comma-separated ALPN list, e.g. "h2,http/1.1"
    #[serde(default)]
    pub utls_fingerprint: String, // uTLS fingerprint, default "chrome"
    // Hysteria2-specific (stored; see generate_hysteria2_outbound)
    #[serde(default)]
    pub pin_sha256: String, // pinSHA256 from the URI
    #[serde(default)]
    pub server_ports: String, // Hysteria2 port-hopping ranges, e.g. "5000:6000"
    // Shadowsocks-specific
    #[serde(default)]
    pub plugin: String,      // SS plugin name (e.g. obfs-local)
    #[serde(default)]
    pub plugin_opts: String, // SS plugin options, ";" separated
    // Provenance for subscription imports (empty for manual entries)
    #[serde(default)]
    pub subscription_url: String,
    // DB-maintained fields (populated on reads; ignored on writes except
    // that serde defaults keep older frontend payloads working).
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
            subscription_url: String::new(),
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
            _ => Protocol::Vless,
        }
    }

    /// Lowercase the enum-like fields and repair out-of-range values.
    /// Called on every write path (create/update/import) and on a clone
    /// inside config generation, so stored data stays canonical.
    pub fn normalize(&mut self) {
        self.protocol = self.protocol.trim().to_lowercase();
        if self.protocol == "ss" {
            self.protocol = "shadowsocks".to_string();
        }
        if self.protocol == "hy2" {
            self.protocol = "hysteria2".to_string();
        }
        if self.protocol.is_empty() {
            self.protocol = "vless".to_string();
        }
        self.network = self.network.trim().to_lowercase();
        if self.network.is_empty() {
            self.network = "tcp".to_string();
        }
        self.security = self.security.trim().to_lowercase();
        if self.security.is_empty() {
            self.security = "none".to_string();
        }
        self.encryption = self.encryption.trim().to_lowercase();
        if self.encryption.is_empty() {
            self.encryption = "none".to_string();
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
    }

    /// Validate a (normalized) server definition. Returns a user-facing
    /// error describing exactly what is wrong.
    pub fn validate(&self) -> Result<(), String> {
        if self.address.trim().is_empty() {
            return Err("Server address is empty".to_string());
        }
        if self.port == 0 {
            return Err("Server port is missing or invalid".to_string());
        }
        match self.protocol() {
            Protocol::Vless | Protocol::Vmess => {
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
        }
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
                    "Unsupported transport {:?}. Supported: tcp, ws, grpc, http.",
                    other
                ));
            }
        }
        if self.security == "reality" {
            if !matches!(self.protocol(), Protocol::Vless | Protocol::Vmess) {
                return Err("Reality security is only supported for VLESS/VMess".to_string());
            }
            if self.reality_public_key.trim().is_empty() {
                return Err(
                    "Reality public key (pbk) is required but missing".to_string(),
                );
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

/// Deterministic ID for an imported server, used to deduplicate
/// subscription re-imports and repeated manual imports of the same URI.
/// The name is deliberately excluded: panels rename servers freely.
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

/// Generate a complete sing-box JSON config from a server definition.
/// The server is normalized and validated first; invalid definitions
/// (including unsupported transports) produce an error instead of a
/// config that sing-box would reject or silently misroute.
pub fn generate_singbox_config(server: &VlessServer) -> Result<Value, String> {
    let mut s = server.clone();
    s.normalize();
    s.validate()?;

    // --- DNS servers (sing-box 1.12.0+ format) ---
    // Tags must be unique: sing-box silently replaces a same-tagged server,
    // so repeated "remote-dns" tags would drop all but the last entry.
    let mut dns_servers: Vec<Value> = Vec::new();
    let mut remote_tag: Option<String> = None;
    let mut local_tag: Option<String> = None;

    let entries: Vec<String> = if s.dns_servers.trim().is_empty() {
        vec!["https://1.1.1.1".to_string(), "223.5.5.5".to_string()]
    } else {
        s.dns_servers.split(',').map(|e| e.trim().to_string()).collect()
    };

    for entry in entries.iter().filter(|e| !e.is_empty()) {
        if let Some(rest) = entry.strip_prefix("https://") {
            let _ = rest;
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
            let tag = format!("remote-dns-{}", dns_servers.iter().filter(|d| d["tag"].as_str().is_some_and(|t| t.starts_with("remote-dns"))).count());
            let mut obj = json!({ "type": "https", "tag": tag.clone(), "server": host, "server_port": port, "detour": "proxy-out" });
            if path != "/" && !path.is_empty() {
                obj["path"] = json!(path);
            }
            if remote_tag.is_none() {
                remote_tag = Some(tag);
            }
            dns_servers.push(obj);
        } else if let Some(rest) = entry.strip_prefix("tls://") {
            let (host, port) = split_host_port(rest, 853);
            let tag = format!("remote-dns-{}", dns_servers.iter().filter(|d| d["tag"].as_str().is_some_and(|t| t.starts_with("remote-dns"))).count());
            if remote_tag.is_none() {
                remote_tag = Some(tag.clone());
            }
            dns_servers.push(json!({ "type": "tls", "tag": tag, "server": host, "server_port": port, "detour": "proxy-out" }));
        } else {
            // Plain host/IP — local UDP DNS (no detour field in 1.12+ format).
            let tag = format!("local-dns-{}", dns_servers.iter().filter(|d| d["tag"].as_str().is_some_and(|t| t.starts_with("local-dns"))).count());
            if local_tag.is_none() {
                local_tag = Some(tag.clone());
            }
            dns_servers.push(json!({ "type": "udp", "tag": tag, "server": entry }));
        }
    }

    // dns.final / default_domain_resolver must always reference a real tag.
    let remote_tag = match remote_tag {
        Some(t) => t,
        None => {
            dns_servers.push(json!({ "type": "https", "tag": "remote-dns-0", "server": "1.1.1.1", "server_port": 443, "detour": "proxy-out" }));
            "remote-dns-0".to_string()
        }
    };
    let local_tag = match local_tag {
        Some(t) => t,
        None => {
            dns_servers.push(json!({ "type": "udp", "tag": "local-dns-0", "server": "223.5.5.5" }));
            "local-dns-0".to_string()
        }
    };

    // --- outbound (protocol-specific) ---
    let proxy_out = generate_outbound(&s);

    // --- route rules ---
    // Order matters: sniff first, then hijack OS DNS (port 53) into
    // sing-box's own DNS (dns.final) instead of leaking it direct.
    let mut route_rules = vec![
        json!({ "action": "sniff" }),
        json!({ "protocol": "dns", "action": "hijack-dns" }),
    ];
    match s.routing.as_str() {
        "global" => {}
        "bypass-cn" => {
            route_rules.push(json!({ "ip_is_private": true, "action": "route", "outbound": "direct" }));
            route_rules.push(json!({ "rule_set": ["geoip-cn", "geosite-cn"], "action": "route", "outbound": "direct" }));
        }
        _ => {
            route_rules.push(json!({ "ip_is_private": true, "action": "route", "outbound": "direct" }));
        }
    }

    let mut config = json!({
        "log": { "level": "info", "timestamp": true },
        "dns": {
            "servers": dns_servers,
            "final": remote_tag
        },
        "inbounds": [
            {
                "type": "tun",
                "tag": "tun-in",
                "address": ["172.18.0.1/30", "fdfe:dcba:9876::1/126"],
                "mtu": s.mtu,
                "auto_route": true,
                "strict_route": true,
                "stack": "system"
            }
        ],
        "outbounds": [
            proxy_out,
            { "type": "direct", "tag": "direct" }
        ],
        "route": {
            "rules": route_rules,
            "final": "proxy-out",
            "auto_detect_interface": true,
            "default_domain_resolver": local_tag
        }
    });

    if s.routing == "bypass-cn" {
        // `geoip`/`geosite` route fields were removed in sing-box 1.12;
        // remote rule-sets (with a cache file) are the supported replacement.
        // vpn.rs overrides cache_file.path with an absolute app-data path.
        config["route"]["rule_set"] = json!([
            { "tag": "geoip-cn", "type": "remote", "format": "binary", "url": GEOIP_CN_URL, "download_detour": "proxy-out" },
            { "tag": "geosite-cn", "type": "remote", "format": "binary", "url": GEOSITE_CN_URL, "download_detour": "proxy-out" }
        ]);
        config["experimental"] = json!({ "cache_file": { "enabled": true } });
    }

    Ok(config)
}

/// Generate the proxy outbound JSON for the server's protocol.
fn generate_outbound(server: &VlessServer) -> Value {
    let mut out = match server.protocol() {
        Protocol::Vless => generate_vless_outbound(server),
        Protocol::Vmess => generate_vmess_outbound(server),
        Protocol::Shadowsocks => generate_ss_outbound(server),
        Protocol::Trojan => generate_trojan_outbound(server),
        Protocol::Hysteria2 => generate_hysteria2_outbound(server),
    };
    // All outbounds use the same tag so the route "final" works.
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
/// Reality fields are included only for VLESS/VMess (`include_reality`).
fn tls_block(server: &VlessServer, include_reality: bool) -> Value {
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
    let fingerprint = if server.utls_fingerprint.trim().is_empty() {
        "chrome"
    } else {
        server.utls_fingerprint.trim()
    };
    tls["utls"] = json!({ "enabled": true, "fingerprint": fingerprint });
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
        "security": if server.encryption.is_empty() { "auto".to_string() } else { server.encryption.clone() },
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
    // Trojan is always TLS. Reality is not a Trojan feature in sing-box,
    // so it is never emitted here even if a stored row claims otherwise.
    out["tls"] = tls_block(server, false);
    add_transport(&mut out, server);
    out
}

/// Normalize the stored Hy2 `server_ports` string into sing-box entries
/// ("5000-6000" and "5000:6000" both become "5000:6000").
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

    let mut tls = json!({
        "enabled": true,
        "server_name": sni_or_address(server),
    });
    if server.tls_insecure {
        tls["insecure"] = json!(true);
    }
    // NOTE: `pin_sha256` is stored but deliberately not emitted.
    // sing-box gained `tls.certificate_sha256` (hex fingerprints, which is
    // what Hy2 pinSHA256 carries) only in 1.15; the bundled/pinned sing-box
    // is 1.12-1.14, where that field is rejected as unknown. vpn.rs logs a
    // warning when a pinned server is used so this never fails silently.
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

/// Add TLS + transport config for VLESS/VMess outbounds.
/// TLS is emitted only when the stored security is tls/reality — there is
/// deliberately no "port 443 implies TLS" heuristic (it forced TLS onto
/// plain TCP servers that happen to listen on 443). Manual entries created
/// through the UI carry an explicit security value.
fn add_tls_and_transport(out: &mut Value, server: &VlessServer) {
    if server.security == "tls" || server.security == "reality" {
        out["tls"] = tls_block(server, true);
    }
    add_transport(out, server);
}

/// Add transport config (ws / grpc / http / httpupgrade) to an outbound.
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
        // tcp, and anything validate() has already approved, needs no block.
        _ => {}
    }
}

// ===========================================================================
// Shared parsing helpers
// ===========================================================================

/// Base64-decode tolerating whitespace, missing padding and the URL-safe
/// alphabet (both common in subscription links).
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

/// "1" | "true" | "yes" (case-insensitive) → true.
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
        Some((h, p))
            if !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()) =>
        {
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

/// Helper: get a query param with a default.
fn query(url: &url::Url, key: &str, default: &str) -> String {
    url.query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.to_string())
        .unwrap_or_else(|| default.to_string())
}

/// First non-empty value among several alias keys.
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

/// Clamp a JSON number to a valid TCP/UDP port.
pub fn clamp_port(v: &serde_json::Value, default: u16) -> u16 {
    let n = v
        .as_u64()
        .or_else(|| v.as_str().and_then(|s| s.parse::<u64>().ok()));
    match n {
        Some(n) if (1..=65535).contains(&n) => n as u16,
        _ => default,
    }
}

// ===========================================================================
// URI parsers for each protocol
// ===========================================================================

/// Parse any proxy URI (vless://, vmess://, ss://, trojan://, hysteria2://)
/// into a VlessServer.
pub fn parse_proxy_uri(uri: &str) -> Result<VlessServer, String> {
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
    } else {
        Err(format!(
            "Unsupported protocol URI: {}",
            uri.chars().take(20).collect::<String>()
        ))
    }
}

/// Parse `vless://uuid@host:port?params#name`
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
        .map(|f| percent_decode(f))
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

/// Parse `vmess://base64(json)` — VMess uses base64-encoded JSON, not a URL.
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
    let port = vmess
        .get("port")
        .map(|v| clamp_port(v, 443))
        .unwrap_or(443);
    let uuid = vmess.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let alter_id = vmess
        .get("aid")
        .and_then(|v| v.as_u64())
        .unwrap_or(0)
        .min(u16::MAX as u64) as u16;
    let network = vmess
        .get("net")
        .and_then(|v| v.as_str())
        .unwrap_or("tcp")
        .to_lowercase();
    let tls_security = vmess.get("tls").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let sni = vmess.get("sni").and_then(|v| v.as_str()).unwrap_or("").to_string();
    // `host` may be a string or (in some clients) a JSON array.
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
    // VMess gRPC carries the service name in `path`, not `ws_path`.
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

/// Parse Shadowsocks URIs in both common forms:
///   ss://base64(method:password)@host:port?plugin=...#name   (SIP002)
///   ss://method:password@host:port#name                     (plain)
///   ss://base64(method:password@host:port)#name             (legacy)
pub fn parse_ss_uri(uri: &str) -> Result<VlessServer, String> {
    let after_scheme = uri
        .splitn(2, "://")
        .nth(1)
        .ok_or("Invalid ss:// URI")?;

    // Split off the name fragment.
    let (main, name) = match after_scheme.find('#') {
        Some(pos) => (
            &after_scheme[..pos],
            percent_decode(&after_scheme[pos + 1..]),
        ),
        None => (after_scheme, String::new()),
    };

    // Split off the query (?plugin=...&...) BEFORE parsing host:port —
    // previously the query was glued onto the port string and silently
    // reset the port to 443.
    let (main_noq, query_str) = match main.find('?') {
        Some(pos) => (&main[..pos], &main[pos + 1..]),
        None => (main, ""),
    };

    let mut params = std::collections::HashMap::new();
    for pair in query_str.split('&').filter(|p| !p.is_empty()) {
        if let Some(eq) = pair.find('=') {
            params.insert(
                percent_decode(&pair[..eq]),
                percent_decode(&pair[eq + 1..]),
            );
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
        // Legacy whole-URI base64: ss://base64(method:password@host:port)
        let decoded = b64_decode_flexible(main_noq)?;
        let s = String::from_utf8(decoded).map_err(|e| format!("Invalid SS UTF-8: {}", e))?;
        let (userinfo, host_port) = s
            .rsplit_once('@')
            .ok_or("Missing @ in decoded ss:// URI")?;
        let (m, p) = userinfo.split_once(':').unwrap_or(("aes-256-gcm", ""));
        let (h, pt) = split_host_port(host_port, 443);
        (m.to_string(), p.to_string(), h, pt)
    } else {
        let (userinfo, host_port) = main_noq
            .rsplit_once('@')
            .ok_or("Missing @ in ss:// URI")?;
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
    Ok(make_ss_server(
        &method, &password, &host, port, &name, &plugin, &plugin_opts,
    ))
}

fn make_ss_server(
    method: &str,
    password: &str,
    host: &str,
    port: u16,
    name: &str,
    plugin: &str,
    plugin_opts: &str,
) -> VlessServer {
    let mut server = VlessServer {
        name: if name.is_empty() {
            format!("{}:{}", host, port)
        } else {
            name.to_string()
        },
        address: host.to_string(),
        port,
        uuid: password.to_string(),
        encryption: method.to_string(),
        plugin: plugin.to_string(),
        plugin_opts: plugin_opts.to_string(),
        protocol: "shadowsocks".to_string(),
        ..Default::default()
    };
    server.id = natural_server_id(
        &server.protocol,
        &server.address,
        server.port,
        password,
        &server.network,
        &server.security,
    );
    server
}

/// Parse `trojan://password@host:port?params#name`
pub fn parse_trojan_uri(uri: &str) -> Result<VlessServer, String> {
    let url = url::Url::parse(uri).map_err(|e| format!("Invalid URI: {}", e))?;
    // url.username() returns the still-percent-encoded form; passwords
    // containing @ : # / etc. must be decoded.
    let password = percent_decode(url.username());
    if password.is_empty() {
        return Err("Missing password".to_string());
    }
    let host = url.host_str().ok_or("Missing host")?;
    let port = url.port().unwrap_or(443);

    let name = url
        .fragment()
        .map(|f| percent_decode(f))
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

/// Parse `hysteria2://auth@host:port?params#name` or `hy2://auth@host:port?params#name`
///
/// Hysteria2 supports port hopping — the port part can be a range
/// ("5000-6000") or list ("1234,5678"). The raw string is stored in
/// `server_ports` (normalized to sing-box "a:b" form) and `port` holds
/// the first port for display/legacy paths.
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

    // Query params (manual parse: the port part may contain ',' etc.).
    let mut params = std::collections::HashMap::new();
    for pair in query_str.split('&').filter(|p| !p.is_empty()) {
        if let Some(eq) = pair.find('=') {
            params.insert(
                percent_decode(&pair[..eq]),
                percent_decode(&pair[eq + 1..]),
            );
        }
    }
    let get_param = |keys: &[&str]| -> String {
        keys.iter()
            .find_map(|k| params.get(*k))
            .cloned()
            .unwrap_or_default()
    };

    let insecure_str = get_param(&["insecure", "allowInsecure", "allowinsecure"]);
    let tls_insecure = parse_bool_str(&insecure_str);

    // Host/port: port part is everything after the LAST ':' (or ']').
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

    // Normalize ranges "5000-6000" → "5000:6000", keep lists as-is.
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vless_reality_full_parse() {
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
    }

    #[test]
    fn vless_missing_port_defaults_to_443() {
        let s = parse_vless_uri("vless://00000000-0000-0000-0000-000000000003@example.com?security=tls#NoPort").unwrap();
        assert_eq!(s.port, 443);
    }

    #[test]
    fn xhttp_is_rejected_not_mistranslated() {
        let s = parse_vless_uri(
            "vless://00000000-0000-0000-0000-000000000004@example.com:443?security=tls&type=xhttp&path=/x#X",
        )
        .unwrap();
        let err = generate_singbox_config(&s).unwrap_err();
        assert!(err.contains("XHTTP"), "unexpected error: {}", err);
    }

    #[test]
    fn reality_without_public_key_is_rejected() {
        let s = parse_vless_uri(
            "vless://00000000-0000-0000-0000-000000000005@example.com:443?security=reality&type=tcp#X",
        )
        .unwrap();
        assert!(generate_singbox_config(&s).is_err());
    }

    #[test]
    fn trojan_password_is_percent_decoded() {
        let s = parse_trojan_uri("trojan://p%40ss%3Aw0rd@127.0.0.1:443?allowInsecure=1#T").unwrap();
        assert_eq!(s.uuid, "p@ss:w0rd");
        assert!(s.tls_insecure);
    }

    #[test]
    fn ss_plugin_query_is_parsed_and_port_kept() {
        let s = parse_ss_uri(
            "ss://aes-256-gcm:secret@127.0.0.1:8388?plugin=obfs-local%3Bobfs%3Dhttp%3Bobfs-host%3Dcdn.example.com#SS%20Node",
        )
        .unwrap();
        assert_eq!(s.port, 8388);
        assert_eq!(s.plugin, "obfs-local");
        assert!(s.plugin_opts.contains("obfs-host=cdn.example.com"), "opts: {}", s.plugin_opts);
        let cfg = generate_singbox_config(&s).unwrap();
        assert_eq!(cfg["outbounds"][0]["plugin"], "obfs-local");
    }

    #[test]
    fn ss_sip002_base64_userinfo() {
        let ui = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode("aes-256-gcm:secret");
        let uri = format!("ss://{}@127.0.0.1:8389#Sip002", ui);
        let s = parse_ss_uri(&uri).unwrap();
        assert_eq!(s.encryption, "aes-256-gcm");
        assert_eq!(s.uuid, "secret");
        assert_eq!(s.port, 8389);
    }

    #[test]
    fn vmess_urlsafe_base64_without_padding_and_grpc_path() {
        let json = r#"{"v":"2","ps":"VM-GRPC","add":"127.0.0.1","port":8443,"id":"00000000-0000-0000-0000-000000000006","aid":0,"scy":"auto","net":"grpc","type":"none","host":"","path":"my-service","tls":"tls","sni":"grpc.example.com"}"#;
        let enc = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(json);
        let s = parse_vmess_uri(&format!("vmess://{}", enc)).unwrap();
        assert_eq!(s.network, "grpc");
        assert_eq!(s.grpc_service_name, "my-service");
        assert_eq!(s.security, "tls");
        assert_eq!(s.port, 8443);
        let cfg = generate_singbox_config(&s).unwrap();
        assert_eq!(cfg["outbounds"][0]["transport"]["service_name"], "my-service");
    }

    #[test]
    fn hysteria2_range_pin_and_insecure() {
        let pin = "AABBCCDDEEFF00112233445566778899001122334455667788990011223344556677";
        let uri = format!(
            "hysteria2://secret@127.0.0.1:5000-6000?insecure=1&pinSHA256={}&sni=hy.example.com#HY2",
            pin
        );
        let s = parse_hysteria2_uri(&uri).unwrap();
        assert_eq!(s.port, 5000);
        assert_eq!(s.server_ports, "5000:6000");
        assert_eq!(s.pin_sha256, pin);
        assert!(s.tls_insecure);
        let cfg = generate_singbox_config(&s).unwrap();
        let out = &cfg["outbounds"][0];
        assert_eq!(out["server_ports"][0], "5000:6000");
        assert_eq!(out["server_port"], 5000);
        assert_eq!(out["tls"]["insecure"], true);
        // Pinning must not be emitted on sing-box < 1.15 (field rejected).
        assert!(out["tls"].get("certificate_sha256").is_none());
    }

    #[test]
    fn dns_tags_unique_and_doh_port_path_preserved() {
        let mut s = parse_vless_uri(
            "vless://00000000-0000-0000-0000-000000000007@example.com:443?security=none&type=tcp#D",
        )
        .unwrap();
        s.dns_servers = "1.1.1.1,8.8.8.8,https://dns.example.com:8443/dns-query".to_string();
        let cfg = generate_singbox_config(&s).unwrap();
        let servers = cfg["dns"]["servers"].as_array().unwrap();
        let mut tags: Vec<&str> = servers.iter().map(|d| d["tag"].as_str().unwrap()).collect();
        let n = tags.len();
        tags.sort();
        tags.dedup();
        assert_eq!(tags.len(), n, "duplicate DNS tags: {:?}", tags);
        assert_eq!(cfg["dns"]["final"], "remote-dns-0");
        let doh = servers.iter().find(|d| d["server"] == "dns.example.com").unwrap();
        assert_eq!(doh["server_port"], 8443);
        assert_eq!(doh["path"], "/dns-query");
        // hijack-dns rule present right after sniff.
        assert_eq!(cfg["route"]["rules"][1]["action"], "hijack-dns");
    }

    #[test]
    fn bypass_cn_uses_rule_sets_not_geoip_fields() {
        let mut s = parse_vless_uri(
            "vless://00000000-0000-0000-0000-000000000008@example.com:443?security=none&type=tcp#CN",
        )
        .unwrap();
        s.routing = "bypass-cn".to_string();
        let cfg = generate_singbox_config(&s).unwrap();
        let text = cfg.to_string();
        assert!(!text.contains("\"geoip\":"), "legacy geoip field leaked: {}", text);
        assert_eq!(cfg["route"]["rule_set"][0]["tag"], "geoip-cn");
        assert_eq!(cfg["experimental"]["cache_file"]["enabled"], true);
    }

    #[test]
    fn natural_id_is_deterministic() {
        let a = natural_server_id("vless", "Example.COM", 443, "uuid-1", "tcp", "tls");
        let b = natural_server_id("vless", "example.com", 443, "uuid-1", "tcp", "tls");
        let c = natural_server_id("vless", "example.com", 8443, "uuid-1", "tcp", "tls");
        assert_eq!(a, b);
        assert_ne!(a, c);
    }

    /// Integration helper (not a unit test): with VISION_DUMP_CONFIGS=<dir>
    /// set, writes generated configs for a set of sample URIs so they can
    /// be validated with `sing-box check` and used for tunnel tests.
    /// Run: `VISION_DUMP_CONFIGS=/tmp/cfgs cargo test dump_sample_configs`
    #[test]
    fn dump_sample_configs() {
        let dir = match std::env::var("VISION_DUMP_CONFIGS") {
            Ok(d) => d,
            Err(_) => return,
        };
        let pin = "AABBCCDDEEFF00112233445566778899001122334455667788990011223344556677";
        let hy2_uri = format!(
            "hysteria2://secret@127.0.0.1:5000-6000?insecure=1&pinSHA256={}&sni=hy.example.com#hy2",
            pin
        );
        let samples: Vec<(&str, &str, &str)> = vec![
            (
                "vless-plain",
                "vless://00000000-0000-0000-0000-000000000001@127.0.0.1:11443?security=none&type=tcp#local-plain",
                "bypass-lan",
            ),
            (
                "vless-reality",
                "vless://00000000-0000-0000-0000-000000000002@127.0.0.1:443?security=reality&encryption=none&pbk=BHE7F3MolBYNT1h6d1is6lXffF2KXqzbHlprp3rQQNY&sid=ab12&sni=example.com&type=tcp&flow=xtls-rprx-vision#reality",
                "bypass-lan",
            ),
            (
                "vless-ws",
                "vless://00000000-0000-0000-0000-000000000003@example.com:443?security=tls&type=ws&path=%2Fws-path&host=cdn.example.com&allowInsecure=1#ws",
                "bypass-cn",
            ),
            (
                "hysteria2",
                &hy2_uri,
                "bypass-lan",
            ),
            (
                "shadowsocks-plugin",
                "ss://aes-256-gcm:secret@127.0.0.1:8388?plugin=obfs-local%3Bobfs%3Dhttp%3Bobfs-host%3Dcdn.example.com#ss",
                "bypass-lan",
            ),
            (
                "trojan-ws",
                "trojan://pw@127.0.0.1:443?type=ws&path=%2Ft#trojan",
                "bypass-lan",
            ),
        ];
        std::fs::create_dir_all(&dir).unwrap();
        for (name, uri, routing) in samples {
            let mut s = parse_proxy_uri(uri).unwrap();
            s.routing = routing.to_string();
            let cfg = generate_singbox_config(&s).unwrap();
            let path = format!("{}/{}.json", dir.trim_end_matches('/'), name);
            std::fs::write(&path, serde_json::to_string_pretty(&cfg).unwrap()).unwrap();
        }
    }
}
