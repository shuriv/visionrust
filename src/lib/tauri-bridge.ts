// tauri-bridge.ts — Frontend -> backend bridge.
//
// In Tauri (desktop & Android), calls Rust commands over IPC.
// In a plain browser preview, gracefully falls back to Next.js API routes.

import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export const isTauri =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

// ---------------------------------------------------------------------------
// Canonical types — mirror Rust structs in config.rs, storage.rs, vpn.rs
// ---------------------------------------------------------------------------

export interface VlessServer {
  id: string
  name: string
  address: string
  port: number
  uuid: string
  encryption: string
  network: string
  flow: string
  sni: string
  security: string
  ws_path: string
  ws_host: string
  grpc_service_name: string
  reality_public_key: string
  reality_short_id: string
  mtu: number
  dns_servers: string
  routing: string
  protocol: string // vless | vmess | shadowsocks | trojan | hysteria2 | tuic | wireguard
  alter_id: number
  obfs: string
  obfs_password: string
  up_mbps: number
  down_mbps: number
  tls_insecure: boolean
  alpn: string
  utls_fingerprint: string
  pin_sha256: string
  server_ports: string
  plugin: string
  plugin_opts: string
  tuic_congestion_control: string
  tuic_udp_relay_mode: string
  wg_private_key: string
  wg_public_key: string
  wg_preshared_key: string
  wg_local_address: string
  wg_reserved: string
  subscription_url: string
  last_ping_ms: number | null
  is_active: boolean
  created_at: string
  updated_at: string
  configs_count: number
  sessions_count: number
}

