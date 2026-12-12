'use client'

// Vision VPN — Servers & Subscriptions view.
// Compact grouped collapsible subscription cards, sleek single-row server items,
// one-tap switching, inline latency testing, QR/URI sharing, JSON preview,
// and unified Add / Import dialog.

import { useId, useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { renderSVG } from 'uqr'
import {
  Plus,
  ClipboardPaste,
  MoreHorizontal,
  Pencil,
  Trash2,
  Settings2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Zap,
  RefreshCw,
  QrCode,
  Copy,
  FileJson,
  Search,
  Gauge,
  Check,
  ArrowUpDown,
  HelpCircle,
} from 'lucide-react'

import { useT } from '@/lib/i18n-react'
import { useVisionStore } from '@/lib/store'
import { formatBytes, formatExpiry, parseDate } from '@/lib/format'
import {
  listServers as bridgeListServers,
  importBulkUris as bridgeImportBulk,
  importDeepLink as bridgeImportDeepLink,
  getAppSettings as bridgeGetAppSettings,
  DEFAULT_APP_SETTINGS,
  activateServer as bridgeActivateServer,
  deleteServer as bridgeDeleteServer,
  createServer as bridgeCreateServer,
  updateServer as bridgeUpdateServer,
  importSubscription as bridgeImportSubscription,
  listSubscriptions as bridgeListSubscriptions,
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
import { CountryFlag, extractCountryFromName } from './country-flag'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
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

function protocolTextClass(protocol?: string): string {
  switch ((protocol ?? 'vless').toLowerCase()) {
    case 'vmess':
      return 'text-indigo-600 dark:text-indigo-400'
    case 'shadowsocks':
    case 'ss':
      return 'text-sky-600 dark:text-sky-400'
    case 'trojan':
      return 'text-violet-600 dark:text-violet-400'
    case 'hysteria2':
    case 'hy2':
      return 'text-amber-600 dark:text-amber-400'
    case 'tuic':
      return 'text-emerald-600 dark:text-emerald-400'
    case 'wireguard':
    case 'wg':
      return 'text-pink-600 dark:text-pink-400'
    default:
      return 'text-vision'
  }
}

function pluralRu(n: number, one: string, few: string, many: string): string {
  const mod100 = n % 100
  const mod10 = n % 10
  if (mod100 >= 11 && mod100 <= 14) return many
  if (mod10 === 1) return one
  if (mod10 >= 2 && mod10 <= 4) return few
  return many
}

function formatSummary(serverCount: number, subCount: number, locale: 'en' | 'ru'): string {
  if (locale === 'ru') {
    const s = `${serverCount} ${pluralRu(serverCount, 'сервер', 'сервера', 'серверов')}`
    if (subCount > 0) {
      return `${s} · ${subCount} ${pluralRu(subCount, 'подписка', 'подписки', 'подписок')}`
    }
    return s
  }
  const s = `${serverCount} ${serverCount === 1 ? 'server' : 'servers'}`
  if (subCount > 0) {
    return `${s} · ${subCount} ${subCount === 1 ? 'subscription' : 'subscriptions'}`
  }
  return s
}

function formatShortTimestamp(raw: string): string {
  const d = parseDate(raw)
  if (!d) return ''
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yy = String(d.getFullYear()).slice(-2)
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${dd}.${mm}.${yy}, ${hh}:${min}`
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

  const [search, setSearch] = useState('')
  const [userSort, setUserSort] = useState<SortKey | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [addOpen, setAddOpen] = useState(false)
  const [configureServer, setConfigureServer] = useState<Server | null>(null)
  const [deleteServer, setDeleteServer] = useState<Server | null>(null)
  const [deleteSub, setDeleteSub] = useState<SubscriptionInfo | null>(null)
  const [shareData, setShareData] = useState<{ name: string; uri: string } | null>(null)
  const [jsonPreview, setJsonPreview] = useState<{ name: string; json: string } | null>(null)
  const [pinging, setPinging] = useState<Set<string>>(() => new Set())
  const [testingAll, setTestingAll] = useState(false)
  const [connectingFastest, setConnectingFastest] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [refreshingSubUrl, setRefreshingSubUrl] = useState<string | null>(null)

  const { data: appSettings = DEFAULT_APP_SETTINGS } = useQuery({
    queryKey: ['app-settings'],
    queryFn: bridgeGetAppSettings,
    staleTime: 60_000,
  })
  const sortBy: SortKey = userSort ?? (appSettings.default_sort as SortKey) ?? 'default'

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

  async function runSmartImport(raw: string): Promise<boolean> {
    const trimmed = raw.trim()
    if (!trimmed) return false
    const lower = trimmed.toLowerCase()
    const isSingleHttpUrl =
      !trimmed.includes('\n') &&
      (lower.startsWith('https://') || lower.startsWith('http://'))
    const isDeepLink =
      !trimmed.includes('\n') &&
      (lower.startsWith('vision://') ||
        lower.startsWith('happ://') ||
        lower.startsWith('v2rayng://') ||
        lower.startsWith('sub://'))
    const res = isSingleHttpUrl
      ? await bridgeImportSubscription(trimmed)
      : isDeepLink
        ? await bridgeImportDeepLink(trimmed)
        : await bridgeImportBulk(trimmed)

    qc.invalidateQueries({ queryKey: ['servers'] })
    qc.invalidateQueries({ queryKey: ['subscriptions'] })

    if (res.imported > 0) {
      const msg = isSingleHttpUrl
        ? `${t('servers.subscriptionImported')} (${res.imported})`
        : res.imported === 1
          ? t('servers.imported')
          : `${res.imported} ${t('servers.importedMany')}`
      toast.success(msg)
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
    return res.imported > 0
  }

  async function handleQuickPaste() {
    setPasting(true)
    try {
      const text = (await navigator.clipboard.readText()).trim()
      if (!text) {
        toast.error(t('servers.parseError'))
        return
      }
      await runSmartImport(text)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('servers.parseError'))
    } finally {
      setPasting(false)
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
      toast.success(`${reachable}/${results.length}`)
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
      toast.success(`${res.server_name} (${res.latency_ms}${t('servers.ms')})`)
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

  async function handleConfirmDeleteSub() {
    if (!deleteSub) return
    try {
      await bridgeDeleteSubscription(deleteSub.url, true)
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

  async function handleCopyText(val: string) {
    try {
      await navigator.clipboard.writeText(val)
      toast.success(t('common.copied'))
    } catch {
      toast.error(t('common.error'))
    }
  }

  // Filter & sort helper shared across all groups
  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase()
    const matches = servers.filter((s) => {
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

    if (sortBy === 'latency') return [...matches].sort((a, b) => getMs(a) - getMs(b))
    if (sortBy === 'name') return [...matches].sort((a, b) => a.name.localeCompare(b.name))
    if (sortBy === 'protocol') return [...matches].sort((a, b) => a.protocol.localeCompare(b.protocol))
    return matches
  }, [servers, search, sortBy, pingMs])

  // Group servers cleanly: each subscription as its own card + manual servers group
  const { subGroups, manualServers } = useMemo(() => {
    const bySub = new Map<string, Server[]>()
    const knownSubUrls = new Set(subscriptions.map((s) => s.url))
    const manual: Server[] = []

    for (const srv of filteredAndSorted) {
      if (srv.subscription_url && knownSubUrls.has(srv.subscription_url)) {
        const list = bySub.get(srv.subscription_url) ?? []
        list.push(srv)
        bySub.set(srv.subscription_url, list)
      } else {
        manual.push(srv)
      }
    }

    const q = search.trim().toLowerCase()
    const groups = subscriptions
      .map((sub) => ({
        sub,
        servers: bySub.get(sub.url) ?? [],
      }))
      .filter((g) => !q || g.servers.length > 0 || g.sub.name.toLowerCase().includes(q))

    return { subGroups: groups, manualServers: manual }
  }, [filteredAndSorted, subscriptions, search])

  const groupKeys = useMemo(() => {
    const keys = subGroups.map((g) => g.sub.url)
    if (manualServers.length > 0 && subGroups.length > 0) keys.push('__manual__')
    return keys
  }, [subGroups, manualServers.length])

  const allCollapsed =
    groupKeys.length > 0 && groupKeys.every((k) => collapsed.has(k))

  function toggleGroup(key: string) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function toggleAllGroups() {
    if (allCollapsed) {
      setCollapsed(new Set())
    } else {
      setCollapsed(new Set(groupKeys))
    }
  }

  const sortLabels: Record<SortKey, string> = {
    default: t('servers.sortDefault'),
    latency: t('servers.sortLatency'),
    name: t('servers.sortName'),
    protocol: t('servers.sortProtocol'),
  }

  return (
    <div className="vision-sector-in mx-auto w-full max-w-3xl">
      {/* Compact Header (inspired by clean native VPN clients) */}
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">
            {t('servers.title')}
          </h1>
          {servers.length > 0 && (
            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
              {formatSummary(servers.length, subscriptions.length, locale)}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {groupKeys.length > 0 && (
            <Button
              variant="outline"
              size="icon"
              onClick={toggleAllGroups}
              className="h-9 w-9 rounded-xl active:scale-[0.96]"
              aria-label={allCollapsed ? t('servers.expandAll') : t('servers.collapseAll')}
              title={allCollapsed ? t('servers.expandAll') : t('servers.collapseAll')}
            >
              {allCollapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
            </Button>
          )}
          {servers.length > 0 && (
            <>
              <Button
                variant="outline"
                size="icon"
                onClick={handleTestAll}
                disabled={testingAll}
                className="h-9 w-9 rounded-xl active:scale-[0.96]"
                aria-label={t('servers.testAll')}
                title={t('servers.testAll')}
              >
                {testingAll ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Gauge size={16} />
                )}
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={handleConnectFastest}
                disabled={connectingFastest}
                className="h-9 w-9 rounded-xl text-vision hover:text-vision active:scale-[0.96]"
                aria-label={t('servers.fastestBtn')}
                title={t('servers.fastestBtn')}
              >
                {connectingFastest ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <Zap size={16} />
                )}
              </Button>
            </>
          )}
          <Button
            variant="outline"
            size="icon"
            onClick={handleQuickPaste}
            disabled={pasting}
            className="h-9 w-9 rounded-xl active:scale-[0.96]"
            aria-label={t('servers.importFromClipboard')}
            title={t('servers.importFromClipboard')}
          >
            {pasting ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <ClipboardPaste size={16} />
            )}
          </Button>
          <Button
            size="icon"
            onClick={() => setAddOpen(true)}
            className="h-9 w-9 rounded-xl bg-vision text-vision-foreground hover:bg-vision/90 active:scale-[0.96]"
            aria-label={t('servers.add')}
            title={t('servers.add')}
          >
            <Plus size={17} />
          </Button>
        </div>
      </header>

      {/* Search + compact sort menu */}
      {servers.length > 0 && (
        <div className="mt-4 flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              size={15}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('servers.searchPlaceholder')}
              className="h-10 rounded-xl bg-card pl-9 text-sm"
              aria-label={t('common.search')}
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className={cn(
                  'h-10 w-10 shrink-0 rounded-xl active:scale-[0.96]',
                  sortBy !== 'default' && 'border-vision/45 text-vision',
                )}
                aria-label={t('servers.sortMenu')}
                title={`${t('servers.sortMenu')}: ${sortLabels[sortBy]}`}
              >
                <ArrowUpDown size={15} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(['default', 'latency', 'name', 'protocol'] as const).map((k) => (
                <DropdownMenuItem
                  key={k}
                  onClick={() => setUserSort(k)}
                  className="flex items-center justify-between gap-4 text-xs"
                >
                  <span>{sortLabels[k]}</span>
                  {sortBy === k && <Check size={13} className="text-vision" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      {/* Main content — full-page smooth scroll, no inner clip box or gray scrollbar */}
      {isLoading ? (
        <div className="mt-16 flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : servers.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="mt-4 space-y-3">
          {/* Subscription Group Cards */}
          {subGroups.map(({ sub, servers: groupServers }) => {
            const isCollapsed = collapsed.has(sub.url)
            const used = sub.upload_bytes + sub.download_bytes
            const pct =
              sub.total_bytes > 0
                ? Math.min(100, Math.round((used / sub.total_bytes) * 100))
                : 0
            const updatedLabel = formatShortTimestamp(sub.last_updated)
            const announceLines = (sub.announce ?? '')
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean)

            return (
              <section key={sub.url} className="glass-panel overflow-hidden rounded-2xl">
                {/* Subscription Header Row */}
                <div className="flex items-center justify-between gap-2 px-3.5 py-3 sm:px-4">
                  <button
                    type="button"
                    onClick={() => toggleGroup(sub.url)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    aria-expanded={!isCollapsed}
                  >
                    <ChevronDown
                      size={16}
                      className={cn(
                        'shrink-0 text-muted-foreground transition-transform duration-200',
                        isCollapsed && '-rotate-90',
                      )}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-foreground">
                        {sub.name || sub.url}
                      </div>
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        {sub.update_interval_hours} {t('servers.intervalHours')}
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {updatedLabel && (
                      <span className="hidden font-mono text-[11px] tabular-nums text-muted-foreground sm:inline">
                        {updatedLabel}
                      </span>
                    )}
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-vision/12 px-1.5 font-mono text-[11px] font-medium tabular-nums text-vision">
                      {groupServers.length}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 rounded-full"
                      onClick={() => handleRefreshSub(sub.url)}
                      disabled={refreshingSubUrl != null}
                      aria-label={t('servers.refreshSub')}
                      title={t('servers.refreshSub')}
                    >
                      <RefreshCw
                        size={14}
                        className={refreshingSubUrl === sub.url ? 'animate-spin' : ''}
                      />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 rounded-full"
                          aria-label={sub.name || 'Subscription actions'}
                        >
                          <MoreHorizontal size={15} />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => handleRefreshSub(sub.url)}>
                          <RefreshCw size={14} /> {t('servers.refreshSub')}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleCopyText(sub.url)}>
                          <Copy size={14} /> {t('servers.copySubUrl')}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => setDeleteSub(sub)}
                        >
                          <Trash2 size={14} /> {t('servers.deleteSub')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>

                {/* Quota & Expiry Progress Bar */}
                {(sub.total_bytes > 0 || sub.expire_at > 0) && (
                  <div className="flex items-center gap-3 px-4 pb-3">
                    {sub.expire_at > 0 && (
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {formatExpiry(sub.expire_at, locale)}
                      </span>
                    )}
                    {sub.total_bytes > 0 && (
                      <>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                          <div
                            className="h-full rounded-full transition-[width] duration-300"
                            style={{
                              width: `${pct}%`,
                              background: pct > 90 ? 'var(--destructive)' : 'var(--vision)',
                            }}
                          />
                        </div>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {formatBytes(used)} / {formatBytes(sub.total_bytes)}
                        </span>
                      </>
                    )}
                  </div>
                )}

                {/* Subscription Announcement & Support link (when provided by server headers) */}
                {!isCollapsed && (announceLines.length > 0 || sub.web_page_url) && (
                  <div className="space-y-2 border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">
                    {announceLines.map((line, idx) => (
                      <p key={idx} className="leading-relaxed text-foreground/80">
                        {line}
                      </p>
                    ))}
                    {sub.web_page_url && (
                      <a
                        href={sub.web_page_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-vision/12 px-2.5 py-1 text-xs font-medium text-vision transition-colors hover:bg-vision/20"
                      >
                        <HelpCircle size={13} />
                        {t('servers.support')}
                      </a>
                    )}
                  </div>
                )}

                {/* Compact Server Rows inside Subscription Card */}
                {!isCollapsed && groupServers.length > 0 && (
                  <div className="border-t border-border/60 p-1.5">
                    {groupServers.map((s) => (
                      <ServerRow
                        key={s.id}
                        server={s}
                        pingMs={s.id in pingMs ? pingMs[s.id] : s.last_ping_ms}
                        pingTested={s.id in pingMs}
                        pinging={pinging.has(s.id)}
                        activating={activateMut.isPending && activateMut.variables === s.id}
                        onActivate={() => activateMut.mutate(s.id)}
                        onPing={() => handlePing(s.id)}
                        onShare={() => handleShare(s)}
                        onPreviewJson={() => handlePreviewJson(s)}
                        onConfigure={() => setConfigureServer(s)}
                        onDelete={() => setDeleteServer(s)}
                      />
                    ))}
                  </div>
                )}
              </section>
            )
          })}

          {/* Manual (Non-Subscription) Servers */}
          {manualServers.length > 0 && (
            <section className="glass-panel overflow-hidden rounded-2xl">
              {subGroups.length > 0 && (
                <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3.5 py-3 sm:px-4">
                  <button
                    type="button"
                    onClick={() => toggleGroup('__manual__')}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    aria-expanded={!collapsed.has('__manual__')}
                  >
                    <ChevronDown
                      size={16}
                      className={cn(
                        'shrink-0 text-muted-foreground transition-transform duration-200',
                        collapsed.has('__manual__') && '-rotate-90',
                      )}
                    />
                    <span className="truncate text-sm font-semibold text-foreground">
                      {t('servers.manualServers')}
                    </span>
                  </button>
                  <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-secondary px-1.5 font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                    {manualServers.length}
                  </span>
                </div>
              )}

              {!(subGroups.length > 0 && collapsed.has('__manual__')) && (
                <div className="p-1.5">
                  {manualServers.map((s) => (
                    <ServerRow
                      key={s.id}
                      server={s}
                      pingMs={s.id in pingMs ? pingMs[s.id] : s.last_ping_ms}
                      pingTested={s.id in pingMs}
                      pinging={pinging.has(s.id)}
                      activating={activateMut.isPending && activateMut.variables === s.id}
                      onActivate={() => activateMut.mutate(s.id)}
                      onPing={() => handlePing(s.id)}
                      onShare={() => handleShare(s)}
                      onPreviewJson={() => handlePreviewJson(s)}
                      onConfigure={() => setConfigureServer(s)}
                      onDelete={() => setDeleteServer(s)}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Unified Add / Import Dialog */}
      <AddOrImportDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onImport={runSmartImport}
      />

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
        <AlertDialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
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
        <AlertDialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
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
// ServerRow — sleek single-row item, zero neon glow, click row to select
// ---------------------------------------------------------------------------

function ServerRow({
  server,
  pingMs,
  pingTested,
  pinging,
  activating,
  onActivate,
  onPing,
  onShare,
  onPreviewJson,
  onConfigure,
  onDelete,
}: {
  server: Server
  pingMs?: number | null
  pingTested: boolean
  pinging: boolean
  activating: boolean
  onActivate: () => void
  onPing: () => void
  onShare: () => void
  onPreviewJson: () => void
  onConfigure: () => void
  onDelete: () => void
}) {
  const { t } = useT()
  const connState = useVisionStore((s) => s.connState)
  const isConnected = connState === 'connected'
  const active = server.is_active

  const latencyColor =
    typeof pingMs === 'number'
      ? pingMs < 120
        ? 'text-emerald-600 dark:text-emerald-400'
        : pingMs < 300
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-red-600 dark:text-red-400'
      : pingTested
        ? 'text-red-500'
        : 'text-muted-foreground'

  const metaParts: string[] = []
  if (server.network) metaParts.push(server.network.toUpperCase())
  if (server.security && server.security !== 'none') {
    metaParts.push(server.security.toUpperCase())
  }

  const country = extractCountryFromName(server.name)

  return (
    <div
      className={cn(
        'vision-compact-row group flex items-center gap-2.5 rounded-xl border px-2.5 py-2 transition-[background-color,border-color] duration-150',
        active
          ? 'border-vision/35 bg-vision/[0.08]'
          : 'border-transparent hover:bg-secondary/60',
      )}
    >
      {/* Clickable main area selects/switches server */}
      <button
        type="button"
        onClick={onActivate}
        disabled={activating || connState === 'connecting'}
        className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-vision/50"
      >
        <span
          className={cn(
            'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors',
            active
              ? 'bg-vision/15 text-vision'
              : 'bg-secondary/80 text-muted-foreground',
          )}
        >
          {activating ? (
            <Loader2 size={15} className="animate-spin text-vision" />
          ) : (
            <>
              <CountryFlag code={country.code} />
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-vision text-vision-foreground ring-2 ring-card"
                >
                  <Check size={10} strokeWidth={3} />
                </span>
              )}
            </>
          )}
        </span>

        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium leading-snug text-foreground">
            {country.cleanName}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 truncate font-mono text-[11px] text-muted-foreground">
            <span className={cn('font-semibold', protocolTextClass(server.protocol))}>
              {protocolLabel(server.protocol)}
            </span>
            {metaParts.map((part) => (
              <span key={part} className="flex items-center gap-1.5">
                <span className="opacity-40">·</span>
                <span>{part}</span>
              </span>
            ))}
            <span className="opacity-40">·</span>
            <span className="vision-sensitive truncate">{server.address}</span>
          </div>
        </div>
      </button>

      {/* Latency pill (tap to re-ping) + compact overflow menu */}
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onPing}
          disabled={pinging}
          className={cn(
            'min-w-[44px] rounded-lg px-2 py-1.5 text-right font-mono text-xs tabular-nums transition-colors hover:bg-secondary',
            latencyColor,
          )}
          title={t('servers.testLatency')}
        >
          {pinging ? (
            <Loader2 size={13} className="ml-auto animate-spin" />
          ) : typeof pingMs === 'number' ? (
            `${pingMs}${t('servers.ms')}`
          ) : pingTested ? (
            '×'
          ) : (
            '—'
          )}
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 rounded-lg text-muted-foreground hover:text-foreground"
              aria-label={`${t('servers.configure')} ${server.name}`}
            >
              <MoreHorizontal size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onPing}>
              <Zap size={14} /> {t('servers.testLatency')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onShare}>
              <QrCode size={14} /> {t('servers.share')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onPreviewJson}>
              <FileJson size={14} /> {t('servers.viewJson')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onConfigure}>
              <Pencil size={14} /> {t('servers.configure')}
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
  )
}

// ---------------------------------------------------------------------------
// EmptyState — quiet, no duplicate button, no filler protocol list
// ---------------------------------------------------------------------------

function EmptyState() {
  const { t } = useT()
  return (
    <div className="mt-16 flex flex-col items-center gap-3 py-12 text-center">
      <img
        src="/logo/vision_logo.svg"
        alt=""
        width={48}
        height={29}
        className="h-8 w-auto opacity-35"
      />
      <p className="text-sm text-muted-foreground">{t('servers.empty')}</p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Unified Add / Import Dialog (replaces bulky top import card)
// ---------------------------------------------------------------------------

function AddOrImportDialog({
  open,
  onOpenChange,
  onImport,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  onImport: (raw: string) => Promise<boolean>
}) {
  const { t } = useT()
  const qc = useQueryClient()
  const [tab, setTab] = useState<'import' | 'manual'>('import')
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)

  async function handleImportSubmit() {
    if (!text.trim()) return
    setPending(true)
    try {
      const ok = await onImport(text)
      if (ok) {
        setText('')
        onOpenChange(false)
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('servers.parseError'))
    } finally {
      setPending(false)
    }
  }

  async function handlePaste() {
    try {
      const clip = (await navigator.clipboard.readText()).trim()
      if (!clip) return
      setText(clip)
    } catch {
      toast.error(t('servers.parseError'))
    }
  }

  async function handleManualSubmit(form: ServerFormValues) {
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
      <DialogContent className="vision-scroll max-h-[85dvh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('servers.add')}</DialogTitle>
        </DialogHeader>

        {/* Clean 2-tab switcher */}
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-secondary p-1">
          <button
            type="button"
            onClick={() => setTab('import')}
            className={cn(
              'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
              tab === 'import'
                ? 'bg-card text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t('servers.importTab')}
          </button>
          <button
            type="button"
            onClick={() => setTab('manual')}
            className={cn(
              'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
              tab === 'manual'
                ? 'bg-card text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {t('servers.manualTab')}
          </button>
        </div>

        {tab === 'import' ? (
          <div className="space-y-3 pt-1">
            <Textarea
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t('servers.addKey')}
              className="font-mono text-xs"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handlePaste}
                className="gap-1.5"
              >
                <ClipboardPaste size={14} />
                {t('servers.importFromClipboard')}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleImportSubmit}
                disabled={!text.trim() || pending}
                className="gap-1.5 bg-vision text-vision-foreground hover:bg-vision/90"
              >
                {pending && <Loader2 size={14} className="animate-spin" />}
                {t('servers.importBtn')}
              </Button>
            </div>
          </div>
        ) : (
          <ServerForm
            key="add"
            initial={EMPTY_FORM}
            onSubmit={handleManualSubmit}
            pending={pending}
            submitLabel={t('common.save')}
            onCancel={() => onOpenChange(false)}
            cancelLabel={t('common.cancel')}
          />
        )}
      </DialogContent>
    </Dialog>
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
      <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('servers.shareTitle')}</DialogTitle>
          <DialogDescription>{data?.name}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4 py-2">
          {svgMarkup && (
            <div
              className="vision-sensitive w-52 rounded-2xl bg-white p-3 shadow-sm"
              dangerouslySetInnerHTML={{ __html: svgMarkup }}
            />
          )}
          <div className="flex w-full gap-2">
            <Input
              readOnly
              value={data?.uri ?? ''}
              className="vision-sensitive flex-1 font-mono text-xs"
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
      <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('servers.jsonTitle')}</DialogTitle>
          <DialogDescription>{data?.name}</DialogDescription>
        </DialogHeader>
        <pre className="vision-scroll vision-sensitive max-h-[60dvh] overflow-auto rounded-xl border border-border bg-secondary/50 p-3.5 font-mono text-xs leading-relaxed text-foreground">
          {data?.json ?? ''}
        </pre>
        <div className="flex justify-end">
          <Button size="sm" onClick={handleCopy} className="gap-1.5">
            <Copy size={13} /> {t('common.copy')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Configure Dialog
// ---------------------------------------------------------------------------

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
      <DialogContent className="vision-scroll max-h-[85dvh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-2xl">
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
              placeholder="Frankfurt"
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
                placeholder={isSs ? 'aes-256-gcm' : isTuic ? '' : 'none'}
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
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children(id)}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Per-server Profiles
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
        <h4 className="text-sm font-medium text-foreground/80">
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
        <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-xs text-muted-foreground">
          {t('servers.noConfigs')}
        </p>
      ) : (
        <div className="space-y-2">
          {configs.map((c) => {
            const isOpen = openAcc.has(c.id)
            return (
              <div key={c.id} className="glass-panel overflow-hidden rounded-xl">
                <button
                  type="button"
                  onClick={() => toggle(c.id)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-secondary/50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Settings2 size={14} className="shrink-0 text-muted-foreground" />
                    <span className="truncate text-sm font-medium">{c.name}</span>
                  </span>
                  <ChevronDown
                    size={14}
                    className={cn(
                      'text-muted-foreground transition-transform duration-200',
                      isOpen && 'rotate-180',
                    )}
                  />
                </button>
                {isOpen && (
                  <div className="border-t border-border/60 px-4 pb-4 pt-3">
                    <ConfigForm key={c.id} config={c} serverId={serverId} />
                  </div>
                )}
              </div>
            )
          })}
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
    <div className="flex items-center justify-between rounded-xl border border-border bg-secondary/35 px-3 py-2">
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
    <div className="glass-panel rounded-xl p-3">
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
