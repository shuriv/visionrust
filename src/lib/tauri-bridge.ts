// tauri-bridge.ts — Frontend → backend bridge.
//
// Detects whether the app is running inside Tauri (desktop) or in a plain
// browser (web preview). When in Tauri, calls the Rust commands that manage
// sing-box + SQLite. When in a browser, falls back to the HTTP API routes
// (the simulated demo backend) so the preview still works.
//
// There is ONE canonical data model here (snake_case, mirroring the Rust
// structs in src-tauri/src/config.rs + storage.rs). Browser/Prisma rows
// (camelCase) are adapted into it at this boundary — views must never
// depend on which backend produced the data.

import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

// ---------------------------------------------------------------------------
// Environment detection
// ---------------------------------------------------------------------------

/** True when running inside a Tauri desktop window. */
export const isTauri =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

// ---------------------------------------------------------------------------
// Canonical types — mirror the Rust structs exactly
// ---------------------------------------------------------------------------

export interface VlessServer {
  id: string
  name: string
  address: string
  port: number
  uuid: string // VLESS/VMess UUID, password for Trojan/Hysteria2, SS password
  encryption: string // VLESS encryption, VMess security, or SS method
  network: string // tcp | ws | grpc | http | httpupgrade
  flow: string // VLESS flow (e.g. xtls-rprx-vision)
  sni: string
  security: string // tls | reality | none
  ws_path: string
  ws_host: string
  grpc_service_name: string
  reality_public_key: string
  reality_short_id: string
  mtu: number
  dns_servers: string // comma-separated
  routing: string // bypass-lan | global | bypass-cn
  protocol: string // vless | vmess | shadowsocks | trojan | hysteria2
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
  subscription_url: string
  is_active: boolean
  created_at: string
  updated_at: string
  configs_count: number
  sessions_count: number
}

export interface VpnStatus {
  connected: boolean
  server_id: string | null
  session_id: string | null
  connected_at: number | null // seconds (backend) — convert to ms if needed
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

/** Build a complete canonical server from defaults + overrides. */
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
    dns_servers: '1.1.1.1,8.8.8.8',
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
    subscription_url: '',
    is_active: false,
    created_at: '',
    updated_at: '',
    configs_count: 0,
    sessions_count: 0,
    ...partial,
  }
}

// ---------------------------------------------------------------------------
// Prisma (browser backend) → canonical adapters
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
    // Prisma keeps both userId and uuid in sync; uuid is canonical.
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
    dns_servers: str(r.dnsServers, '1.1.1.1,8.8.8.8'),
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
    disconnected: str(r.disconnected) ?? '',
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
    dns_servers: str(r.dnsServers) || str(r.dns_servers, '1.1.1.1,8.8.8.8'),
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

/**
 * Parse a fetch Response: on success return parsed JSON (null for empty
 * bodies like 204); on failure throw the server's `{error}` message when
 * present so API errors are never silently swallowed.
 */
async function fetchJson(r: Response): Promise<unknown> {
  if (r.ok) return r.json().catch(() => null)
  const data = (await r.json().catch(() => null)) as Rec | null
  throw new Error(str(data?.error) || `Request failed (${r.status})`)
}

// ---------------------------------------------------------------------------
// VPN commands
// ---------------------------------------------------------------------------

export async function vpnConnect(serverId: string): Promise<string> {
  if (isTauri) {
    return invoke<string>('vpn_connect', { serverId })
  }
  // Browser fallback: create a session row via the HTTP API.
  const r = await fetch('/api/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serverId }),
  })
  const data = asRec(await fetchJson(r))
  const session = asRec(data.session)
  return str(data.id) || str(session.id)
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
  return { connected: false, server_id: null, session_id: null, connected_at: null }
}

/**
 * Subscribe to backend VPN status changes (connect, disconnect, and —
 * critically — unexpected sing-box exit). Returns an unlisten function.
 * Must be registered at app level, not inside a sector view that unmounts.
 */
export async function listenVpnStatus(
  callback: (status: VpnStatus) => void,
): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<VpnStatus>('vpn-status-changed', (event) => {
      callback(event.payload)
    })
  }
  return () => {}
}