export interface AppSettings {
  core_engine: 'sing-box' | 'xray' | 'mihomo'
  connection_mode: 'proxy' | 'tun'
  mixed_port: number
  tun_stack: 'system' | 'gvisor' | 'mixed'
  auto_detect_interface: boolean
  routing_mode: 'bypass-lan' | 'global' | 'bypass-ru' | 'bypass-cn'
  dns_servers: string
  remote_dns: string
  direct_dns: string
  bootstrap_dns: string
  fakeip_enabled: boolean
  dns_hijack: boolean
  dns_cache_enabled: boolean
  custom_hosts: string
  domain_strategy: 'AsIs' | 'IPIfNonMatch' | 'IPOnDemand'
  ip_preference: 'auto' | 'prefer_ipv4' | 'prefer_ipv6' | 'ipv4_only' | 'ipv6_only'
  geo_source: 'sagernet' | 'loyalsoldier' | 'runetfreedom'
  geo_auto_update: boolean
  ad_block: boolean
  ipv6_enabled: boolean
  kill_switch: boolean
  mtu: number
  sniffing: boolean
  mux_enabled: boolean
  mux_protocol: 'h2mux' | 'smux' | 'yamux'
  mux_max_connections: number
  mux_padding: boolean
  fragment_enabled: boolean
  fragment_length: string
  fragment_interval: string
  global_utls:
    | 'auto'
    | 'chrome'
    | 'firefox'
    | 'safari'
    | 'edge'
    | 'ios'
    | 'android'
    | 'randomized'
    | 'random'
    | 'none'
  global_allow_insecure: boolean
  per_app_mode: 'all' | 'bypass' | 'only'
  per_app_list: string
  log_level: 'debug' | 'info' | 'warn' | 'error'
  minimize_to_tray: boolean
  start_minimized: boolean
  auto_connect: boolean
  disconnect_on_sleep: boolean
  auto_switch: boolean
  auto_switch_interval_sec: number
  auto_switch_threshold_ms: number
  group_strategy: 'manual' | 'url-test' | 'fallback' | 'load-balance'
  auto_update_subs: boolean
  sub_update_interval_hours: number
  notify_on_sub_update: boolean
  send_hwid: boolean
  sub_user_agent: string
  sub_via_proxy: boolean
  sub_filter_regex: string
  sub_deduplicate: boolean
  ping_on_startup: boolean
  ping_method: 'http' | 'tcp'
  ping_test_url: string
  ping_timeout_ms: number
  default_sort: 'default' | 'latency' | 'name' | 'protocol'
  wifi_automation: boolean
  trusted_wifi_ssids: string
  hotkeys_enabled: boolean
  hotkey_toggle_vpn: string
  hotkey_switch_routing: string
  hotkey_toggle_mode: string
  webdav_url: string
  webdav_username: string
  webdav_password: string
  ui_font: 'unbounded' | 'drabina' | 'system' | 'mono'
  ui_scale: number
  font_smoothing: boolean
  hardware_acceleration: boolean
  reduce_motion: boolean
  compact_mode: boolean
  privacy_mode: boolean
  custom_bypass_rules: string
  custom_proxy_rules: string
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  core_engine: 'sing-box',
  connection_mode: 'proxy',
  mixed_port: 2080,
  tun_stack: 'system',
  auto_detect_interface: true,
  routing_mode: 'bypass-lan',
  dns_servers: 'https://1.1.1.1/dns-query,1.1.1.1',
  remote_dns: 'https://1.1.1.1/dns-query',
  direct_dns: 'https://77.88.8.8/dns-query',
  bootstrap_dns: '1.1.1.1',
  fakeip_enabled: false,
  dns_hijack: true,
  dns_cache_enabled: true,
  custom_hosts: '',
  domain_strategy: 'IPIfNonMatch',
  ip_preference: 'prefer_ipv4',
  geo_source: 'sagernet',
  geo_auto_update: true,
  ad_block: false,
  ipv6_enabled: false,
  kill_switch: true,
  mtu: 1420,
  sniffing: true,
  mux_enabled: false,
  mux_protocol: 'h2mux',
  mux_max_connections: 4,
  mux_padding: true,
  fragment_enabled: false,
  fragment_length: '10-50',
  fragment_interval: '10-30',
  global_utls: 'auto',
  global_allow_insecure: false,
  per_app_mode: 'all',
  per_app_list: '',
  log_level: 'info',
  minimize_to_tray: true,
  start_minimized: false,
  auto_connect: false,
  disconnect_on_sleep: false,
  auto_switch: false,
  auto_switch_interval_sec: 60,
  auto_switch_threshold_ms: 450,
  group_strategy: 'manual',
  auto_update_subs: true,
  sub_update_interval_hours: 12,
  notify_on_sub_update: true,
  send_hwid: false,
  sub_user_agent: 'VisionVPN/3.0 v2rayNG/1.8.5',
  sub_via_proxy: false,
  sub_filter_regex: '',
  sub_deduplicate: true,
  ping_on_startup: false,
  ping_method: 'http',
  ping_test_url: 'https://www.gstatic.com/generate_204',
  ping_timeout_ms: 3000,
  default_sort: 'default',
  wifi_automation: false,
  trusted_wifi_ssids: '',
  hotkeys_enabled: true,
  hotkey_toggle_vpn: 'CmdOrCtrl+Alt+V',
  hotkey_switch_routing: 'CmdOrCtrl+Alt+R',
  hotkey_toggle_mode: 'CmdOrCtrl+Alt+P',
  webdav_url: '',
  webdav_username: '',
  webdav_password: '',
  ui_font: 'unbounded',
  ui_scale: 100,
  font_smoothing: true,
  hardware_acceleration: true,
  reduce_motion: false,
  compact_mode: false,
  privacy_mode: false,
  custom_bypass_rules: '',
  custom_proxy_rules: '',
}

export interface CoreStatus {
  core: 'sing-box' | 'xray' | 'mihomo' | string
  name: string
  installed: boolean
  version: string | null
  path: string | null
  managed: boolean
  supported_on_platform: boolean
}

export interface CoreUpdateInfo {
  core: string
  repo: string
  latest_version: string
  installed_version: string | null
  update_available: boolean
  download_url: string | null
  asset_name: string | null
  size_bytes: number
  release_notes_url: string
}

export interface CoreDownloadResult {
  core: string
  version: string
  path: string
}

export interface ClashConnection {
  id: string
  host: string
  dst_ip: string
  dst_port: string
  src_ip: string
  network: string
  rule: string
  rule_payload: string
  chains: string[]
  upload: number
  download: number
  start: string
  process: string
}

export interface RuntimeMetrics {
  core_engine: string
  connected: boolean
  memory_inuse_bytes: number
  active_connections: number
  wifi_ssid: string | null
}

export interface RestoreResult {
  servers_restored: number
  subscriptions_restored: number
}

export interface VpnStatus {
  connected: boolean
  server_id: string | null
  server_name: string | null
  session_id: string | null
  connected_at: number | null
  connection_mode: string
  core_engine?: string
  upload_bytes: number
  download_bytes: number
  up_bps: number
  down_bps: number
}

export interface TrafficEvent {
  up_bps: number
  down_bps: number
  total_upload: number
  total_download: number
}

