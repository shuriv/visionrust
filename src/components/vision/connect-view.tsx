'use client'

import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { useQueryClient } from '@tanstack/react-query'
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
import { formatBytes, formatDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import { VisionBackground } from './vision-background'
import {
  vpnConnect,
  vpnDisconnect,
  vpnStatus,
  getActiveServer,
  isTauri,
} from '@/lib/tauri-bridge'

// ---------------------------------------------------------------------------
// ConnectView
// ---------------------------------------------------------------------------

/**
 * Connect sector — the home / hero screen.
 *
 * A large tactile connect button sits in the dark eye of the PrismaticBurst
 * shader. The button drives a four-state machine (`disconnected` →
 * `connecting` → `connected` → `disconnecting` → …) backed by the Zustand
 * store, and each transition is mirrored to the Session API so the
 * Statistics view has real data to show.
 */
export function ConnectView() {
  const { t } = useT()
  const qc = useQueryClient()

  // --- store bindings -----------------------------------------------------
  const connState = useVisionStore((s) => s.connState)
  const setConnState = useVisionStore((s) => s.setConnState)
  const activeServerId = useVisionStore((s) => s.activeServerId)
  const setActiveServerId = useVisionStore((s) => s.setActiveServerId)
  const setSector = useVisionStore((s) => s.setSector)
  const connectedAt = useVisionStore((s) => s.connectedAt)
  const setConnectedAt = useVisionStore((s) => s.setConnectedAt)
  const liveUpload = useVisionStore((s) => s.liveUpload)
  const liveDownload = useVisionStore((s) => s.liveDownload)
  const resetLive = useVisionStore((s) => s.resetLive)

  // --- local UI state -----------------------------------------------------
  // `now` drives the uptime timer; only updated while connected.
  const [now, setNow] = useState(0)
  // Show the transitions.dev success-check animation briefly when entering
  // the connected state, then swap to a static check icon.
  const [showSuccessCheck, setShowSuccessCheck] = useState(false)

  // The id of the currently open session (set when we POST /api/sessions on
  // connect, cleared when we PATCH it on disconnect). Held in a ref because
  // it never drives render output.
  const sessionIdRef = useRef<string | null>(null)

  // --- effects ------------------------------------------------------------

  // Sync the store's activeServerId with the DB's isActive server on load.
  // Handles the case where localStorage was cleared but a server is still
  // marked active in the database — the connect button needs a store-level
  // activeServerId to know which server to open a session against.
  useEffect(() => {
    if (activeServerId) return
    getActiveServer().then((s) => {
      if (s) setActiveServerId(s.id)
    }).catch(() => {})
  }, [activeServerId, setActiveServerId])

  // Uptime ticker: ticks `now` every second while a session is live. The
  // uptime derivation below guards on `connectedAt != null && now > 0`, so
  // the first second after connect reads as 00:00:00 until the first tick —
  // standard timer behaviour, no synchronous setState in the effect body.
  useEffect(() => {
    if (connectedAt == null) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [connectedAt])

  // NOTE: live traffic counters stay at zero — the backend does not yet
  // expose per-session byte counts (Clash API integration is planned).
  // They are displayed as-is rather than fabricated.

  // connecting → connected. Calls the Tauri bridge (real sing-box in desktop,
  // HTTP API session in browser). In Tauri, vpnConnect spawns sing-box; we
  // transition to connected once it returns without error.
  useEffect(() => {
    if (connState !== 'connecting') return
    let cancelled = false
    const t = setTimeout(async () => {
      if (cancelled) return
      if (activeServerId) {
        try {
          const sid = await vpnConnect(activeServerId)
          if (cancelled) return
          sessionIdRef.current = sid || null
          if (isTauri) {
            // sing-box can die right after spawn (e.g. TUN permission);
            // verify the backend still considers itself connected before
            // showing the connected state. The app-level status listener
            // is the second line of defence.
            const st = await vpnStatus().catch(() => null)
            if (cancelled) return
            if (st && !st.connected) {
              setConnState('disconnected')
              toast.error('Connection failed — sing-box exited immediately. See Statistics → Logs.')
              return
            }
          }
        } catch (e) {
          console.error('[connect-view] vpn connect failed', e)
          if (cancelled) return
          setConnState('disconnected')
          toast.error(e instanceof Error ? e.message : 'Failed to connect')
          return
        }
      }
      if (cancelled) return
      setConnectedAt(Date.now())
      setConnState('connected')
      setShowSuccessCheck(true)
    }, 600)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [connState, activeServerId, setConnectedAt, setConnState])

  // Hide the success-check animation ~1.2s after it appears, swapping to a
  // static check icon.
  useEffect(() => {
    if (!showSuccessCheck) return
    const t = setTimeout(() => setShowSuccessCheck(false), 1200)
    return () => clearTimeout(t)
  }, [showSuccessCheck])

  // disconnecting → disconnected. Calls the Tauri bridge (kills sing-box in
  // desktop, patches the HTTP API session in browser).
  useEffect(() => {
    if (connState !== 'disconnecting') return
    let cancelled = false
    const t = setTimeout(async () => {
      if (cancelled) return
      const sid = sessionIdRef.current
      const dur = connectedAt ? Math.floor((Date.now() - connectedAt) / 1000) : 0
      try {
        await vpnDisconnect(sid ?? '', dur, liveUpload, liveDownload)
      } catch (e) {
        console.error('[connect-view] vpn disconnect failed', e)
      }
      // The session row just closed — refresh Statistics immediately.
      qc.invalidateQueries({ queryKey: ['sessions'] })
      sessionIdRef.current = null
      if (cancelled) return
      setConnectedAt(null)
      resetLive()
      setConnState('disconnected')
    }, 400)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [
    connState,
    connectedAt,
    liveUpload,
    liveDownload,
    setConnectedAt,
    resetLive,
    setConnState,
    qc,
  ])

  // --- handlers -----------------------------------------------------------

  function handleConnectClick() {
    if (connState === 'disconnected') {
      if (!activeServerId) {
        toast.error(t('connect.selectServerFirst'))
        setSector('servers')
        return
      }
      setConnState('connecting')
      return
    }
    if (connState === 'connected') {
      setConnState('disconnecting')
    }
    // connecting / disconnecting: ignore (button is disabled anyway).
  }

  // --- derived display values --------------------------------------------

  const connected = connState === 'connected'
  const uptime =
    connectedAt != null && now > 0
      ? Math.max(0, Math.floor((now - connectedAt) / 1000))
      : 0

  const dotStyle = resolveDotStyle(connState)
  const statusText = resolveStatusText(connState, t)
  const subtitleText = resolveSubtitleText(connState, t)
  const subtitleClass = resolveSubtitleClass(connState)

  const interactive = connState === 'disconnected' || connState === 'connected'

  const buttonAriaLabel =
    connState === 'disconnected'
      ? t('connect.btnConnect')
      : connState === 'connected'
        ? t('connect.btnDisconnect')
        : statusText

  // --- render -------------------------------------------------------------

  return (
    <div className="vision-sector-in relative flex h-screen w-full flex-col items-center overflow-hidden px-4">
      {/* Full-bleed prismatic background — fixed to the viewport so it always
          fills the entire screen. Sits behind everything (-z-10) and never
          intercepts pointer events. */}
      <VisionBackground connected={connected} />

      {/* ── Center column ────────────────────────────────────────────── */}
      {/* Fixed height = viewport minus dock (120px). Content NEVER reaches
          the dock. Scrolls internally if taller (scrollbar hidden). */}
      <div
        className="relative z-10 flex w-full max-w-md flex-col items-center overflow-y-auto"
        style={{ height: 'calc(100vh - 120px)' }}
      >
        <div className="flex w-full flex-col items-center gap-6 my-auto py-4">
          {/* Brand block — logo + wordmark only, no tagline */}
          <div className="flex flex-col items-center gap-2">
            <div className="relative h-14 w-14 sm:h-16 sm:w-16">
              <Image
                src="/logo/vision-logo-white-transparent-bg.png"
                alt="Vision"
                fill
                sizes="64px"
                className="object-contain"
                priority
              />
            </div>
            <h1 className="font-display text-gradient-vision text-4xl leading-none tracking-tight sm:text-5xl md:text-6xl">
              VISION
            </h1>
          </div>

          {/* THE connect button — sits in the dark eye of the burst.
              Border-only, no glass fill, no blur. */}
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
              aria-label={buttonAriaLabel}
              aria-pressed={connected}
              className={cn(
                'group relative flex h-28 w-28 items-center justify-center rounded-full border-2 bg-transparent transition-all duration-500 ease-out sm:h-32 sm:w-32',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vision/60',
                interactive && 'cursor-pointer hover:scale-105 active:scale-95',
                !interactive && 'cursor-wait',
                connected
                  ? 'border-vision vision-glow'
                  : 'border-foreground/20 hover:border-foreground/40',
              )}
            >
              <ButtonIcon
                connState={connState}
                showSuccessCheck={showSuccessCheck}
              />
            </button>
          </div>

          {/* Status line — simple, direct, under the button.
              Dot + status text + subtitle on one line, then traffic + uptime
              below. No card, no glass, no blur. */}
          <div className="flex flex-col items-center gap-1.5 text-center">
            <div className="flex items-center gap-2.5">
              <span
                className="h-2.5 w-2.5 rounded-full transition-colors duration-500"
                style={dotStyle}
              />
              <span className="font-display text-lg tracking-tight">
                {statusText}
              </span>
            </div>
            <p
              className={cn(
                'min-h-[1em] text-xs transition-colors duration-500',
                subtitleClass,
              )}
            >
              {subtitleText}
            </p>
            {/* Traffic + uptime — only meaningful when connected, but always
                rendered so the layout doesn't jump on state change. */}
            <div className="mt-1 flex items-center gap-4 text-xs text-foreground/60">
              <span className="flex items-center gap-1.5 tabular-nums">
                <ArrowDown size={12} style={{ color: 'var(--vision)' }} />
                {formatBytes(liveDownload)}
              </span>
              <span className="flex items-center gap-1.5 tabular-nums">
                <ArrowUp size={12} className="text-foreground/40" />
                {formatBytes(liveUpload)}
              </span>
              <span className="text-foreground/40">·</span>
              <span className="tabular-nums">
                {formatDuration(uptime)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Sub-components & helpers
// ---------------------------------------------------------------------------

/** The icon rendered inside the connect button, by state. */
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
          className="text-foreground/70 transition-colors duration-300 group-hover:text-foreground"
        />
      )
    case 'connecting':
      return <Loader2 size={36} className="animate-spin text-amber-400" />
    case 'disconnecting':
      return <Loader2 size={36} className="animate-spin text-amber-400" />
    case 'connected':
      if (showSuccessCheck) {
        // transitions.dev success-check: fades + rotates + bobs + draws the
        // path. `data-state="in"` triggers the keyframes; respects
        // prefers-reduced-motion (see globals.css).
        return (
          <span className="t-success-check" data-state="in">
            <svg
              width="56"
              height="56"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ color: 'var(--vision)' }}
            >
              {/* Path length ≈ 20 → matches the CSS stroke-dasharray. */}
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

/** Inline CSS for the status dot color (kept in JS so we can use raw vars). */
function resolveDotStyle(connState: ConnState): React.CSSProperties {
  switch (connState) {
    case 'connected':
      return { background: 'var(--vision)' }
    case 'connecting':
    case 'disconnecting':
      return { background: '#fbbf24' } // amber-400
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
      // No dedicated key for a disconnecting subtitle; the status line
      // ("Disconnecting…") already carries the state. Leave the subtitle
      // blank — `min-h-[1em]` on the <p> reserves the line so the card
      // doesn't jump.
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
      return 'text-destructive/80'
    case 'connecting':
    case 'disconnecting':
    default:
      return 'text-foreground/40'
  }
}
