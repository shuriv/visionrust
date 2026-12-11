'use client'

import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Power,
  Loader2,
  ArrowDown,
  ArrowUp,
  Check,
  Zap,
  Globe,
  Shield,
  ChevronDown,
  RefreshCw,
  Sparkles,
} from 'lucide-react'

import { useT } from '@/lib/i18n-react'
import { useVisionStore, type ConnState } from '@/lib/store'
import {
  countryFlag,
  formatBytes,
  formatDuration,
  formatSpeed,
} from '@/lib/format'
import { cn } from '@/lib/utils'
import { VisionBackground } from './vision-background'
import {
  vpnConnect,
  vpnConnectFastest,
  vpnDisconnect,
  listServers,
  activateServer,
  getAppSettings,
  saveAppSettings,
  getSystemInfo,
  checkIpInfo,
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type VlessServer,
} from '@/lib/tauri-bridge'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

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

export function ConnectView() {
  const { t } = useT()
  const qc = useQueryClient()

  const connState = useVisionStore((s) => s.connState)
  const setConnState = useVisionStore((s) => s.setConnState)
  const activeServerId = useVisionStore((s) => s.activeServerId)
  const setActiveServerId = useVisionStore((s) => s.setActiveServerId)
  const setSector = useVisionStore((s) => s.setSector)
  const connectedAt = useVisionStore((s) => s.connectedAt)
  const setConnectedAt = useVisionStore((s) => s.setConnectedAt)
  const liveUpload = useVisionStore((s) => s.liveUpload)
  const liveDownload = useVisionStore((s) => s.liveDownload)
  const upBps = useVisionStore((s) => s.upBps)
  const downBps = useVisionStore((s) => s.downBps)
  const resetLive = useVisionStore((s) => s.resetLive)
  const pingMs = useVisionStore((s) => s.pingMs)
  const ipInfo = useVisionStore((s) => s.ipInfo)
  const setIpInfo = useVisionStore((s) => s.setIpInfo)

  // Initialize `now` lazily so returning to Connect never flickers `00:00:00`.
  const [now, setNow] = useState<number>(() => Date.now())
  const [showSuccessCheck, setShowSuccessCheck] = useState(false)
  const [findingFastest, setFindingFastest] = useState(false)
  const [checkingIp, setCheckingIp] = useState(false)
  const sessionIdRef = useRef<string | null>(null)

  const { data: servers = [] } = useQuery({
    queryKey: ['servers'],
    queryFn: listServers,
  })

  const { data: settings = DEFAULT_APP_SETTINGS } = useQuery({
    queryKey: ['app-settings'],
    queryFn: getAppSettings,
  })

  const { data: sysInfo } = useQuery({
    queryKey: ['system-info'],
    queryFn: getSystemInfo,
    staleTime: Infinity,
  })

  // Reconcile store activeServerId with DB active server.
  useEffect(() => {
    if (servers.length === 0) return
    const current = servers.find((s) => s.id === activeServerId)
    if (!current) {
      const dbActive = servers.find((s) => s.is_active) ?? servers[0]
      if (dbActive) setActiveServerId(dbActive.id)
    }
  }, [servers, activeServerId, setActiveServerId])

  useEffect(() => {
    if (connectedAt == null) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [connectedAt])

  useEffect(() => {
    if (!showSuccessCheck) return
    const timer = setTimeout(() => setShowSuccessCheck(false), 1200)
    return () => clearTimeout(timer)
  }, [showSuccessCheck])

  const activeServer: VlessServer | undefined =
    servers.find((s) => s.id === activeServerId) ??
    servers.find((s) => s.is_active)

  const activePing =
    activeServer != null
      ? (pingMs[activeServer.id] ?? activeServer.last_ping_ms)
      : null

  async function refreshIp(silent = false) {
    setCheckingIp(true)
    try {
      const info = await checkIpInfo()
      setIpInfo(info)
    } catch {
      if (!silent) toast.error(t('common.error'))
    } finally {
      setCheckingIp(false)
    }
  }

  async function handleConnectClick() {
    if (connState === 'disconnected') {
      const target = activeServer
      if (!target) {
        toast.error(t('connect.selectServerFirst'))
        setSector('servers')
        return
      }
      setConnState('connecting')
      try {
        const sid = await vpnConnect(target.id)
        sessionIdRef.current = sid || null
        setConnectedAt(Date.now())
        setNow(Date.now())
        setConnState('connected')
        setShowSuccessCheck(true)
        setTimeout(() => void refreshIp(true), 1400)
      } catch (e) {
        sessionIdRef.current = null
        setConnState('disconnected')
        toast.error(e instanceof Error ? e.message : 'Failed to connect')
      }
      return
    }
    if (connState === 'connected') {
      setConnState('disconnecting')
      const sid = sessionIdRef.current
      const dur = connectedAt ? Math.floor((Date.now() - connectedAt) / 1000) : 0
      try {
        await vpnDisconnect(sid ?? '', dur, liveUpload, liveDownload)
      } catch (e) {
        console.error('[connect-view] vpn disconnect failed', e)
      }
      qc.invalidateQueries({ queryKey: ['sessions'] })
      sessionIdRef.current = null
      setConnectedAt(null)
      resetLive()
      setIpInfo(null)
      setConnState('disconnected')
    }
  }

  async function handleConnectFastest() {
    if (servers.length === 0) {
      toast.error(t('connect.selectServerFirst'))
      setSector('servers')
      return
    }
    setFindingFastest(true)
    setConnState('connecting')
    try {
      const res = await vpnConnectFastest()
      sessionIdRef.current = res.session_id || null
      setActiveServerId(res.server_id)
      setConnectedAt(Date.now())
      setNow(Date.now())
      setConnState('connected')
      setShowSuccessCheck(true)
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(
        `${t('connect.connectedFastest')}: ${res.server_name} (${res.latency_ms}${t('servers.ms')})`,
      )
      setTimeout(() => void refreshIp(true), 1400)
    } catch (e) {
      setConnState('disconnected')
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setFindingFastest(false)
    }
  }

  async function handleQuickSelectServer(srv: VlessServer) {
    try {
      await activateServer(srv.id)
      setActiveServerId(srv.id)
      qc.invalidateQueries({ queryKey: ['servers'] })
      if (connState === 'connected') {
        setConnState('connecting')
        const sid = await vpnConnect(srv.id)
        sessionIdRef.current = sid || null
        setConnectedAt(Date.now())
        setNow(Date.now())
        setConnState('connected')
        setShowSuccessCheck(true)
        setTimeout(() => void refreshIp(true), 1400)
      }
    } catch (e) {
      setConnState('disconnected')
      toast.error(e instanceof Error ? e.message : t('common.error'))
    }
  }

  async function handleUpdateSetting(patch: Partial<AppSettings>) {
    const next: AppSettings = { ...settings, ...patch }
    if (patch.connection_mode === 'tun' && sysInfo && !sysInfo.is_elevated && sysInfo.platform !== 'android') {
      toast.warning(t('connect.tunNeedsAdmin'))
    }
    try {
      await saveAppSettings(next)
      qc.invalidateQueries({ queryKey: ['app-settings'] })
      if (connState === 'connected' && activeServer) {
        setConnState('connecting')
        const sid = await vpnConnect(activeServer.id)
        sessionIdRef.current = sid || null
        setConnectedAt(Date.now())
        setNow(Date.now())
        setConnState('connected')
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    }
  }

  const connected = connState === 'connected'
  const uptime =
    connected && connectedAt != null
      ? Math.max(0, Math.floor((now - connectedAt) / 1000))
      : 0

  const dotStyle = resolveDotStyle(connState)
  const statusText = findingFastest
    ? t('connect.findingFastest')
    : resolveStatusText(connState, t)
  const subtitleText = resolveSubtitleText(connState, t)
  const subtitleClass = resolveSubtitleClass(connState)
  const interactive =
    !findingFastest && (connState === 'disconnected' || connState === 'connected')

  const routingLabels: Record<string, string> = {
    'bypass-lan': t('servers.routingBypassLan'),
    'bypass-ru': t('servers.routingBypassRu'),
    'bypass-cn': t('servers.routingBypassCn'),
    global: t('servers.routingGlobal'),
  }

  return (
    <div className="vision-sector-in relative flex h-screen w-full flex-col items-center overflow-hidden px-4">
      <VisionBackground connected={connected} />

      <div
        className="vision-hide-scroll relative z-10 flex w-full max-w-lg flex-col items-center overflow-y-auto"
        style={{ height: 'calc(100vh - 112px)' }}
      >
        <div className="my-auto flex w-full flex-col items-center gap-5 py-4">
          {/* Brand block — uses orange Vision SVG eye so it works on both dark & light themes */}
          <div className="flex flex-col items-center gap-1.5">
            <img
              src="/logo/vision_logo.svg"
              alt="Vision"
              width={64}
              height={38}
              className="h-10 w-auto select-none sm:h-12"
            />
            <h1 className="font-display text-gradient-vision text-4xl leading-none tracking-tight sm:text-5xl">
              VISION
            </h1>
          </div>

          {/* Primary tactile connect button */}
          <div
            className={cn(
              'relative',
              connState === 'disconnected' && 'vision-pulse-ring',
            )}
          >
            <button
              type="button"
              onClick={handleConnectClick}
              disabled={!interactive}
              aria-label={
                connState === 'disconnected'
                  ? t('connect.btnConnect')
                  : connState === 'connected'
                    ? t('connect.btnDisconnect')
                    : statusText
              }
              aria-pressed={connected}
              className={cn(
                'group relative flex h-28 w-28 items-center justify-center rounded-full border-2 bg-black/25 transition-[transform,border-color,box-shadow] duration-300 ease-out sm:h-32 sm:w-32',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vision/60',
                interactive && 'cursor-pointer hover:scale-105 active:scale-[0.96]',
                !interactive && 'cursor-wait',
                connected
                  ? 'border-vision vision-glow'
                  : 'border-white/25 hover:border-white/50',
              )}
            >
              <ButtonIcon
                connState={connState}
                showSuccessCheck={showSuccessCheck}
              />
            </button>
          </div>

          {/* Live status + real-time throughput + uptime */}
          <div
            className="flex flex-col items-center gap-1.5 text-center"
            role="status"
            aria-live="polite"
          >
            <div className="flex items-center gap-2.5">
              <span
                className="h-2.5 w-2.5 rounded-full transition-colors duration-300"
                style={dotStyle}
              />
              <span className="font-display text-xl tracking-tight text-white">
                {statusText}
              </span>
            </div>
            <p
              className={cn(
                'min-h-[1em] text-xs transition-colors duration-300',
                subtitleClass,
              )}
            >
              {subtitleText}
            </p>

            {/* Live speeds + session totals + uptime */}
            <div className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-white/75">
              <span className="flex items-center gap-1 font-mono tabular-nums">
                <ArrowDown size={12} style={{ color: 'var(--vision)' }} />
                {connected && downBps > 0 ? formatSpeed(downBps) : formatBytes(liveDownload)}
              </span>
              <span className="flex items-center gap-1 font-mono tabular-nums">
                <ArrowUp size={12} className="text-emerald-400" />
                {connected && upBps > 0 ? formatSpeed(upBps) : formatBytes(liveUpload)}
              </span>
              <span className="text-white/30">·</span>
              <span className="font-mono tabular-nums">{formatDuration(uptime)}</span>
            </div>
          </div>

          {/* Active server quick picker + Fastest auto-connect button */}
          <div className="flex w-full max-w-md items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-2xl border border-white/15 bg-black/45 px-3.5 py-2.5 text-left text-white transition-[background-color,border-color,transform] duration-200 hover:border-white/30 hover:bg-black/60 active:scale-[0.98]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {activeServer ? (
                      <span
                        className="shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white"
                        style={{ background: protocolColor(activeServer.protocol) }}
                      >
                        {protocolLabel(activeServer.protocol)}
                      </span>
                    ) : (
                      <Globe size={15} className="shrink-0 text-white/50" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-white">
                        {activeServer?.name ?? t('connect.noServer')}
                      </div>
                      <div className="truncate font-mono text-[10px] text-white/55">
                        {activeServer
                          ? `${activeServer.address}:${activeServer.port}`
                          : t('connect.selectServerFirst')}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {activePing != null && (
                      <span
                        className={cn(
                          'font-mono text-[11px] tabular-nums',
                          activePing < 120
                            ? 'text-emerald-400'
                            : activePing < 300
                              ? 'text-amber-400'
                              : 'text-red-400',
                        )}
                      >
                        {activePing}
                        {t('servers.ms')}
                      </span>
                    )}
                    <ChevronDown size={14} className="text-white/50" />
                  </div>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="max-h-72 w-72 overflow-y-auto">
                {servers.length === 0 ? (
                  <DropdownMenuItem onClick={() => setSector('servers')}>
                    {t('connect.selectServerFirst')}
                  </DropdownMenuItem>
                ) : (
                  <>
                    {servers.slice(0, 20).map((s) => {
                      const ms = pingMs[s.id] ?? s.last_ping_ms
                      return (
                        <DropdownMenuItem
                          key={s.id}
                          onClick={() => handleQuickSelectServer(s)}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{
                                background:
                                  s.id === activeServer?.id
                                    ? 'var(--vision)'
                                    : 'transparent',
                                border:
                                  s.id === activeServer?.id
                                    ? 'none'
                                    : '1px solid currentColor',
                              }}
                            />
                            <span className="truncate text-xs">{s.name}</span>
                          </span>
                          {ms != null && (
                            <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                              {ms}ms
                            </span>
                          )}
                        </DropdownMenuItem>
                      )
                    })}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setSector('servers')}>
                      {t('servers.title')} ({servers.length})…
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            <button
              type="button"
              onClick={handleConnectFastest}
              disabled={findingFastest || connState === 'connecting' || connState === 'disconnecting'}
              className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-2xl border border-vision/40 bg-vision/20 px-3.5 py-2.5 text-xs font-medium text-white transition-[background-color,border-color,transform] duration-200 hover:bg-vision/30 active:scale-[0.96] disabled:opacity-50"
              title={t('connect.autoFastest')}
            >
              {findingFastest ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Zap size={14} className="text-[color:var(--vision)]" />
              )}
              <span>{t('connect.autoFastest')}</span>
            </button>
          </div>

          {/* Quick control pills: Connection Mode · Routing · Auto-Switch · Exit IP */}
          <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
            {/* Mode toggle pill */}
            <button
              type="button"
              onClick={() =>
                handleUpdateSetting({
                  connection_mode: settings.connection_mode === 'tun' ? 'proxy' : 'tun',
                })
              }
              className="flex min-h-[32px] items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3 py-1 text-white/85 transition-[background-color,border-color,transform] hover:border-white/30 hover:bg-black/55 active:scale-[0.96]"
            >
              <Shield size={12} className="text-[color:var(--vision)]" />
              <span>
                {settings.connection_mode === 'tun'
                  ? t('connect.modeTun')
                  : t('connect.modeProxy')}
              </span>
            </button>

            {/* Routing selector pill */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex min-h-[32px] items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3 py-1 text-white/85 transition-[background-color,border-color,transform] hover:border-white/30 hover:bg-black/55 active:scale-[0.96]"
                >
                  <Globe size={12} className="text-sky-400" />
                  <span>{routingLabels[settings.routing_mode] ?? settings.routing_mode}</span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center">
                {(['bypass-lan', 'bypass-ru', 'bypass-cn', 'global'] as const).map(
                  (mode) => (
                    <DropdownMenuItem
                      key={mode}
                      onClick={() => handleUpdateSetting({ routing_mode: mode })}
                      className="flex items-center justify-between gap-3 text-xs"
                    >
                      <span>{routingLabels[mode]}</span>
                      {settings.routing_mode === mode && (
                        <Check size={12} className="text-[color:var(--vision)]" />
                      )}
                    </DropdownMenuItem>
                  ),
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* Auto-Switch pill */}
            {settings.auto_switch && (
              <span className="flex min-h-[32px] items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1 text-emerald-300">
                <Sparkles size={11} />
                Auto
              </span>
            )}

            {/* Exit IP Check pill */}
            <button
              type="button"
              onClick={() => refreshIp(false)}
              disabled={checkingIp}
              className="flex min-h-[32px] items-center gap-1.5 rounded-full border border-white/15 bg-black/40 px-3 py-1 font-mono text-white/80 transition-[background-color,border-color,transform] hover:border-white/30 hover:bg-black/55 active:scale-[0.96]"
            >
              <RefreshCw size={11} className={checkingIp ? 'animate-spin' : ''} />
              <span>
                {checkingIp
                  ? t('connect.checkingIp')
                  : ipInfo
                    ? `${countryFlag(ipInfo.country_code)} ${ipInfo.ip}${ipInfo.country_code ? ` · ${ipInfo.country_code}` : ''}`.trim()
                    : t('connect.checkIp')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function ButtonIcon({
  connState,
  showSuccessCheck,
}: {
  connState: ConnState
  showSuccessCheck: boolean
}) {
  switch (connState) {
    case 'disconnected':
      return (
        <Power
          size={36}
          className="text-white/80 transition-colors duration-200 group-hover:text-white"
        />
      )
    case 'connecting':
    case 'disconnecting':
      return <Loader2 size={36} className="animate-spin text-amber-400" />
    case 'connected':
      if (showSuccessCheck) {
        return (
          <span className="t-success-check" data-state="in">
            <svg
              width="54"
              height="54"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ color: 'var(--vision)' }}
              aria-hidden="true"
            >
              <path d="M5 13l4 4L19 7" />
            </svg>
          </span>
        )
      }
      return (
        <Check
          size={40}
          strokeWidth={2.5}
          className="text-[color:var(--vision)]"
        />
      )
  }
}

function resolveDotStyle(connState: ConnState): React.CSSProperties {
  switch (connState) {
    case 'connected':
      return { background: 'var(--vision)' }
    case 'connecting':
    case 'disconnecting':
      return { background: '#fbbf24' }
    case 'disconnected':
    default:
      return { background: 'var(--destructive)' }
  }
}

type TFn = (path: string) => string

function resolveStatusText(connState: ConnState, t: TFn): string {
  switch (connState) {
    case 'connecting':
      return t('connect.statusConnecting')
    case 'connected':
      return t('connect.statusConnected')
    case 'disconnecting':
      return t('connect.statusDisconnecting')
    case 'disconnected':
    default:
      return t('connect.statusDisconnected')
  }
}

function resolveSubtitleText(connState: ConnState, t: TFn): string {
  switch (connState) {
    case 'connected':
      return t('connect.protected')
    case 'connecting':
      return t('connect.btnConnecting')
    case 'disconnecting':
      return ''
    case 'disconnected':
    default:
      return t('connect.unprotected')
  }
}

function resolveSubtitleClass(connState: ConnState): string {
  switch (connState) {
    case 'connected':
      return 'text-[color:var(--vision)]'
    case 'disconnected':
      return 'text-red-400/85'
    case 'connecting':
    case 'disconnecting':
    default:
      return 'text-white/55'
  }
}