export interface AutoSwitchEvent {
  from_name: string
  to_id: string
  to_name: string
  from_ms: number | null
  to_ms: number
  reason: string
}

export interface ConnectFastestResult {
  server_id: string
  server_name: string
  latency_ms: number
  session_id: string
}

export interface SystemInfo {
  platform: string
  arch: string
  is_elevated: boolean
  singbox_version: string | null
}

export interface ServerPingResult {
  id: string
  latency_ms: number | null
  error: string | null
}

export interface IpInfo {
  ip: string
  country: string
  country_code: string
  city: string
  isp: string
}

export interface SubscriptionInfo {
  url: string
  name: string
  upload_bytes: number
  download_bytes: number
  total_bytes: number
  expire_at: number
  update_interval_hours: number
  web_page_url: string
  announce?: string
  last_updated: string
  server_count: number
}

export interface SubscriptionResult {
  imported: number
  failed: number
  servers: VlessServer[]
  errors: string[]
  warnings: string[]
  subscription: SubscriptionInfo | null
}

export interface Session {
  id: string
  server_id: string
  connected_at: string
  disconnected: string
  upload_bytes: number
  download_bytes: number
  duration_sec: number
  server_name: string | null
}

export interface SessionStats {
  total_upload: number
  total_download: number
  total_duration: number
  count: number
}

export interface ServerConfig {
  id: string
  server_id: string
  name: string
  mtu: number
  dns_servers: string
  routing: string
  auto_connect: boolean
  kill_switch: boolean
  split_tunnel: boolean
  created_at: string
  updated_at: string
}

export function makeServer(partial: Partial<VlessServer>): VlessServer {
  return {
    id: '',
    name: '',
    address: '',
    port: 443,
    uuid: '',
    encryption: 'none',
    network: 'tcp',
    flow: '',
    sni: '',
    security: 'none',
    ws_path: '',
    ws_host: '',
    grpc_service_name: '',
    reality_public_key: '',
    reality_short_id: '',
    mtu: 1420,
    dns_servers: 'https://1.1.1.1/dns-query,1.1.1.1',
    routing: 'bypass-lan',
    protocol: 'vless',
    alter_id: 0,
    obfs: '',
    obfs_password: '',
    up_mbps: 0,
    down_mbps: 0,
    tls_insecure: false,
    alpn: '',
    utls_fingerprint: 'chrome',
    pin_sha256: '',
    server_ports: '',
    plugin: '',
    plugin_opts: '',
    tuic_congestion_control: 'bbr',
    tuic_udp_relay_mode: 'native',
    wg_private_key: '',
    wg_public_key: '',
    wg_preshared_key: '',
    wg_local_address: '',
    wg_reserved: '',
    subscription_url: '',
    last_ping_ms: null,
    is_active: false,
    created_at: '',
    updated_at: '',
    configs_count: 0,
    sessions_count: 0,
    ...partial,
  }
}

// ---------------------------------------------------------------------------
// Prisma (browser preview) adapters
// ---------------------------------------------------------------------------

type Rec = Record<string, unknown>
function asRec(v: unknown): Rec {
  return v && typeof v === 'object' ? (v as Rec) : {}
}
function str(v: unknown, d = ''): string {
  return typeof v === 'string' ? v : d
}
function num(v: unknown, d = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d
}
function bool(v: unknown, d = false): boolean {
  return typeof v === 'boolean' ? v : d
}

function fromPrismaServer(row: unknown): VlessServer {
  const r = asRec(row)
  const count = asRec(r._count)
  return makeServer({
    id: str(r.id),
    name: str(r.name),
    address: str(r.address),
    port: num(r.port, 443),
    uuid: str(r.uuid) || str(r.userId),
    encryption: str(r.encryption, 'none'),
    network: str(r.network, 'tcp'),
    flow: str(r.flow),
    sni: str(r.sni),
    is_active: bool(r.isActive),
    created_at: str(r.createdAt),
    updated_at: str(r.updatedAt),
    configs_count: num(count.configs),
    sessions_count: num(count.sessions),
    protocol: str(r.protocol, 'vless'),
    security: str(r.security, 'none'),
    ws_path: str(r.wsPath),
    ws_host: str(r.wsHost),
    grpc_service_name: str(r.grpcServiceName),
    reality_public_key: str(r.realityPublicKey),
    reality_short_id: str(r.realityShortId),
    tls_insecure: bool(r.tlsInsecure),
    alpn: str(r.alpn),
    utls_fingerprint: str(r.utlsFingerprint, 'chrome'),
    pin_sha256: str(r.pinSha256),
    server_ports: str(r.serverPorts),
    plugin: str(r.plugin),
    plugin_opts: str(r.pluginOpts),
    subscription_url: str(r.subscriptionUrl),
    mtu: num(r.mtu, 1420),
    dns_servers: str(r.dnsServers, 'https://1.1.1.1/dns-query,1.1.1.1'),
    routing: str(r.routing, 'bypass-lan'),
    alter_id: num(r.alterId),
    obfs: str(r.obfs),
    obfs_password: str(r.obfsPassword),
    up_mbps: num(r.upMbps),
    down_mbps: num(r.downMbps),
  })
}

