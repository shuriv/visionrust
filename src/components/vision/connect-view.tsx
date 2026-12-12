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
} from 'lucide-react'

import { useT } from '@/lib/i18n-react'
import { useVisionStore, type ConnState } from '@/lib/store'
import {
  formatBytes,
  formatDuration,
  formatSpeed,
} from '@/lib/format'
import { cn } from '@/lib/utils'
import { VisionBackground } from './vision-background'
import {
  vpnConnect,
  vpnDisconnect,
  listServers,
  type VlessServer,
} from '@/lib/tauri-bridge'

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
  const setIpInfo = useVisionStore((s) => s.setIpInfo)

  const [now, setNow] = useState<number>(() => Date.now())
  const [showSuccessCheck, setShowSuccessCheck] = useState(false)
  const sessionIdRef = useRef<string | null>(null)

  const { data: servers = [] } = useQuery({
    queryKey: ['servers'],
    queryFn: listServers,
  })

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

  const connected = connState === 'connected'
  const uptime =
    connected && connectedAt != null
      ? Math.max(0, Math.floor((now - connectedAt) / 1000))
      : 0

  const dotStyle = resolveDotStyle(connState)
  const statusText = resolveStatusText(connState, t)
  const interactive = connState === 'disconnected' || connState === 'connected'

  return (
    <div className="vision-sector-in relative flex h-dvh w-full flex-col items-center justify-center overflow-hidden px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
      <VisionBackground connected={connected} />

      <div className="relative z-10 flex w-full max-w-sm flex-col items-center gap-7">
        {/* Brand mark + wordmark */}
        <div className="flex flex-col items-center gap-2">
          <img
            src="/logo/vision_logo.svg"
            alt="Vision"
            width={56}
            height={34}
            className="h-9 w-auto select-none sm:h-11"
          />
          <h1 className="font-display text-4xl leading-none tracking-tight text-foreground sm:text-5xl">
            VISION
          </h1>
        </div>

        {/* Tactile connect button */}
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
              'group relative flex h-28 w-28 items-center justify-center rounded-full border-2 transition-[transform,border-color,background-color,box-shadow] duration-300 ease-out sm:h-32 sm:w-32',
              'bg-card/85 dark:bg-black/30',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vision/60',
              interactive && 'cursor-pointer hover:scale-[1.03] active:scale-[0.96]',
              !interactive && 'cursor-wait',
              connected
                ? 'border-vision vision-connect-ring'
                : 'border-foreground/15 hover:border-foreground/35 dark:border-white/25 dark:hover:border-white/45',
            )}
          >
            <ButtonIcon
              connState={connState}
              showSuccessCheck={showSuccessCheck}
            />
          </button>
        </div>

        {/* Status + compact live telemetry */}
        <div
          className="flex flex-col items-center gap-2.5 text-center"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2">
            <span
              className="h-2 w-2 rounded-full transition-colors duration-300"
              style={dotStyle}
            />
            <span className="text-base font-medium tracking-tight text-foreground sm:text-lg">
              {statusText}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1 font-mono tabular-nums">
              <ArrowDown size={12} style={{ color: 'var(--vision)' }} />
              {connected && downBps > 0 ? formatSpeed(downBps) : formatBytes(liveDownload)}
            </span>
            <span className="flex items-center gap-1 font-mono tabular-nums">
              <ArrowUp size={12} className="text-emerald-600 dark:text-emerald-400" />
              {connected && upBps > 0 ? formatSpeed(upBps) : formatBytes(liveUpload)}
            </span>
            <span className="text-foreground/25">·</span>
            <span className="font-mono tabular-nums">{formatDuration(uptime)}</span>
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
          size={34}
          className="text-foreground/75 transition-colors duration-200 group-hover:text-foreground"
        />
      )
    case 'connecting':
    case 'disconnecting':
      return <Loader2 size={34} className="animate-spin text-amber-500 dark:text-amber-400" />
    case 'connected':
      if (showSuccessCheck) {
        return (
          <span className="t-success-check" data-state="in">
            <svg
              width="50"
              height="50"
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
          size={38}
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
      return { background: '#f59e0b' }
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
