'use client'

import dynamic from 'next/dynamic'
import { useEffect } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { toast } from 'sonner'
import { useVisionStore } from '@/lib/store'
import { useT } from '@/lib/i18n-react'
import { isTauri, listenVpnStatus, vpnStatus } from '@/lib/tauri-bridge'
import { VisionDock } from '@/components/vision/vision-dock'

// The Connect view hosts a WebGL canvas (PrismaticBurst) — load it client-only
// to avoid SSR/WebGL mismatches and to keep first paint fast.
const ConnectView = dynamic(
  () => import('@/components/vision/connect-view').then((m) => m.ConnectView),
  { ssr: false },
)
const ServersView = dynamic(
  () => import('@/components/vision/servers-view').then((m) => m.ServersView),
  { ssr: false },
)
const SettingsView = dynamic(
  () => import('@/components/vision/settings-view').then((m) => m.SettingsView),
  { ssr: false },
)
const StatisticsView = dynamic(
  () => import('@/components/vision/statistics-view').then((m) => m.StatisticsView),
  { ssr: false },
)

// ---------------------------------------------------------------------------
// Sector shell — the calm background for non-connect sectors.
// Connect owns its own PrismaticBurst background; the other three sit on a
// subtle grid-tinted surface so they stay readable.
// ---------------------------------------------------------------------------

function SectorShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-[calc(100vh-0px)] w-full">
      {/* Subtle ambient background for non-connect sectors */}
      <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className="absolute inset-0 vision-grid-bg opacity-60" />
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 0%, color-mix(in oklch, var(--vision) 10%, transparent) 0%, transparent 60%)',
          }}
        />
      </div>
      <div className="mx-auto w-full max-w-6xl px-4 pb-40 pt-8 md:px-8 md:pt-12">
        {children}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function Home() {
  const { t } = useT()
  const sector = useVisionStore((s) => s.sector)

  // Ensure the document language attribute reflects the chosen locale for a11y.
  const locale = useVisionStore((s) => s.locale)
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  // Reconcile UI connection state with the backend for the app's whole
  // lifetime — registered here (not in ConnectView, which unmounts on
  // sector switch) so an unexpected sing-box exit is always reflected,
  // and auto-connect completed before first paint is picked up.
  useEffect(() => {
    if (!isTauri) return
    let cancelled = false
    let unlisten: (() => void) | undefined

    const applyStatus = (status: {
      connected: boolean
      server_id: string | null
      connected_at: number | null
    }) => {
      const s = useVisionStore.getState()
      if (status.connected) {
        s.setConnState('connected')
        if (status.connected_at) s.setConnectedAt(status.connected_at * 1000)
        if (status.server_id) s.setActiveServerId(status.server_id)
      } else if (s.connState === 'connected' || s.connState === 'connecting') {
        s.setConnState('disconnected')
        s.setConnectedAt(null)
        s.resetLive()
        toast.error(t('connect.connectionLost'))
      }
    }

    listenVpnStatus(applyStatus)
      .then((u) => {
        if (cancelled) u()
        else unlisten = u
      })
      .catch(() => {})

    vpnStatus()
      .then((st) => {
        if (!cancelled) applyStatus(st)
      })
      .catch(() => {})

    return () => {
      cancelled = true
      unlisten?.()
    }
    // Re-register only on locale change (fresh `t` closure); `t` itself is
    // recreated every render by useT(), so depending on it would churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale])

  return (
    <main className="relative min-h-screen w-full overflow-x-hidden">
      <AnimatePresence mode="wait">
        {sector === 'connect' && (
          <motion.div
            key="connect"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="relative min-h-screen w-full"
          >
            <ConnectView />
          </motion.div>
        )}
        {sector === 'servers' && (
          <motion.div
            key="servers"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          >
            <SectorShell>
              <ServersView />
            </SectorShell>
          </motion.div>
        )}
        {sector === 'settings' && (
          <motion.div
            key="settings"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          >
            <SectorShell>
              <SettingsView />
            </SectorShell>
          </motion.div>
        )}
        {sector === 'statistics' && (
          <motion.div
            key="statistics"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          >
            <SectorShell>
              <StatisticsView />
            </SectorShell>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating dock — fixed at bottom center, above all content */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center pb-4 md:pb-6">
        <VisionDock />
      </div>
    </main>
  )
}