function fromPrismaSession(row: unknown): Session {
  const r = asRec(row)
  const server = asRec(r.server)
  return {
    id: str(r.id),
    server_id: str(r.serverId) || str(r.server_id),
    connected_at: str(r.connectedAt) || str(r.connected_at),
    disconnected: str(r.disconnected),
    upload_bytes: num(r.uploadBytes, num(r.upload_bytes)),
    download_bytes: num(r.downloadBytes, num(r.download_bytes)),
    duration_sec: num(r.durationSec, num(r.duration_sec)),
    server_name: typeof server.name === 'string' ? server.name : null,
  }
}

function fromPrismaConfig(row: unknown): ServerConfig {
  const r = asRec(row)
  return {
    id: str(r.id),
    server_id: str(r.serverId) || str(r.server_id),
    name: str(r.name),
    mtu: num(r.mtu, 1420),
    dns_servers: str(r.dnsServers) || str(r.dns_servers, 'https://1.1.1.1/dns-query,1.1.1.1'),
    routing: str(r.routing, 'bypass-lan'),
    auto_connect: bool(r.autoConnect, bool(r.auto_connect)),
    kill_switch: bool(r.killSwitch, bool(r.kill_switch, true)),
    split_tunnel: bool(r.splitTunnel, bool(r.split_tunnel)),
    created_at: str(r.createdAt),
    updated_at: str(r.updatedAt),
  }
}

function toPrismaServerBody(s: VlessServer): Record<string, unknown> {
  return {
    name: s.name,
    address: s.address,
    port: s.port,
    userId: s.uuid,
    uuid: s.uuid,
    encryption: s.encryption,
    network: s.network,
    flow: s.flow,
    sni: s.sni,
    remarks: '',
    isActive: s.is_active,
    protocol: s.protocol,
    security: s.security,
    wsPath: s.ws_path,
    wsHost: s.ws_host,
    grpcServiceName: s.grpc_service_name,
    realityPublicKey: s.reality_public_key,
    realityShortId: s.reality_short_id,
    tlsInsecure: s.tls_insecure,
    alpn: s.alpn,
    utlsFingerprint: s.utls_fingerprint,
    pinSha256: s.pin_sha256,
    serverPorts: s.server_ports,
    plugin: s.plugin,
    pluginOpts: s.plugin_opts,
    subscriptionUrl: s.subscription_url,
    mtu: s.mtu,
    dnsServers: s.dns_servers,
    routing: s.routing,
    alterId: s.alter_id,
    obfs: s.obfs,
    obfsPassword: s.obfs_password,
    upMbps: s.up_mbps,
    downMbps: s.down_mbps,
  }
}

async function fetchJson(r: Response): Promise<unknown> {
  if (r.ok) return r.json().catch(() => null)
  const data = (await r.json().catch(() => null)) as Rec | null
  throw new Error(str(data?.error) || `Request failed (${r.status})`)
}

const BROWSER_SETTINGS_KEY = 'vision-browser-app-settings'

// ---------------------------------------------------------------------------
// App Settings & System Commands
// ---------------------------------------------------------------------------

export async function getAppSettings(): Promise<AppSettings> {
  if (isTauri) {
    return invoke<AppSettings>('get_app_settings')
  }
  try {
    const raw = localStorage.getItem(BROWSER_SETTINGS_KEY)
    if (raw) return { ...DEFAULT_APP_SETTINGS, ...JSON.parse(raw) }
  } catch {}
  return { ...DEFAULT_APP_SETTINGS }
}

