'use client'

import dynamic from 'next/dynamic'
import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { toast } from 'sonner'
import { useVisionStore, type Sector } from '@/lib/store'
import { useT } from '@/lib/i18n-react'
import {
  isTauri,
  getAppSettings,
  DEFAULT_APP_SETTINGS,
  listenVpnStatus,
  listenTraffic,
  listenAutoSwitch,
  listenSettingsChanged,
  listenActiveServerChanged,
  listenImportUriRequested,
  listenSubscriptionsUpdated,
  listenSleepDisconnected,
  listenWifiEvent,
  importDeepLink,
  takePendingDeepLink,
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
    <div className="relative min-h-dvh w-full bg-background">
      <div className="mx-auto w-full max-w-4xl px-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] sm:px-6 sm:pt-8">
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

  const { data: appSettings = DEFAULT_APP_SETTINGS } = useQuery({
    queryKey: ['app-settings'],
    queryFn: getAppSettings,
    staleTime: 60_000,
  })

  // Apply Appearance & Privacy preferences live to <html>
  useEffect(() => {
    const root = document.documentElement
    root.dataset.font = appSettings.ui_font || 'unbounded'
    root.dataset.fontSmoothing = String(appSettings.font_smoothing ?? true)
    root.dataset.reduceMotion = String(appSettings.reduce_motion ?? false)
    root.dataset.compact = String(appSettings.compact_mode ?? false)
    root.dataset.privacy = String(appSettings.privacy_mode ?? false)
    const scale = Math.min(125, Math.max(80, Number(appSettings.ui_scale) || 100))
    root.style.fontSize = `${scale}%`
  }, [
    appSettings.ui_font,
    appSettings.font_smoothing,
    appSettings.reduce_motion,
    appSettings.compact_mode,
    appSettings.privacy_mode,
    appSettings.ui_scale,
  ])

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
            const res = await importDeepLink(uri)
            if (res.imported > 0) {
              qc.invalidateQueries({ queryKey: ['servers'] })
              qc.invalidateQueries({ queryKey: ['subscriptions'] })
              toast.success(`${t('servers.imported')} (${res.imported})`)
              useVisionStore.getState().setSector('servers')
            }
          } catch (e) {
            toast.error(e instanceof Error ? e.message : t('servers.parseError'))
          }
        }),
        listenSubscriptionsUpdated((ev) => {
          qc.invalidateQueries({ queryKey: ['servers'] })
          qc.invalidateQueries({ queryKey: ['subscriptions'] })
          toast.info(
            `${t('servers.subscriptionImported')} (${ev.imported})`,
          )
        }),
        listenSleepDisconnected(() => {
          toast.info(t('settings.sleepDisconnectedToast'))
        }),
        listenWifiEvent((ev) => {
          toast.info(
            ev.action === 'disconnected'
              ? `${t('settings.wifiTrustedToast')}: ${ev.ssid}`
              : `${t('settings.wifiUntrustedToast')}: ${ev.ssid}`,
          )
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

    // Check cold-start Android deep link (vision://, happ://, vless://...)
    takePendingDeepLink()
      .then(async (uri) => {
        if (cancelled || !uri) return
        const res = await importDeepLink(uri)
        if (res.imported > 0) {
          qc.invalidateQueries({ queryKey: ['servers'] })
          qc.invalidateQueries({ queryKey: ['subscriptions'] })
          toast.success(`${t('servers.imported')} (${res.imported})`)
          useVisionStore.getState().setSector('servers')
        }
      })
      .catch(() => {})

    return () => {
      cancelled = true
      unlisteners.forEach((u) => u())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale, qc])

  return (
    <main className="relative min-h-dvh w-full overflow-x-clip bg-background">
      <AnimatePresence mode="wait" initial={false}>
        {sector === 'connect' && (
          <motion.div
            key="connect"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="relative min-h-dvh w-full"
          >
            <ConnectView />
          </motion.div>
        )}
        {sector === 'servers' && (
          <motion.div
            key="servers"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <SectorShell>
              <ServersView />
            </SectorShell>
          </motion.div>
        )}
        {sector === 'settings' && (
          <motion.div
            key="settings"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <SectorShell>
              <SettingsView />
            </SectorShell>
          </motion.div>
        )}
        {sector === 'statistics' && (
          <motion.div
            key="statistics"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <SectorShell>
              <StatisticsView />
            </SectorShell>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Soft bottom fade behind the dock on scrolling views */}
      {sector !== 'connect' && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 bottom-0 z-40 h-24 bg-gradient-to-t from-background via-background/80 to-transparent"
        />
      )}

      <nav
        aria-label="Primary"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center pb-[max(0.875rem,env(safe-area-inset-bottom))] md:pb-5"
      >
        <VisionDock />
      </nav>
    </main>
  )
}
