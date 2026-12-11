'use client'

// Vision VPN — Servers & Subscriptions view.
// Unified URI / bulk / subscription import, subscription quota cards,
// parallel latency testing, auto-connect fastest, search/filter/sort,
// QR code & URI sharing, sing-box JSON preview, and 7-protocol editor.

import { useId, useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { motion, AnimatePresence } from 'motion/react'
import { renderSVG } from 'uqr'
import {
  Plus,
  Download,
  ClipboardPaste,
  MoreVertical,
  Pencil,
  Trash2,
  Star,
  Settings2,
  Activity,
  ChevronDown,
  Loader2,
  Zap,
  RefreshCw,
  QrCode,
  Copy,
  FileJson,
  Search,
  Gauge,
  Globe,
} from 'lucide-react'

import { useT } from '@/lib/i18n-react'
import { useVisionStore } from '@/lib/store'
import { formatBytes, formatExpiry } from '@/lib/format'
import {
  listServers as bridgeListServers,
  importBulkUris as bridgeImportBulk,
  activateServer as bridgeActivateServer,
  deleteServer as bridgeDeleteServer,
  createServer as bridgeCreateServer,
  updateServer as bridgeUpdateServer,
  importSubscription as bridgeImportSubscription,
  listSubscriptions as bridgeListSubscriptions,
  refreshAllSubscriptions as bridgeRefreshAllSubs,
  deleteSubscription as bridgeDeleteSubscription,
  pingServer as bridgePingServer,
  pingAllServers as bridgePingAll,
  vpnConnect as bridgeVpnConnect,
  vpnConnectFastest as bridgeVpnConnectFastest,
  exportServerUri as bridgeExportUri,
  previewSingboxConfig as bridgePreviewJson,
  listServerConfigs as bridgeListServerConfigs,
  saveServerConfig as bridgeSaveServerConfig,
  deleteServerConfig as bridgeDeleteServerConfig,
  makeServer,
  type VlessServer,
  type ServerConfig,
  type SubscriptionInfo,
} from '@/lib/tauri-bridge'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select'

type Server = VlessServer
type Config = ServerConfig
type SortKey = 'default' | 'latency' | 'name' | 'protocol'

interface ServerFormValues {
  name: string
  address: string
  port: string
  uuid: string
  protocol: string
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
  tls_insecure: boolean
  alpn: string
  utls_fingerprint: string
  obfs: string
  obfs_password: string
  up_mbps: string
  down_mbps: string
  server_ports: string
  tuic_congestion_control: string
  tuic_udp_relay_mode: string
  wg_public_key: string
  wg_preshared_key: string
  wg_local_address: string
  wg_reserved: string
  routing: string
  dns_servers: string
  mtu: string
}

const NETWORKS = ['tcp', 'ws', 'grpc', 'http', 'httpupgrade'] as const
const PROTOCOLS = [
  'vless',
  'vmess',
  'shadowsocks',
  'trojan',
  'hysteria2',
  'tuic',
  'wireguard',
] as const
const SECURITIES = ['none', 'tls', 'reality'] as const
const ROUTINGS = [
  { value: 'bypass-lan', labelKey: 'servers.routingBypassLan' },
  { value: 'bypass-ru', labelKey: 'servers.routingBypassRu' },
  { value: 'bypass-cn', labelKey: 'servers.routingBypassCn' },
  { value: 'global', labelKey: 'servers.routingGlobal' },
] as const

const EMPTY_FORM: ServerFormValues = {
  name: '',
  address: '',
  port: '443',
  uuid: '',
  protocol: 'vless',
  encryption: 'none',
  network: 'tcp',
  flow: '',
  sni: '',
  security: 'tls',
  ws_path: '',
  ws_host: '',
  grpc_service_name: '',
  reality_public_key: '',
  reality_short_id: '',
  tls_insecure: false,
  alpn: '',
  utls_fingerprint: 'chrome',
  obfs: '',
  obfs_password: '',
  up_mbps: '0',
  down_mbps: '0',
  server_ports: '',
  tuic_congestion_control: 'bbr',
  tuic_udp_relay_mode: 'native',
  wg_public_key: '',
  wg_preshared_key: '',
  wg_local_address: '10.0.0.2/32',
  wg_reserved: '',
  routing: 'bypass-lan',
  dns_servers: 'https://1.1.1.1/dns-query,1.1.1.1',
  mtu: '1420',
}

function formFields(form: ServerFormValues): Partial<VlessServer> {
  const mtuNum = Number(form.mtu)
  const isAlwaysTls =
    form.protocol === 'trojan' ||
    form.protocol === 'hysteria2' ||
    form.protocol === 'tuic'
  return {
    name: form.name.trim(),
    address: form.address.trim(),
    port: Number(form.port),
    uuid: form.uuid.trim(),
    protocol: form.protocol,
    encryption: form.encryption,
    network: form.network,
    flow: form.flow,
    sni: form.sni,
    security: isAlwaysTls ? 'tls' : form.security,
    ws_path: form.ws_path,
    ws_host: form.ws_host,
    grpc_service_name: form.grpc_service_name,
    reality_public_key: form.reality_public_key,
    reality_short_id: form.reality_short_id,
    tls_insecure: form.tls_insecure,
    alpn: form.alpn,
    utls_fingerprint: form.utls_fingerprint.trim() || 'chrome',
    obfs: form.obfs.trim(),
    obfs_password: form.obfs_password,
    up_mbps: Math.max(0, Number(form.up_mbps) || 0),
    down_mbps: Math.max(0, Number(form.down_mbps) || 0),
    server_ports: form.server_ports.trim(),
    tuic_congestion_control: form.tuic_congestion_control || 'bbr',
    tuic_udp_relay_mode: form.tuic_udp_relay_mode || 'native',
    wg_private_key: form.protocol === 'wireguard' ? form.uuid.trim() : '',
    wg_public_key: form.wg_public_key.trim(),
    wg_preshared_key: form.wg_preshared_key.trim(),
    wg_local_address: form.wg_local_address.trim(),
    wg_reserved: form.wg_reserved.trim(),
    routing: form.routing,
    dns_servers: form.dns_servers.trim() || 'https://1.1.1.1/dns-query,1.1.1.1',
    mtu: Number.isFinite(mtuNum) && mtuNum >= 576 && mtuNum <= 9000 ? mtuNum : 1420,
  }
}

function protocolLabel(protocol?: string): string {
  switch ((protocol ?? 'vless').toLowerCase()) {
    case 'vmess':
      return 'VMess'
    case 'shadowsocks':
    case 'ss':
      return 'SS'
    case 'trojan':
      return 'Trojan'
    case 'hysteria2':
    case 'hy2':
      return 'HY2'
    case 'tuic':
      return 'TUIC'
    case 'wireguard':
    case 'wg':
      return 'WG'
    default:
      return 'VLESS'
  }
}

function protocolColor(protocol?: string): string {
  switch ((protocol ?? 'vless').toLowerCase()) {
    case 'vmess':
      return '#6366f1'
    case 'shadowsocks':
    case 'ss':
      return '#0ea5e9'
    case 'trojan':
      return '#a855f7'
    case 'hysteria2':
    case 'hy2':
      return '#f59e0b'
    case 'tuic':
      return '#10b981'
    case 'wireguard':
    case 'wg':
      return '#ec4899'
    default:
      return '#ff6333'
  }
}

// ---------------------------------------------------------------------------
// ServersView
// ---------------------------------------------------------------------------

export function ServersView() {
  const { t, locale } = useT()
  const qc = useQueryClient()
  const activeServerId = useVisionStore((s) => s.activeServerId)
  const setActiveServerId = useVisionStore((s) => s.setActiveServerId)
  const connState = useVisionStore((s) => s.connState)
  const setConnState = useVisionStore((s) => s.setConnState)
  const setConnectedAt = useVisionStore((s) => s.setConnectedAt)
  const pingMs = useVisionStore((s) => s.pingMs)
  const setPing = useVisionStore((s) => s.setPing)
  const setPingsBatch = useVisionStore((s) => s.setPingsBatch)
  const removePing = useVisionStore((s) => s.removePing)

  const [importInput, setImportInput] = useState('')
  const [importing, setImporting] = useState(false)
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState<SortKey>('default')
  const [groupFilter, setGroupFilter] = useState<string>('all')
  const [addOpen, setAddOpen] = useState(false)
  const [configureServer, setConfigureServer] = useState<Server | null>(null)
  const [deleteServer, setDeleteServer] = useState<Server | null>(null)
  const [deleteSub, setDeleteSub] = useState<SubscriptionInfo | null>(null)
  const [shareData, setShareData] = useState<{ name: string; uri: string } | null>(null)
  const [jsonPreview, setJsonPreview] = useState<{ name: string; json: string } | null>(null)
  const [pinging, setPinging] = useState<Set<string>>(() => new Set())
  const [testingAll, setTestingAll] = useState(false)
  const [connectingFastest, setConnectingFastest] = useState(false)
  const [refreshingSubUrl, setRefreshingSubUrl] = useState<string | null>(null)

  const { data: servers = [], isLoading } = useQuery({
    queryKey: ['servers'],
    queryFn: bridgeListServers,
  })

  const { data: subscriptions = [] } = useQuery({
    queryKey: ['subscriptions'],
    queryFn: bridgeListSubscriptions,
  })

  const activateMut = useMutation({
    mutationFn: async (id: string) => {
      await bridgeActivateServer(id)
      setActiveServerId(id)
      if (connState === 'connected') {
        setConnState('connecting')
        await bridgeVpnConnect(id)
        setConnectedAt(Date.now())
        setConnState('connected')
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['servers'] })
    },
    onError: (e) => {
      if (connState === 'connecting') setConnState('disconnected')
      toast.error(e instanceof Error ? e.message : t('common.error'))
    },
  })

  const deleteMut = useMutation({
    mutationFn: bridgeDeleteServer,
    onSuccess: (_data, id) => {
      if (id === activeServerId) setActiveServerId(null)
      removePing(id)
      qc.invalidateQueries({ queryKey: ['servers'] })
      qc.invalidateQueries({ queryKey: ['subscriptions'] })
      toast.success(t('servers.deleted'))
      setDeleteServer(null)
    },
    onError: () => toast.error(t('common.error')),
  })

  // Unified smart import: handles subscription URLs, single URIs, multi-line URIs, or base64 blocks!
  async function handleSmartImport(rawOverride?: string) {
    const raw = (rawOverride ?? importInput).trim()
    if (!raw) return
    setImporting(true)
    try {
      const isSingleHttpUrl =
        !raw.includes('\n') &&
        (raw.startsWith('https://') || raw.startsWith('http://'))
      const res = isSingleHttpUrl
        ? await bridgeImportSubscription(raw)
        : await bridgeImportBulk(raw)

      qc.invalidateQueries({ queryKey: ['servers'] })
      qc.invalidateQueries({ queryKey: ['subscriptions'] })

      if (res.imported > 0) {
        const msg = isSingleHttpUrl
          ? `${t('servers.subscriptionImported')} (${res.imported})`
          : res.imported === 1
            ? t('servers.imported')
            : `${res.imported} ${t('servers.importedMany')}`
        toast.success(msg)
        setImportInput('')
      } else {
        toast.error(
          isSingleHttpUrl ? t('servers.subscriptionNone') : t('servers.parseError'),
        )
      }
      if (res.failed > 0) {
        toast.warning(`${res.failed} ${t('servers.subscriptionFailedCount')}`)
      }
      for (const w of res.warnings ?? []) {
        toast.warning(w)
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('servers.parseError'))
    } finally {
      setImporting(false)
    }
  }

  async function handlePasteAndImport() {
    try {
      const text = (await navigator.clipboard.readText()).trim()
      if (!text) {
        toast.error(t('servers.parseError'))
        return
      }
      setImportInput(text)
      await handleSmartImport(text)
    } catch {
      toast.error(t('servers.parseError'))
    }
  }

  function handlePing(id: string) {
    setPinging((prev) => new Set(prev).add(id))
    bridgePingServer(id)
      .then((ms) => setPing(id, ms))
      .catch(() => {
        setPing(id, null)
        toast.error(t('servers.timeout'))
      })
      .finally(() => {
        setPinging((prev) => {
          const next = new Set(prev)
          next.delete(id)
          return next
        })
      })
  }

  async function handleTestAll() {
    if (servers.length === 0) return
    setTestingAll(true)
    try {
      const results = await bridgePingAll()
      const map: Record<string, number | null> = {}
      let reachable = 0
      for (const r of results) {
        map[r.id] = r.latency_ms
        if (r.latency_ms != null) reachable++
      }
      setPingsBatch(map)
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(`${reachable}/${results.length} reachable`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setTestingAll(false)
    }
  }

  async function handleConnectFastest() {
    if (servers.length === 0) return
    setConnectingFastest(true)
    setConnState('connecting')
    try {
      const res = await bridgeVpnConnectFastest()
      setActiveServerId(res.server_id)
      setConnectedAt(Date.now())
      setConnState('connected')
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(
        `${t('connect.connectedFastest')}: ${res.server_name} (${res.latency_ms}${t('servers.ms')})`,
      )
    } catch (e) {
      setConnState('disconnected')
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setConnectingFastest(false)
    }
  }

  async function handleRefreshSub(url: string) {
    setRefreshingSubUrl(url)
    try {
      const res = await bridgeImportSubscription(url)
      qc.invalidateQueries({ queryKey: ['servers'] })
      qc.invalidateQueries({ queryKey: ['subscriptions'] })
      toast.success(`${t('servers.subscriptionImported')} (${res.imported})`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('servers.subscriptionFailed'))
    } finally {
      setRefreshingSubUrl(null)
    }
  }

  async function handleRefreshAllSubs() {
    setRefreshingSubUrl('__all__')
    try {
      const total = await bridgeRefreshAllSubs()
      qc.invalidateQueries({ queryKey: ['servers'] })
      qc.invalidateQueries({ queryKey: ['subscriptions'] })
      toast.success(`${t('servers.subscriptionImported')} (${total})`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('servers.subscriptionFailed'))
    } finally {
      setRefreshingSubUrl(null)
    }
  }

  async function handleConfirmDeleteSub() {
    if (!deleteSub) return
    try {
      await bridgeDeleteSubscription(deleteSub.url, true)
      if (groupFilter === deleteSub.url) setGroupFilter('all')
      qc.invalidateQueries({ queryKey: ['servers'] })
      qc.invalidateQueries({ queryKey: ['subscriptions'] })
      toast.success(t('servers.deleted'))
      setDeleteSub(null)
    } catch {
      toast.error(t('common.error'))
    }
  }

  async function handleShare(s: Server) {
    try {
      const uri = await bridgeExportUri(s.id)
      setShareData({ name: s.name, uri })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    }
  }

  async function handlePreviewJson(s: Server) {
    try {
      const json = await bridgePreviewJson(s.id)
      setJsonPreview({ name: s.name, json })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    }
  }

  // Filter & sort server list
  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase()
    let arr = servers.filter((s) => {
      if (groupFilter === '__manual__' && s.subscription_url) return false
      if (
        groupFilter !== 'all' &&
        groupFilter !== '__manual__' &&
        s.subscription_url !== groupFilter
      ) {
        return false
      }
      if (!q) return true
      return (
        s.name.toLowerCase().includes(q) ||
        s.address.toLowerCase().includes(q) ||
        s.protocol.toLowerCase().includes(q)
      )
    })

    const getMs = (s: Server): number => {
      const cached = pingMs[s.id]
      if (typeof cached === 'number') return cached
      if (typeof s.last_ping_ms === 'number') return s.last_ping_ms
      return Number.POSITIVE_INFINITY
    }

    if (sortBy === 'latency') {
      arr = [...arr].sort((a, b) => getMs(a) - getMs(b))
    } else if (sortBy === 'name') {
      arr = [...arr].sort((a, b) => a.name.localeCompare(b.name))
    } else if (sortBy === 'protocol') {
      arr = [...arr].sort((a, b) => a.protocol.localeCompare(b.protocol))
    }
    return arr
  }, [servers, search, sortBy, groupFilter, pingMs])

  return (
    <div className="vision-sector-in mx-auto w-full max-w-4xl">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-4xl leading-none tracking-tight sm:text-5xl">
            {t('servers.title')}
          </h1>
          <p className="mt-2 text-xs text-foreground/55 sm:text-sm">
            {t('servers.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {servers.length > 0 && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={handleTestAll}
                disabled={testingAll}
                className="gap-1.5 active:scale-[0.96]"
              >
                {testingAll ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Gauge size={14} />
                )}
                {testingAll ? t('servers.testingAll') : t('servers.testAll')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleConnectFastest}
                disabled={connectingFastest}
                className="gap-1.5 border-vision/40 text-vision hover:bg-vision/10 active:scale-[0.96]"
              >
                {connectingFastest ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Zap size={14} />
                )}
                {t('servers.fastestBtn')}
              </Button>
            </>
          )}
          <Button
            size="sm"
            onClick={() => setAddOpen(true)}
            className="gap-1.5 active:scale-[0.96]"
          >
            <Plus size={15} />
            {t('servers.add')}
          </Button>
        </div>
      </header>

      {/* Unified Smart Import Bar */}
      <div className="glass-panel mt-5 rounded-2xl p-3.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={importInput}
            onChange={(e) => setImportInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSmartImport()
            }}
            placeholder="vless://... · hy2://... · tuic://... · wg://... · https://sub..."
            className="flex-1 font-mono text-xs sm:text-sm"
            aria-label={t('servers.addKey')}
          />
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handlePasteAndImport}
              disabled={importing}
              className="gap-1.5 active:scale-[0.96]"
            >
              <ClipboardPaste size={14} />
              <span>{t('servers.importFromClipboard')}</span>
            </Button>
            <Button
              size="sm"
              onClick={() => handleSmartImport()}
              disabled={!importInput.trim() || importing}
              className="gap-1.5 active:scale-[0.96]"
            >
              {importing ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Download size={14} />
              )}
              {t('servers.importBtn')}
            </Button>
          </div>
        </div>
        <p className="mt-2 px-1 text-[11px] text-foreground/50">
          {t('servers.emptyHint')}
        </p>
      </div>

      {/* Subscriptions Shelf (Happ / Incy style quota + expiry cards) */}
      {subscriptions.length > 0 && (
        <section className="mt-5">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="font-display text-sm uppercase tracking-wider text-foreground/65">
              {t('servers.subscriptions')} ({subscriptions.length})
            </h2>
            {subscriptions.length > 1 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleRefreshAllSubs}
                disabled={refreshingSubUrl != null}
                className="h-7 gap-1.5 text-xs"
              >
                <RefreshCw
                  size={12}
                  className={refreshingSubUrl === '__all__' ? 'animate-spin' : ''}
                />
                {t('servers.refreshAllSubs')}
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {subscriptions.map((sub) => {
              const used = sub.upload_bytes + sub.download_bytes
              const pct =
                sub.total_bytes > 0
                  ? Math.min(100, Math.round((used / sub.total_bytes) * 100))
                  : 0
              const isSelected = groupFilter === sub.url
              return (
                <div
                  key={sub.url}
                  className={cn(
                    'glass-panel rounded-2xl p-4 transition-[border-color,box-shadow] duration-200',
                    isSelected && 'border-vision/50',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setGroupFilter(isSelected ? 'all' : sub.url)
                      }
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <Globe size={14} className="shrink-0 text-vision" />
                        <span className="truncate font-display text-sm">
                          {sub.name || sub.url}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span>
                          {sub.server_count} {t('servers.subServers')}
                        </span>
                        <span>·</span>
                        <span>{formatExpiry(sub.expire_at, locale)}</span>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => handleRefreshSub(sub.url)}
                        disabled={refreshingSubUrl != null}
                        aria-label={t('servers.refreshSub')}
                      >
                        <RefreshCw
                          size={13}
                          className={
                            refreshingSubUrl === sub.url ? 'animate-spin' : ''
                          }
                        />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-destructive hover:text-destructive"
                        onClick={() => setDeleteSub(sub)}
                        aria-label={t('servers.deleteSub')}
                      >
                        <Trash2 size={13} />
                      </Button>
                    </div>
                  </div>
                  {sub.total_bytes > 0 && (
                    <div className="mt-3">
                      <div className="mb-1 flex justify-between font-mono text-[10px] tabular-nums text-muted-foreground">
                        <span>
                          {formatBytes(used)} / {formatBytes(sub.total_bytes)}
                        </span>
                        <span>{pct}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
                        <div
                          className="h-full rounded-full transition-[width] duration-300"
                          style={{
                            width: `${pct}%`,
                            background: pct > 90 ? 'var(--destructive)' : 'var(--vision)',
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* Search + Group + Sort Bar */}
      {servers.length > 0 && (
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('servers.searchPlaceholder')}
              className="pl-9 text-xs sm:text-sm"
              aria-label={t('common.search')}
            />
          </div>
          <div className="flex items-center gap-2">
            {subscriptions.length > 0 && (
              <Select value={groupFilter} onValueChange={setGroupFilter}>
                <SelectTrigger className="w-36 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('servers.allGroups')}</SelectItem>
                  <SelectItem value="__manual__">{t('servers.manualGroup')}</SelectItem>
                  {subscriptions.map((sub) => (
                    <SelectItem key={sub.url} value={sub.url}>
                      {sub.name || sub.url}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select value={sortBy} onValueChange={(v) => setSortBy(v as SortKey)}>
              <SelectTrigger className="w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">{t('servers.sortDefault')}</SelectItem>
                <SelectItem value="latency">{t('servers.sortLatency')}</SelectItem>
                <SelectItem value="name">{t('servers.sortName')}</SelectItem>
                <SelectItem value="protocol">{t('servers.sortProtocol')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {/* Server List */}
      {isLoading ? (
        <div className="mt-12 flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-foreground/40" />
        </div>
      ) : servers.length === 0 ? (
        <EmptyState onAdd={() => setAddOpen(true)} />
      ) : (
        <div className="vision-scroll mt-4 max-h-[calc(100vh-340px)] space-y-3 overflow-y-auto pr-1">
          <AnimatePresence initial={false}>
            {filteredList.map((s) => {
              const effectivePing =
                s.id in pingMs ? pingMs[s.id] : s.last_ping_ms
              return (
                <motion.div
                  key={s.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6, scale: 0.98 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                >
                  <ServerCard
                    server={s}
                    pingMs={effectivePing}
                    pingTested={s.id in pingMs}
                    pinging={pinging.has(s.id)}
                    activating={activateMut.isPending && activateMut.variables === s.id}
                    onActivate={() => activateMut.mutate(s.id)}
                    onConfigure={() => setConfigureServer(s)}
                    onPing={() => handlePing(s.id)}
                    onShare={() => handleShare(s)}
                    onPreviewJson={() => handlePreviewJson(s)}
                    onEdit={() => setConfigureServer(s)}
                    onDelete={() => setDeleteServer(s)}
                  />
                </motion.div>
              )
            })}
          </AnimatePresence>
        </div>
      )}

      {/* Dialogs */}
      <AddServerDialog open={addOpen} onOpenChange={setAddOpen} />

      <ConfigureDialog
        server={configureServer}
        onOpenChange={(o) => {
          if (!o) setConfigureServer(null)
        }}
      />

      <ShareDialog data={shareData} onClose={() => setShareData(null)} />

      <JsonPreviewDialog data={jsonPreview} onClose={() => setJsonPreview(null)} />

      <AlertDialog
        open={!!deleteServer}
        onOpenChange={(o) => {
          if (!o) setDeleteServer(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('servers.deleteConfirm')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('servers.deleteConfirmHint')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMut.isPending}>
              {t('common.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                if (deleteServer) deleteMut.mutate(deleteServer.id)
              }}
              disabled={deleteMut.isPending}
              className="gap-2 bg-destructive text-white hover:bg-destructive/90"
            >
              {deleteMut.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Trash2 size={14} />
              )}
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!deleteSub}
        onOpenChange={(o) => {
          if (!o) setDeleteSub(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('servers.deleteSub')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('servers.deleteSubConfirm')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                void handleConfirmDeleteSub()
              }}
              className="gap-2 bg-destructive text-white hover:bg-destructive/90"
            >
              <Trash2 size={14} />
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ---------------------------------------------------------------------------
// ServerCard
// ---------------------------------------------------------------------------

function ServerCard({
  server,
  pingMs,
  pingTested,
  pinging,
  activating,
  onActivate,
  onConfigure,
  onPing,
  onShare,
  onPreviewJson,
  onEdit,
  onDelete,
}: {
  server: Server
  pingMs?: number | null
  pingTested: boolean
  pinging: boolean
  activating: boolean
  onActivate: () => void
  onConfigure: () => void
  onPing: () => void
  onShare: () => void
  onPreviewJson: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const { t } = useT()
  const connState = useVisionStore((s) => s.connState)
  const isConnected = connState === 'connected'
  const active = server.is_active

  const latencyColor =
    typeof pingMs === 'number'
      ? pingMs < 120
        ? 'text-emerald-500'
        : pingMs < 300
          ? 'text-amber-500'
          : 'text-red-500'
      : pingTested
        ? 'text-red-500'
        : 'text-foreground/50'

  return (
    <div
      className={cn(
        'glass-panel rounded-2xl p-4 transition-[border-color,box-shadow] duration-200 sm:p-5',
        active && 'vision-glow border-vision/45',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={cn(
              'h-2.5 w-2.5 shrink-0 rounded-full transition-colors duration-200',
              !active && 'border border-foreground/30',
            )}
            style={active ? { background: 'var(--vision)' } : undefined}
            aria-label={active ? t('servers.active') : t('servers.inactive')}
          />
          <div className="min-w-0">
            <h3 className="truncate font-display text-base leading-tight tracking-tight sm:text-lg">
              {server.name}
            </h3>
            <p className="truncate font-mono text-xs text-foreground/50">
              {server.address}:{server.port}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={cn(
              'flex items-center gap-1 font-mono text-xs font-medium tabular-nums',
              latencyColor,
            )}
          >
            <Activity size={12} />
            {typeof pingMs === 'number'
              ? `${pingMs}${t('servers.ms')}`
              : pingTested
                ? t('servers.timeout')
                : '—'}
          </span>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9 shrink-0"
                aria-label={`${t('servers.configure')} ${server.name}`}
              >
                <MoreVertical size={16} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {!active && (
                <DropdownMenuItem onClick={onActivate}>
                  <Star size={14} />{' '}
                  {isConnected ? t('servers.switchAndConnect') : t('servers.makeActive')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={onShare}>
                <QrCode size={14} /> {t('servers.share')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onPreviewJson}>
                <FileJson size={14} /> {t('servers.viewJson')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onEdit}>
                <Pencil size={14} /> {t('servers.edit')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onConfigure}>
                <Settings2 size={14} /> {t('servers.configure')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={onDelete}
                disabled={active && isConnected}
              >
                <Trash2 size={14} /> {t('servers.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Badges */}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <Badge
          className="font-mono text-[10px]"
          style={{
            background: protocolColor(server.protocol),
            color: '#fff',
            border: 'none',
          }}
        >
          {protocolLabel(server.protocol)}
        </Badge>
        {server.network && server.network !== 'tcp' && (
          <Badge variant="secondary" className="font-mono text-[10px]">
            {server.network}
          </Badge>
        )}
        {server.security && server.security !== 'none' && (
          <Badge variant="outline" className="font-mono text-[10px]">
            {server.security}
          </Badge>
        )}
        {server.flow && (
          <Badge variant="outline" className="font-mono text-[10px]">
            {server.flow}
          </Badge>
        )}
      </div>

      {/* Action buttons */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        {!active && (
          <Button
            size="sm"
            variant="outline"
            onClick={onActivate}
            disabled={activating || connState === 'connecting'}
            className="gap-1.5 active:scale-[0.96]"
          >
            {activating ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Star size={13} />
            )}
            {isConnected ? t('servers.switchAndConnect') : t('servers.makeActive')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={onPing}
          disabled={pinging}
          className="gap-1.5 active:scale-[0.96]"
        >
          {pinging ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <Zap size={13} />
          )}
          {t('servers.testLatency')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onShare}
          className="gap-1.5 active:scale-[0.96]"
        >
          <QrCode size={13} /> {t('servers.share')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onConfigure}
          className="gap-1.5 active:scale-[0.96]"
        >
          <Settings2 size={13} /> {t('servers.configure')}
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Share / QR Dialog
// ---------------------------------------------------------------------------

function ShareDialog({
  data,
  onClose,
}: {
  data: { name: string; uri: string } | null
  onClose: () => void
}) {
  const { t } = useT()
  const uri = data?.uri ?? ''
  const svgMarkup = useMemo(() => {
    if (!uri) return ''
    try {
      return renderSVG(uri, { border: 2 })
    } catch {
      return ''
    }
  }, [uri])

  async function handleCopy() {
    if (!data?.uri) return
    try {
      await navigator.clipboard.writeText(data.uri)
      toast.success(t('common.copied'))
    } catch {
      toast.error(t('common.error'))
    }
  }

  return (
    <Dialog open={!!data} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('servers.shareTitle')}</DialogTitle>
          <DialogDescription>{data?.name}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4 py-2">
          {svgMarkup && (
            <div
              className="w-52 rounded-2xl bg-white p-3 shadow-sm"
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          )}
          <p className="text-center text-xs text-muted-foreground">
            {t('servers.shareHint')}
          </p>
          <div className="flex w-full gap-2">
            <Input
              readOnly
              value={data?.uri ?? ''}
              className="flex-1 font-mono text-xs"
            />
            <Button size="sm" onClick={handleCopy} className="gap-1.5">
              <Copy size={13} /> {t('servers.copyUri')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// sing-box JSON Preview Dialog
// ---------------------------------------------------------------------------

function JsonPreviewDialog({
  data,
  onClose,
}: {
  data: { name: string; json: string } | null
  onClose: () => void
}) {
  const { t } = useT()

  async function handleCopy() {
    if (!data?.json) return
    try {
      await navigator.clipboard.writeText(data.json)
      toast.success(t('common.copied'))
    } catch {
      toast.error(t('common.error'))
    }
  }

  return (
    <Dialog open={!!data} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('servers.jsonTitle')}</DialogTitle>
          <DialogDescription>{data?.name}</DialogDescription>
        </DialogHeader>
        <pre className="vision-scroll max-h-[60vh] overflow-auto rounded-xl border border-border bg-black/85 p-4 font-mono text-xs text-emerald-300">
          {data?.json}
        </pre>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={handleCopy} className="gap-1.5">
            <Copy size={13} /> {t('common.copy')}
          </Button>
          <Button size="sm" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// EmptyState
// ---------------------------------------------------------------------------

function EmptyState({ onAdd }: { onAdd: () => void }) {
  const { t } = useT()
  return (
    <div className="mt-12 flex flex-col items-center justify-center gap-4 px-4 text-center">
      <img
        src="/logo/vision_logo.svg"
        alt=""
        width={64}
        height={38}
        className="h-10 w-auto opacity-45"
      />
      <div className="max-w-md space-y-1">
        <p className="text-sm text-foreground/65">{t('servers.empty')}</p>
        <p className="text-xs text-foreground/45">{t('servers.emptyHint')}</p>
      </div>
      <Button onClick={onAdd} className="gap-2 active:scale-[0.96]">
        <Plus size={16} /> {t('servers.add')}
      </Button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Add & Configure Dialogs
// ---------------------------------------------------------------------------

function AddServerDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const { t } = useT()
  const qc = useQueryClient()
  const [pending, setPending] = useState(false)

  async function handleSubmit(form: ServerFormValues) {
    if (!form.name.trim() || !form.address.trim() || !form.uuid.trim()) {
      toast.error(t('common.error'))
      return
    }
    const port = Number(form.port)
    if (!Number.isFinite(port) || port <= 0 || port > 65535) {
      toast.error(t('common.error'))
      return
    }
    setPending(true)
    try {
      await bridgeCreateServer({
        ...makeServer({ id: crypto.randomUUID() }),
        ...formFields(form),
      })
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(t('servers.saved'))
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="vision-scroll max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('servers.add')}</DialogTitle>
          <DialogDescription>{t('servers.subtitle')}</DialogDescription>
        </DialogHeader>
        <ServerForm
          key="add"
          initial={EMPTY_FORM}
          onSubmit={handleSubmit}
          pending={pending}
          submitLabel={t('common.save')}
          onCancel={() => onOpenChange(false)}
          cancelLabel={t('common.cancel')}
        />
      </DialogContent>
    </Dialog>
  )
}

function ConfigureDialog({
  server,
  onOpenChange,
}: {
  server: Server | null
  onOpenChange: (o: boolean) => void
}) {
  const { t } = useT()
  const qc = useQueryClient()
  const [pending, setPending] = useState(false)

  async function handleSubmit(form: ServerFormValues) {
    if (!server) return
    const port = Number(form.port)
    if (!Number.isFinite(port) || port <= 0 || port > 65535) {
      toast.error(t('common.error'))
      return
    }
    setPending(true)
    try {
      await bridgeUpdateServer({
        ...server,
        ...formFields(form),
      })
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(t('servers.updated'))
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={!!server} onOpenChange={onOpenChange}>
      <DialogContent className="vision-scroll max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('servers.configure')}</DialogTitle>
          <DialogDescription>{server?.name ?? ''}</DialogDescription>
        </DialogHeader>

        {server && (
          <ServerForm
            key={server.id}
            initial={toForm(server)}
            onSubmit={handleSubmit}
            pending={pending}
            submitLabel={t('servers.save')}
          />
        )}

        <Separator />

        {server && <ConfigsSection serverId={server.id} />}
      </DialogContent>
    </Dialog>
  )
}

function toForm(s: Server): ServerFormValues {
  return {
    name: s.name,
    address: s.address,
    port: String(s.port),
    uuid: s.protocol === 'wireguard' ? s.wg_private_key || s.uuid : s.uuid,
    protocol: s.protocol || 'vless',
    encryption: s.encryption || 'none',
    network: s.network || 'tcp',
    flow: s.flow ?? '',
    sni: s.sni ?? '',
    security: s.security || 'none',
    ws_path: s.ws_path ?? '',
    ws_host: s.ws_host ?? '',
    grpc_service_name: s.grpc_service_name ?? '',
    reality_public_key: s.reality_public_key ?? '',
    reality_short_id: s.reality_short_id ?? '',
    tls_insecure: !!s.tls_insecure,
    alpn: s.alpn ?? '',
    utls_fingerprint: s.utls_fingerprint ?? 'chrome',
    obfs: s.obfs ?? '',
    obfs_password: s.obfs_password ?? '',
    up_mbps: String(s.up_mbps ?? 0),
    down_mbps: String(s.down_mbps ?? 0),
    server_ports: s.server_ports ?? '',
    tuic_congestion_control: s.tuic_congestion_control || 'bbr',
    tuic_udp_relay_mode: s.tuic_udp_relay_mode || 'native',
    wg_public_key: s.wg_public_key ?? '',
    wg_preshared_key: s.wg_preshared_key ?? '',
    wg_local_address: s.wg_local_address || '10.0.0.2/32',
    wg_reserved: s.wg_reserved ?? '',
    routing: s.routing || 'bypass-lan',
    dns_servers: s.dns_servers || 'https://1.1.1.1/dns-query,1.1.1.1',
    mtu: String(s.mtu || 1420),
  }
}

function ServerForm({
  initial,
  onSubmit,
  pending,
  submitLabel,
  onCancel,
  cancelLabel,
}: {
  initial: ServerFormValues
  onSubmit: (v: ServerFormValues) => void
  pending?: boolean
  submitLabel: string
  onCancel?: () => void
  cancelLabel?: string
}) {
  const { t } = useT()
  const [form, setForm] = useState<ServerFormValues>(initial)
  const set = (k: keyof ServerFormValues, v: string) =>
    setForm((f) => ({ ...f, [k]: v }))

  const isWg = form.protocol === 'wireguard'
  const isHy2 = form.protocol === 'hysteria2'
  const isTuic = form.protocol === 'tuic'
  const isSs = form.protocol === 'shadowsocks'
  const showSecurity = form.protocol === 'vless' || form.protocol === 'vmess'
  const showTransport =
    form.protocol === 'vless' ||
    form.protocol === 'vmess' ||
    form.protocol === 'trojan'
  const showWs =
    showTransport &&
    (form.network === 'ws' ||
      form.network === 'http' ||
      form.network === 'httpupgrade')
  const showGrpc = showTransport && form.network === 'grpc'
  const isReality = showSecurity && form.security === 'reality'
  const showTls =
    !isWg &&
    !isSs &&
    (form.security !== 'none' || form.protocol === 'trojan' || isHy2 || isTuic)

  const credLabel = isWg
    ? t('servers.privateKey')
    : form.protocol === 'trojan' || isHy2 || isSs
      ? t('servers.password')
      : t('servers.userId')

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit(form)
      }}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('servers.name')} className="sm:col-span-2">
          {(id) => (
            <Input
              id={id}
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Frankfurt · Reality"
              required
            />
          )}
        </Field>
        <Field label={t('servers.protocol')}>
          {() => (
            <Select value={form.protocol} onValueChange={(v) => set('protocol', v)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROTOCOLS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {protocolLabel(p)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <Field label={t('servers.port')}>
          {(id) => (
            <Input
              id={id}
              type="number"
              value={form.port}
              onChange={(e) => set('port', e.target.value)}
              placeholder={isWg ? '51820' : '443'}
              required
            />
          )}
        </Field>
        <Field label={t('servers.address')} className="sm:col-span-2">
          {(id) => (
            <Input
              id={id}
              value={form.address}
              onChange={(e) => set('address', e.target.value)}
              placeholder="example.com"
              required
            />
          )}
        </Field>
        <Field label={credLabel} className="sm:col-span-2">
          {(id) => (
            <Input
              id={id}
              value={form.uuid}
              onChange={(e) => set('uuid', e.target.value)}
              className="font-mono text-xs"
              required
            />
          )}
        </Field>

        {(form.protocol === 'vless' ||
          form.protocol === 'vmess' ||
          isSs ||
          isTuic) && (
          <Field
            label={isTuic ? t('servers.tuicPassword') : t('servers.encryption')}
            className={isSs || isTuic ? 'sm:col-span-2' : undefined}
          >
            {(id) => (
              <Input
                id={id}
                value={form.encryption}
                onChange={(e) => set('encryption', e.target.value)}
                placeholder={
                  isSs ? 'aes-256-gcm / 2022-blake3-aes-128-gcm' : isTuic ? '' : 'none'
                }
              />
            )}
          </Field>
        )}

        {showTransport && (
          <Field label={t('servers.network')}>
            {() => (
              <Select value={form.network} onValueChange={(v) => set('network', v)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NETWORKS.map((n) => (
                    <SelectItem key={n} value={n}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        )}

        {showSecurity && (
          <Field label={t('servers.security')}>
            {() => (
              <Select value={form.security} onValueChange={(v) => set('security', v)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SECURITIES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        )}

        {form.protocol === 'vless' && (
          <Field label={t('servers.flow')}>
            {(id) => (
              <Input
                id={id}
                value={form.flow}
                onChange={(e) => set('flow', e.target.value)}
                placeholder="xtls-rprx-vision"
              />
            )}
          </Field>
        )}

        {showTls && (
          <Field label={t('servers.sni')}>
            {(id) => (
              <Input
                id={id}
                value={form.sni}
                onChange={(e) => set('sni', e.target.value)}
                placeholder="example.com"
              />
            )}
          </Field>
        )}

        {isHy2 && (
          <>
            <Field label={t('servers.obfs')}>
              {(id) => (
                <Input
                  id={id}
                  value={form.obfs}
                  onChange={(e) => set('obfs', e.target.value)}
                  placeholder="salamander"
                />
              )}
            </Field>
            <Field label={t('servers.obfsPassword')}>
              {(id) => (
                <Input
                  id={id}
                  value={form.obfs_password}
                  onChange={(e) => set('obfs_password', e.target.value)}
                />
              )}
            </Field>
            <Field label={t('servers.upMbps')}>
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  value={form.up_mbps}
                  onChange={(e) => set('up_mbps', e.target.value)}
                />
              )}
            </Field>
            <Field label={t('servers.downMbps')}>
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  value={form.down_mbps}
                  onChange={(e) => set('down_mbps', e.target.value)}
                />
              )}
            </Field>
            <Field label={t('servers.serverPorts')} className="sm:col-span-2">
              {(id) => (
                <Input
                  id={id}
                  value={form.server_ports}
                  onChange={(e) => set('server_ports', e.target.value)}
                  placeholder="5000:6000"
                  className="font-mono text-xs"
                />
              )}
            </Field>
          </>
        )}

        {isTuic && (
          <>
            <Field label={t('servers.congestionControl')}>
              {() => (
                <Select
                  value={form.tuic_congestion_control}
                  onValueChange={(v) => set('tuic_congestion_control', v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bbr">BBR</SelectItem>
                    <SelectItem value="cubic">Cubic</SelectItem>
                    <SelectItem value="new_reno">New Reno</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </Field>
            <Field label={t('servers.udpRelayMode')}>
              {() => (
                <Select
                  value={form.tuic_udp_relay_mode}
                  onValueChange={(v) => set('tuic_udp_relay_mode', v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="native">native</SelectItem>
                    <SelectItem value="quic">quic</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </Field>
          </>
        )}

        {isWg && (
          <>
            <Field label={t('servers.publicKey')} className="sm:col-span-2">
              {(id) => (
                <Input
                  id={id}
                  value={form.wg_public_key}
                  onChange={(e) => set('wg_public_key', e.target.value)}
                  className="font-mono text-xs"
                  required
                />
              )}
            </Field>
            <Field label={t('servers.localAddress')}>
              {(id) => (
                <Input
                  id={id}
                  value={form.wg_local_address}
                  onChange={(e) => set('wg_local_address', e.target.value)}
                  placeholder="10.0.0.2/32"
                  className="font-mono text-xs"
                />
              )}
            </Field>
            <Field label={t('servers.reserved')}>
              {(id) => (
                <Input
                  id={id}
                  value={form.wg_reserved}
                  onChange={(e) => set('wg_reserved', e.target.value)}
                  placeholder="0,0,0"
                  className="font-mono text-xs"
                />
              )}
            </Field>
            <Field label={t('servers.presharedKey')} className="sm:col-span-2">
              {(id) => (
                <Input
                  id={id}
                  value={form.wg_preshared_key}
                  onChange={(e) => set('wg_preshared_key', e.target.value)}
                  className="font-mono text-xs"
                />
              )}
            </Field>
          </>
        )}

        {showWs && (
          <>
            <Field label={t('servers.wsPath')}>
              {(id) => (
                <Input
                  id={id}
                  value={form.ws_path}
                  onChange={(e) => set('ws_path', e.target.value)}
                  placeholder="/"
                  className="font-mono text-xs"
                />
              )}
            </Field>
            <Field label={t('servers.wsHost')}>
              {(id) => (
                <Input
                  id={id}
                  value={form.ws_host}
                  onChange={(e) => set('ws_host', e.target.value)}
                  placeholder="cdn.example.com"
                  className="font-mono text-xs"
                />
              )}
            </Field>
          </>
        )}

        {showGrpc && (
          <Field label={t('servers.grpcService')} className="sm:col-span-2">
            {(id) => (
              <Input
                id={id}
                value={form.grpc_service_name}
                onChange={(e) => set('grpc_service_name', e.target.value)}
                className="font-mono text-xs"
              />
            )}
          </Field>
        )}

        {isReality && (
          <>
            <Field label={t('servers.realityPublicKey')}>
              {(id) => (
                <Input
                  id={id}
                  value={form.reality_public_key}
                  onChange={(e) => set('reality_public_key', e.target.value)}
                  className="font-mono text-xs"
                />
              )}
            </Field>
            <Field label={t('servers.realityShortId')}>
              {(id) => (
                <Input
                  id={id}
                  value={form.reality_short_id}
                  onChange={(e) => set('reality_short_id', e.target.value)}
                  className="font-mono text-xs"
                />
              )}
            </Field>
          </>
        )}

        {showTls && (
          <>
            <Field label={t('servers.alpn')}>
              {(id) => (
                <Input
                  id={id}
                  value={form.alpn}
                  onChange={(e) => set('alpn', e.target.value)}
                  placeholder={isTuic ? 'h3' : 'h2,http/1.1'}
                  className="font-mono text-xs"
                />
              )}
            </Field>
            {!isHy2 && !isTuic && (
              <Field label={t('servers.utlsFingerprint')}>
                {(id) => (
                  <Input
                    id={id}
                    value={form.utls_fingerprint}
                    onChange={(e) => set('utls_fingerprint', e.target.value)}
                    placeholder="chrome"
                    className="font-mono text-xs"
                  />
                )}
              </Field>
            )}
            <div className="sm:col-span-2">
              <SwitchRow
                label={t('servers.allowInsecure')}
                checked={form.tls_insecure}
                onCheckedChange={(v) => setForm((f) => ({ ...f, tls_insecure: v }))}
              />
            </div>
          </>
        )}
      </div>
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            {cancelLabel ?? t('common.cancel')}
          </Button>
        )}
        <Button type="submit" disabled={pending}>
          {pending && <Loader2 size={14} className="animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

function Field({
  label,
  children,
  className,
}: {
  label: string
  children: (id: string) => React.ReactNode
  className?: string
}) {
  const id = useId()
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={id} className="text-xs text-foreground/65">
        {label}
      </Label>
      {children(id)}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Per-server Profiles (t-acc accordion)
// ---------------------------------------------------------------------------

function ConfigsSection({ serverId }: { serverId: string }) {
  const { t } = useT()
  const [openAcc, setOpenAcc] = useState<Set<string>>(() => new Set())
  const [showNew, setShowNew] = useState(false)

  const { data: configs = [] } = useQuery({
    queryKey: ['server', serverId, 'configs'],
    queryFn: () => bridgeListServerConfigs(serverId),
    enabled: !!serverId,
  })

  function toggle(id: string) {
    setOpenAcc((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="font-display text-sm tracking-tight text-foreground/70">
          {t('servers.configs')} ({configs.length})
        </h4>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setShowNew((s) => !s)}
          className="gap-1.5"
        >
          <Plus size={13} /> {t('servers.newConfig')}
        </Button>
      </div>

      {showNew && (
        <NewConfigForm serverId={serverId} onDone={() => setShowNew(false)} />
      )}

      {configs.length === 0 && !showNew ? (
        <p className="rounded-lg border border-dashed border-foreground/15 px-4 py-5 text-center text-xs text-foreground/45">
          {t('servers.noConfigs')}
        </p>
      ) : (
        <div className="space-y-2">
          {configs.map((c) => (
            <div key={c.id} className="t-acc glass-panel rounded-lg" data-open={openAcc.has(c.id)}>
              <button
                type="button"
                onClick={() => toggle(c.id)}
                aria-expanded={openAcc.has(c.id)}
                className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-foreground/5"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Settings2 size={14} className="shrink-0 text-foreground/50" />
                  <span className="truncate font-display text-sm">{c.name}</span>
                </span>
                <span className="t-acc-chevron text-foreground/40">
                  <ChevronDown size={14} />
                </span>
              </button>
              <div className="t-acc-panel">
                <div className="t-acc-panel-inner">
                  <div className="px-4 pb-4 pt-1">
                    <ConfigForm key={c.id} config={c} serverId={serverId} />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ConfigForm({ config, serverId }: { config: Config; serverId: string }) {
  const { t } = useT()
  const qc = useQueryClient()

  const [name, setName] = useState(config.name)
  const [mtu, setMtu] = useState(String(config.mtu))
  const [dnsServers, setDnsServers] = useState(config.dns_servers)
  const [routing, setRouting] = useState(config.routing)
  const [autoConnect, setAutoConnect] = useState(config.auto_connect)
  const [killSwitch, setKillSwitch] = useState(config.kill_switch)
  const [splitTunnel, setSplitTunnel] = useState(config.split_tunnel)
  const [pending, setPending] = useState(false)
  const [delPending, setDelPending] = useState(false)

  function invalidateAll() {
    qc.invalidateQueries({ queryKey: ['server', serverId, 'configs'] })
    qc.invalidateQueries({ queryKey: ['servers'] })
  }

  async function handleSave() {
    if (!name.trim()) return
    setPending(true)
    try {
      const mtuNum = Number(mtu)
      await bridgeSaveServerConfig({
        ...config,
        name: name.trim(),
        mtu: Number.isFinite(mtuNum) && mtuNum >= 576 ? Math.trunc(mtuNum) : 1420,
        dns_servers: dnsServers,
        routing,
        auto_connect: autoConnect,
        kill_switch: killSwitch,
        split_tunnel: splitTunnel,
      })
      invalidateAll()
      toast.success(t('servers.saved'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setPending(false)
    }
  }

  async function handleDelete() {
    setDelPending(true)
    try {
      await bridgeDeleteServerConfig(config.id, serverId)
      invalidateAll()
      toast.success(t('servers.deleted'))
    } catch {
      toast.error(t('common.error'))
    } finally {
      setDelPending(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('servers.configName')}>
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label={t('servers.mtu')}>
          {(id) => (
            <Input
              id={id}
              type="number"
              value={mtu}
              onChange={(e) => setMtu(e.target.value)}
            />
          )}
        </Field>
        <Field label={t('servers.dnsServers')} className="sm:col-span-2">
          {(id) => (
            <Input
              id={id}
              value={dnsServers}
              onChange={(e) => setDnsServers(e.target.value)}
              className="font-mono text-xs"
            />
          )}
        </Field>
        <Field label={t('servers.routing')} className="sm:col-span-2">
          {() => (
            <Select value={routing} onValueChange={setRouting}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROUTINGS.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {t(r.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      </div>
      <div className="space-y-2">
        <SwitchRow label={t('servers.autoConnect')} checked={autoConnect} onCheckedChange={setAutoConnect} />
        <SwitchRow label={t('servers.killSwitch')} checked={killSwitch} onCheckedChange={setKillSwitch} />
        <SwitchRow label={t('servers.splitTunnel')} checked={splitTunnel} onCheckedChange={setSplitTunnel} />
      </div>
      <div className="flex items-center justify-between gap-2 pt-1">
        <Button
          size="sm"
          variant="ghost"
          onClick={handleDelete}
          disabled={delPending}
          className="gap-1.5 text-destructive hover:text-destructive"
        >
          {delPending ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
          {t('common.delete')}
        </Button>
        <Button size="sm" onClick={handleSave} disabled={pending}>
          {pending && <Loader2 size={13} className="animate-spin" />}
          {t('servers.save')}
        </Button>
      </div>
    </div>
  )
}

function SwitchRow({
  label,
  checked,
  onCheckedChange,
}: {
  label: string
  checked: boolean
  onCheckedChange: (v: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-center justify-between rounded-lg border border-foreground/10 bg-foreground/[0.02] px-3 py-2">
      <Label htmlFor={id} className="cursor-pointer text-sm font-normal">
        {label}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}

function NewConfigForm({
  serverId,
  onDone,
}: {
  serverId: string
  onDone: () => void
}) {
  const { t } = useT()
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)

  async function handleCreate() {
    if (!name.trim()) return
    setPending(true)
    try {
      await bridgeSaveServerConfig({
        id: '',
        server_id: serverId,
        name: name.trim(),
        mtu: 1420,
        dns_servers: 'https://1.1.1.1/dns-query,1.1.1.1',
        routing: 'bypass-lan',
        auto_connect: false,
        kill_switch: true,
        split_tunnel: false,
        created_at: '',
        updated_at: '',
      })
      qc.invalidateQueries({ queryKey: ['server', serverId, 'configs'] })
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(t('servers.saved'))
      onDone()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="glass-panel rounded-lg p-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleCreate()
          }}
          placeholder={t('servers.configName')}
          className="flex-1"
          autoFocus
        />
        <div className="flex gap-2">
          <Button
            size="sm"
            onClick={handleCreate}
            disabled={pending || !name.trim()}
            className="gap-1.5"
          >
            {pending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
            {t('common.save')}
          </Button>
          <Button size="sm" variant="ghost" onClick={onDone}>
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </div>
  )
}