export async function saveAppSettings(settings: AppSettings): Promise<AppSettings> {
  if (isTauri) {
    return invoke<AppSettings>('save_app_settings', { settings })
  }
  try {
    localStorage.setItem(BROWSER_SETTINGS_KEY, JSON.stringify(settings))
  } catch {}
  return settings
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (isTauri) {
    return invoke<boolean>('get_autostart_enabled')
  }
  return false
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  if (isTauri) {
    return invoke<boolean>('set_autostart_enabled', { enabled })
  }
  return enabled
}

export async function getSystemInfo(): Promise<SystemInfo> {
  if (isTauri) {
    return invoke<SystemInfo>('get_system_info')
  }
  return {
    platform: 'browser',
    arch: 'web',
    is_elevated: false,
    singbox_version: null,
  }
}

export async function quitApp(): Promise<void> {
  if (isTauri) {
    await invoke('quit_app')
  }
}

// ---------------------------------------------------------------------------
// VPN Commands
// ---------------------------------------------------------------------------

export async function vpnConnect(serverId: string): Promise<string> {
  if (isTauri) {
    return invoke<string>('vpn_connect', { serverId })
  }
  const r = await fetch('/api/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serverId }),
  })
  const data = asRec(await fetchJson(r))
  const session = asRec(data.session)
  return str(data.id) || str(session.id)
}

export async function vpnConnectFastest(): Promise<ConnectFastestResult> {
  if (isTauri) {
    return invoke<ConnectFastestResult>('vpn_connect_fastest')
  }
  const servers = await listServers()
  if (servers.length === 0) throw new Error('No servers available')
  const first = servers[0]
  await activateServer(first.id)
  const sid = await vpnConnect(first.id)
  return { server_id: first.id, server_name: first.name, latency_ms: 42, session_id: sid }
}