// ---------------------------------------------------------------------------
// Server commands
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
    // Rust parses the URI and returns a VlessServer (not yet saved to DB).
    const server = await invoke<VlessServer>('import_vless_key', { uri })
    return createServer(server)
  }
  const r = await fetch('/api/servers/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: uri }),
  })
  const data = asRec(await fetchJson(r))
  // The import route wraps the record: { server, parsed }.
  return fromPrismaServer(data.server ?? data)
}

/** TCP-connect latency in milliseconds. Throws on failure. */
export async function pingServer(id: string): Promise<number> {
  if (isTauri) {
    return invoke<number>('ping_server', { id })
  }
  const d = asRec(await fetchJson(await fetch(`/api/servers/${id}/ping`, { method: 'POST' })))
  const latency = num(d.latencyMs, NaN)
  if (!Number.isFinite(latency)) throw new Error('Ping failed')
  return latency
}

// ---------------------------------------------------------------------------
// Per-server config commands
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
// Subscription import — fetch a URL and import all servers from it
// ---------------------------------------------------------------------------

export interface SubscriptionResult {
  imported: number
  failed: number
  servers: VlessServer[]
  errors: string[]
  warnings: string[]
}

export async function importSubscription(url: string): Promise<SubscriptionResult> {
  if (isTauri) {
    return invoke<SubscriptionResult>('import_subscription', { url })
  }
  // Browser fallback: fetch the URL from the browser, parse vless:// lines.
  // (Desktop mode uses the full Rust parser for all protocols + Xray JSON.)
  const r = await fetch(url)
  if (!r.ok) throw new Error('Failed to fetch subscription')
  const text = await r.text()

  let content = text
  try {
    // Accept URL-safe alphabet and missing padding (common in panels).
    const normalized = text.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const decoded = atob(padded)
    if (decoded.includes('vless://')) content = decoded
  } catch {
    // not base64 — use raw text
  }

  const servers: VlessServer[] = []
  const errors: string[] = []
  let failed = 0

  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (trimmed.startsWith('vless://')) {
      try {
        const u = new URL(trimmed)
        const server = makeServer({
          id: crypto.randomUUID(),
          name: decodeURIComponent(u.hash.slice(1)) || `${u.hostname}:${u.port}`,
          address: u.hostname,
          port: Number(u.port) || 443,
          uuid: decodeURIComponent(u.username),
          encryption: u.searchParams.get('encryption') || 'none',
          network: u.searchParams.get('type') || 'tcp',
          flow: u.searchParams.get('flow') || '',
          sni: u.searchParams.get('sni') || '',
          security: u.searchParams.get('security') || 'none',
          ws_path: u.searchParams.get('path') || '',
          ws_host: u.searchParams.get('host') || '',
          grpc_service_name: u.searchParams.get('serviceName') || '',
          reality_public_key: u.searchParams.get('pbk') || '',
          reality_short_id: u.searchParams.get('sid') || '',
          tls_insecure: ['1', 'true'].includes(
            (u.searchParams.get('allowInsecure') || '').toLowerCase(),
          ),
          alpn: u.searchParams.get('alpn') || '',
          utls_fingerprint: u.searchParams.get('fp') || 'chrome',
        })
        servers.push(await createServer(server))
      } catch (e) {
        failed++
        errors.push(`Failed to parse: ${e}`)
      }
    } else if (trimmed.includes('://')) {
      failed++
      errors.push(`Unsupported link: ${trimmed.split('://')[0]}`)
    }
  }

  return { imported: servers.length, failed, servers, errors, warnings: [] }
}

// ---------------------------------------------------------------------------
// Session commands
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

// ---------------------------------------------------------------------------
// Log commands — real-time sing-box log streaming (Tauri only)
// ---------------------------------------------------------------------------

/** Fetch all buffered log lines. */
export async function getLogs(): Promise<string[]> {
  if (isTauri) {
    return invoke<string[]>('get_logs')
  }
  return []
}

/** Clear the log buffer. */
export async function clearLogs(): Promise<void> {
  if (isTauri) {
    await invoke('clear_logs')
  }
}

/**
 * Subscribe to real-time sing-box log events.
 * Returns an unlisten function — call it to stop listening.
 * Only works in Tauri; in browser preview the callback is never called.
 */
export async function listenLogs(callback: (line: string) => void): Promise<UnlistenFn> {
  if (isTauri) {
    return listen<string>('singbox-log', (event) => {
      callback(event.payload)
    })
  }
  return () => {}
}
