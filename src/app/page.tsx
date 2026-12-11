'use client'

import dynamic from 'next/dynamic'
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { toast } from 'sonner'
import { useVisionStore, type Sector } from '@/lib/store'
import { useT } from '@/lib/i18n-react'
import {
  isTauri,
  listenVpnStatus,
  listenTraffic,
  listenAutoSwitch,
  listenSettingsChanged,
  listenActiveServerChanged,
  listenImportUriRequested,
  importBulkUris,
  vpnStatus,
} from '@/lib/tauri-bridge'
import { VisionDock } from '@/components/vision/vision-dock'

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

function SectorShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen w-full">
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
      <div className="mx-auto w-full max-w-6xl px-4 pb-36 pt-6 md:px-8 md:pt-10">
        {children}
      </div>
    </div>
  )
}

export default function Home() {
  const { t } = useT()
  const qc = useQueryClient()
  const sector = useVisionStore((s) => s.sector)
  const setSector = useVisionStore((s) => s.setSector)
  const locale = useVisionStore((s) => s.locale)

  // Keep <html lang> and SPA document.title synced with current locale & sector.
  useEffect(() => {
    document.documentElement.lang = locale
    const titles: Record<Sector, string> = {
      connect: t('nav.connect'),
      servers: t('nav.servers'),
      settings: t('nav.settings'),
      statistics: t('nav.statistics'),
    }
    document.title = `${titles[sector]} | Vision`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale, sector])

  // Keyboard shortcuts: 1-4 switch sectors when not typing inside an input/textarea.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if ((e.target as HTMLElement | null)?.isContentEditable) return
      const map: Record<string, Sector> = {
        '1': 'connect',
        '2': 'servers',
        '3': 'settings',
        '4': 'statistics',
      }
      if (map[e.key]) {
        setSector(map[e.key])
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setSector])

  // App-wide Tauri backend event subscriptions (status, live traffic, auto-switch, tray changes).
  useEffect(() => {
    if (!isTauri) return
    let cancelled = false
    const unlisteners: (() => void)[] = []

    const applyStatus = (status: {
      connected: boolean
      server_id: string | null
      connected_at: number | null
      upload_bytes?: number
      download_bytes?: number
      up_bps?: number
      down_bps?: number
    }) => {
      const s = useVisionStore.getState()
      if (status.connected) {
        s.setConnState('connected')
        if (status.connected_at) s.setConnectedAt(status.connected_at * 1000)
        if (status.server_id) s.setActiveServerId(status.server_id)
        if (
          typeof status.upload_bytes === 'number' &&
          typeof status.download_bytes === 'number'
        ) {
          s.setLiveTraffic({
            liveUpload: status.upload_bytes,
            liveDownload: status.download_bytes,
            upBps: status.up_bps ?? 0,
            downBps: status.down_bps ?? 0,
          })
        }
      } else {
        const wasActive = s.connState === 'connected' || s.connState === 'connecting'
        const wasIntentional = s.connState === 'disconnecting'
        s.setConnState('disconnected')
        s.setConnectedAt(null)
        s.resetLive()
        qc.invalidateQueries({ queryKey: ['sessions'] })
        if (wasActive && !wasIntentional) {
          toast.error(t('connect.connectionLost'))
        }
      }
    }

    const reg = async () => {
      const fns = await Promise.all([
        listenVpnStatus(applyStatus),
        listenTraffic((tr) => {
          useVisionStore.getState().setLiveTraffic({
            liveUpload: tr.total_upload,
            liveDownload: tr.total_download,
            upBps: tr.up_bps,
            downBps: tr.down_bps,
          })
        }),
        listenAutoSwitch((ev) => {
          useVisionStore.getState().setActiveServerId(ev.to_id)
          qc.invalidateQueries({ queryKey: ['servers'] })
          toast.info(
            `${t('connect.autoSwitched')}: ${ev.to_name} (${ev.to_ms}${t('servers.ms')})`,
          )
        }),
        listenSettingsChanged(() => {
          qc.invalidateQueries({ queryKey: ['app-settings'] })
        }),
        listenActiveServerChanged((srvId) => {
          useVisionStore.getState().setActiveServerId(srvId)
          qc.invalidateQueries({ queryKey: ['servers'] })
        }),
        listenImportUriRequested(async (uri) => {
          try {
            const res = await importBulkUris(uri)
            if (res.imported > 0) {
              qc.invalidateQueries({ queryKey: ['servers'] })
              toast.success(`${t('servers.imported')} (${res.imported})`)
              useVisionStore.getState().setSector('servers')
            }
          } catch {}
        }),
      ])
      if (cancelled) {
        fns.forEach((fn) => fn())
      } else {
        unlisteners.push(...fns)
      }
    }

    void reg()
    vpnStatus()
      .then((st) => {
        if (!cancelled) applyStatus(st)
      })
      .catch(() => {})

    return () => {
      cancelled = true
      unlisteners.forEach((u) => u())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale, qc])

  return (
    <main className="relative min-h-screen w-full overflow-x-hidden">
      <AnimatePresence mode="wait" initial={false}>
        {sector === 'connect' && (
          <motion.div
            key="connect"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="relative min-h-screen w-full"
          >
            <ConnectView />
          </motion.div>
        )}
        {sector === 'servers' && (
          <motion.div
            key="servers"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <SectorShell>
              <ServersView />
            </SectorShell>
          </motion.div>
        )}
        {sector === 'settings' && (
          <motion.div
            key="settings"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <SectorShell>
              <SettingsView />
            </SectorShell>
          </motion.div>
        )}
        {sector === 'statistics' && (
          <motion.div
            key="statistics"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <SectorShell>
              <StatisticsView />
            </SectorShell>
          </motion.div>
        )}
      </AnimatePresence>

      <nav
        aria-label="Primary"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center pb-4 md:pb-6"
      >
        <VisionDock />
      </nav>
    </main>
  )
}