export async function vpnDisconnect(
  sessionId: string,
  durationSec: number,
  uploadBytes: number,
  downloadBytes: number,
): Promise<void> {
  if (isTauri) {
    await invoke('vpn_disconnect')
    return
  }
  await fetchJson(
    await fetch(`/api/sessions/${sessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        disconnected: true,
        durationSec,
        uploadBytes,
        downloadBytes,
      }),
    }),
  )
}

export async function vpnStatus(): Promise<VpnStatus> {
  if (isTauri) {
    return invoke<VpnStatus>('vpn_status')
  }
  return {
    connected: false,
    server_id: null,
    server_name: null,
    session_id: null,
    connected_at: null,
    connection_mode: 'proxy',
    upload_bytes: 0,
    download_bytes: 0,
    up_bps: 0,
    down_bps: 0,
  }
}

export async function listenVpnStatus(
  callback: (status: VpnStatus) => void,
): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<VpnStatus>('vpn-status-changed', (e) => callback(e.payload))
  }
  return () => {}
}

export async function listenTraffic(
  callback: (traffic: TrafficEvent) => void,
): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<TrafficEvent>('vpn-traffic', (e) => callback(e.payload))
  }
  return () => {}
}

export async function listenAutoSwitch(
  callback: (ev: AutoSwitchEvent) => void,
): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<AutoSwitchEvent>('vpn-auto-switched', (e) => callback(e.payload))
  }
  return () => {}
}

export async function listenSettingsChanged(
  callback: (settings: AppSettings) => void,
): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<AppSettings>('settings-changed', (e) => callback(e.payload))
  }
  return () => {}
}

export async function listenActiveServerChanged(
  callback: (serverId: string) => void,
): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<string>('active-server-changed', (e) => callback(e.payload))
  }
  return () => {}
}

export async function listenImportUriRequested(
  callback: (uri: string) => void,
): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<string>('import-uri-requested', (e) => callback(e.payload))
  }
  return () => {}
}

export async function listenSubscriptionsUpdated(
  callback: (payload: { subscriptions: number; imported: number }) => void,
): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<{ subscriptions: number; imported: number }>(
      'subscriptions-updated',
      (e) => callback(e.payload),
    )
  }
  return () => {}
}

export async function listenSleepDisconnected(
  callback: () => void,
): Promise<UnlistenFn> {
  if (isTauri) {
    return listen('vpn-sleep-disconnected', () => callback())
  }
  return () => {}
}

export async function listenWifiEvent(
  callback: (payload: { action: 'connected' | 'disconnected'; ssid: string }) => void,
): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<{ action: 'connected' | 'disconnected'; ssid: string }>(
      'vpn-wifi-event',
      (e) => callback(e.payload),
    )
  }
  return () => {}
}

// ---------------------------------------------------------------------------
// Multi-Core, Clash API Inspector, Recovery, Deep Links & Sync
// ---------------------------------------------------------------------------

export async function getInstalledCores(): Promise<CoreStatus[]> {
  if (isTauri) {
    return invoke<CoreStatus[]>('get_installed_cores')
  }
  return [
    {
      core: 'sing-box',
      name: 'sing-box',
      installed: true,
      version: '1.14.8',
      path: null,
      managed: false,
      supported_on_platform: true,
    },
    {
      core: 'xray',
      name: 'Xray-core',
      installed: false,
      version: null,
      path: null,
      managed: false,
      supported_on_platform: true,
    },
    {
      core: 'mihomo',
      name: 'Mihomo (Clash Meta)',
      installed: false,
      version: null,
      path: null,
      managed: false,
      supported_on_platform: true,
    },
  ]
}

export async function checkCoreUpdates(core?: string): Promise<CoreUpdateInfo[]> {
  if (isTauri) {
    return invoke<CoreUpdateInfo[]>('check_core_updates', { core: core ?? null })
  }
  return []
}

export async function downloadCoreBinary(core: string): Promise<CoreDownloadResult> {
  if (isTauri) {
    return invoke<CoreDownloadResult>('download_core_binary', { core })
  }
  throw new Error('Core downloads require the Vision desktop app')
}

export async function getClashConnections(): Promise<ClashConnection[]> {
  if (isTauri) {
    return invoke<ClashConnection[]>('get_clash_connections')
  }
  return []
}

export async function closeClashConnection(id?: string): Promise<void> {
  if (isTauri) {
    await invoke('close_clash_connection', { id: id ?? null })
  }
}

export async function getRuntimeMetrics(): Promise<RuntimeMetrics> {
  if (isTauri) {
    return invoke<RuntimeMetrics>('get_runtime_metrics')
  }
  return {
    core_engine: 'sing-box',
    connected: false,
    memory_inuse_bytes: 0,
    active_connections: 0,
    wifi_ssid: null,
  }
}

export async function resetNetwork(): Promise<string[]> {
  if (isTauri) {
    return invoke<string[]>('reset_network')
  }
  return ['Browser preview: network reset is a desktop command']
}

export async function getCurrentWifiSsid(): Promise<string | null> {
  if (isTauri) {
    return invoke<string | null>('get_current_wifi_ssid')
  }
  return null
}

export async function registerUrlSchemes(): Promise<string[]> {
  if (isTauri) {
    return invoke<string[]>('register_url_schemes')
  }
  return ['vision://', 'happ://', 'vless://']
}

export async function takePendingDeepLink(): Promise<string | null> {
  if (isTauri) {
    return invoke<string | null>('take_pending_deep_link')
  }
  return null
}

export async function importDeepLink(uri: string): Promise<SubscriptionResult> {
  if (isTauri) {
    return invoke<SubscriptionResult>('import_deep_link', { uri })
  }
  return importBulkUris(uri)
}

export async function clearDnsCache(): Promise<string> {
  if (isTauri) {
    return invoke<string>('clear_dns_cache')
  }
  return 'DNS cache cleared'
}

export async function refreshGeoRulesets(): Promise<string> {
  if (isTauri) {
    return invoke<string>('refresh_geo_rulesets')
  }
  return 'Geo rule-sets reset'
}

export async function exportFullBackup(): Promise<string> {
  if (isTauri) {
    return invoke<string>('export_full_backup')
  }
  const [settings, servers] = await Promise.all([getAppSettings(), listServers()])
  return JSON.stringify(
    { version: '3.0.0', exported_at: new Date().toISOString(), settings, subscriptions: [], servers },
    null,
    2,
  )
}

export async function importFullBackup(json: string): Promise<RestoreResult> {
  if (isTauri) {
    return invoke<RestoreResult>('import_full_backup', { json })
  }
  const parsed = JSON.parse(json) as { settings?: AppSettings }
  if (parsed.settings) await saveAppSettings({ ...DEFAULT_APP_SETTINGS, ...parsed.settings })
  return { servers_restored: 0, subscriptions_restored: 0 }
}

export async function webdavSyncPush(): Promise<string> {
  if (isTauri) {
    return invoke<string>('webdav_sync_push')
  }
  throw new Error('WebDAV sync requires the Vision app')
}

export async function webdavSyncPull(): Promise<RestoreResult> {
  if (isTauri) {
    return invoke<RestoreResult>('webdav_sync_pull')
  }
  throw new Error('WebDAV sync requires the Vision app')
}

// ---------------------------------------------------------------------------
// Server Commands
// ---------------------------------------------------------------------------

export async function listServers(): Promise<VlessServer[]> {
  if (isTauri) {
    return invoke<VlessServer[]>('list_servers')
  }
  const r = await fetch('/api/servers')
  if (!r.ok) throw new Error('Failed to list servers')
  const rows = (await r.json()) as unknown[]
  return rows.map(fromPrismaServer)
}

export async function createServer(server: VlessServer): Promise<VlessServer> {
  if (isTauri) {
    return invoke<VlessServer>('create_server', { server })
  }
  const r = await fetch('/api/servers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(toPrismaServerBody(server)),
  })
  return fromPrismaServer(await fetchJson(r))
}

export async function updateServer(server: VlessServer): Promise<VlessServer> {
  if (isTauri) {
    return invoke<VlessServer>('update_server', { server })
  }
  const r = await fetch(`/api/servers/${server.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(toPrismaServerBody(server)),
  })
  const data = await fetchJson(r)
  return data ? fromPrismaServer(data) : server
}

export async function deleteServer(id: string): Promise<void> {
  if (isTauri) {
    await invoke('delete_server', { id })
    return
  }
  await fetchJson(await fetch(`/api/servers/${id}`, { method: 'DELETE' }))
}

export async function activateServer(id: string): Promise<void> {
  if (isTauri) {
    await invoke('activate_server', { id })
    return
  }
  await fetchJson(await fetch(`/api/servers/${id}/activate`, { method: 'POST' }))
}

export async function getActiveServer(): Promise<VlessServer | null> {
  if (isTauri) {
    return invoke<VlessServer | null>('get_active_server')
  }
  const servers = await listServers()
  return servers.find((s) => s.is_active) ?? null
}

export async function importVlessKey(uri: string): Promise<VlessServer> {
  if (isTauri) {
    const server = await invoke<VlessServer>('import_vless_key', { uri })
    return createServer(server)
  }
  const r = await fetch('/api/servers/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: uri }),
  })
  const data = asRec(await fetchJson(r))
  return fromPrismaServer(data.server ?? data)
}

export async function importBulkUris(text: string): Promise<SubscriptionResult> {
  if (isTauri) {
    return invoke<SubscriptionResult>('import_bulk_uris', { text })
  }
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.includes('://'))
  const servers: VlessServer[] = []
  const errors: string[] = []
  for (const line of lines) {
    try {
      servers.push(await importVlessKey(line))
    } catch (e) {
      errors.push(String(e))
    }
  }
  return {
    imported: servers.length,
    failed: errors.length,
    servers,
    errors,
    warnings: [],
    subscription: null,
  }
}

export async function exportServerUri(id: string): Promise<string> {
  if (isTauri) {
    return invoke<string>('export_server_uri', { id })
  }
  const servers = await listServers()
  const s = servers.find((x) => x.id === id)
  if (!s) throw new Error('Server not found')
  return `${s.protocol}://${s.uuid}@${s.address}:${s.port}#${encodeURIComponent(s.name)}`
}

export async function previewSingboxConfig(id: string): Promise<string> {
  if (isTauri) {
    return invoke<string>('preview_singbox_config', { id })
  }
  return JSON.stringify({ note: 'sing-box config preview requires desktop app' }, null, 2)
}

export async function pingServer(id: string): Promise<number> {
  if (isTauri) {
    return invoke<number>('ping_server', { id })
  }
  const d = asRec(await fetchJson(await fetch(`/api/servers/${id}/ping`, { method: 'POST' })))
  const latency = num(d.latencyMs, NaN)
  if (!Number.isFinite(latency)) throw new Error('Ping failed')
  return latency
}

export async function pingAllServers(): Promise<ServerPingResult[]> {
  if (isTauri) {
    return invoke<ServerPingResult[]>('ping_all_servers')
  }
  const servers = await listServers()
  return Promise.all(
    servers.map(async (s) => {
      try {
        const ms = await pingServer(s.id)
        return { id: s.id, latency_ms: ms, error: null }
      } catch (e) {
        return { id: s.id, latency_ms: null, error: String(e) }
      }
    }),
  )
}

export async function checkIpInfo(): Promise<IpInfo> {
  if (isTauri) {
    return invoke<IpInfo>('check_ip_info')
  }
  const r = await fetch('https://ipwho.is/')
  if (!r.ok) throw new Error('IP check failed')
  const d = asRec(await r.json())
  const conn = asRec(d.connection)
  return {
    ip: str(d.ip),
    country: str(d.country),
    country_code: str(d.country_code),
    city: str(d.city),
    isp: str(conn.isp),
  }
}

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

export async function importSubscription(url: string): Promise<SubscriptionResult> {
  if (isTauri) {
    return invoke<SubscriptionResult>('import_subscription', { url })
  }
  const r = await fetch(url)
  if (!r.ok) throw new Error('Failed to fetch subscription')
  const text = await r.text()
  return importBulkUris(text)
}

export async function listSubscriptions(): Promise<SubscriptionInfo[]> {
  if (isTauri) {
    return invoke<SubscriptionInfo[]>('list_subscriptions')
  }
  return []
}

export async function refreshAllSubscriptions(): Promise<number> {
  if (isTauri) {
    return invoke<number>('refresh_all_subscriptions')
  }
  return 0
}

export async function deleteSubscription(
  url: string,
  deleteServers: boolean,
): Promise<void> {
  if (isTauri) {
    await invoke('delete_subscription', { url, deleteServers })
  }
}

// ---------------------------------------------------------------------------
// Per-server Configs
// ---------------------------------------------------------------------------

export async function listServerConfigs(serverId: string): Promise<ServerConfig[]> {
  if (isTauri) {
    return invoke<ServerConfig[]>('list_server_configs', { serverId })
  }
  const rows = (await fetchJson(
    await fetch(`/api/servers/${serverId}/configs`),
  )) as unknown[]
  return Array.isArray(rows) ? rows.map(fromPrismaConfig) : []
}

export async function saveServerConfig(config: ServerConfig): Promise<ServerConfig> {
  if (isTauri) {
    return invoke<ServerConfig>('save_server_config', { config })
  }
  const isNew = !config.id
  const url = isNew
    ? `/api/servers/${config.server_id}/configs`
    : `/api/servers/${config.server_id}/configs/${config.id}`
  const r = await fetch(url, {
    method: isNew ? 'POST' : 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: config.name,
      mtu: config.mtu,
      dnsServers: config.dns_servers,
      routing: config.routing,
      autoConnect: config.auto_connect,
      killSwitch: config.kill_switch,
      splitTunnel: config.split_tunnel,
    }),
  })
  const data = await fetchJson(r)
  return data ? fromPrismaConfig(data) : config
}

export async function deleteServerConfig(id: string, serverId?: string): Promise<void> {
  if (isTauri) {
    await invoke('delete_server_config', { id })
    return
  }
  await fetchJson(
    await fetch(`/api/servers/${serverId}/configs/${id}`, { method: 'DELETE' }),
  )
}

// ---------------------------------------------------------------------------
// Sessions & Logs
// ---------------------------------------------------------------------------

export async function listSessions(range?: string): Promise<Session[]> {
  if (isTauri) {
    return invoke<Session[]>('list_sessions', { range: range ?? 'all' })
  }
  const data = await fetchJson(await fetch(`/api/sessions?range=${range ?? 'all'}`))
  const rows = Array.isArray(data) ? data : ((asRec(data).sessions as unknown[]) ?? [])
  return rows.map(fromPrismaSession)
}

export async function getSessionStats(range?: string): Promise<SessionStats> {
  if (isTauri) {
    return invoke<SessionStats>('get_session_stats', { range: range ?? 'all' })
  }
  const data = asRec(await fetchJson(await fetch(`/api/sessions?range=${range ?? 'all'}`)))
  const s = asRec(data.stats)
  return {
    total_upload: num(s.total_upload, num(s.totalUpload)),
    total_download: num(s.total_download, num(s.totalDownload)),
    total_duration: num(s.total_duration, num(s.totalDuration)),
    count: num(s.count),
  }
}

export async function getLogs(): Promise<string[]> {
  if (isTauri) {
    return invoke<string[]>('get_logs')
  }
  return []
}

export async function clearLogs(): Promise<void> {
  if (isTauri) {
    await invoke('clear_logs')
  }
}

export async function listenLogs(callback: (line: string) => void): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<string>('singbox-log', (event) => callback(event.payload))
  }
  return () => {}
}
