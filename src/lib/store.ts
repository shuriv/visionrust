// Vision VPN — Zustand store with persistence.
// Persists UI prefs (sector, locale, theme, activeServerId).
// Ephemeral runtime state (connState, live traffic, speed, ping, ipInfo) stays in-memory.

import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { Locale } from './i18n'
import type { IpInfo } from './tauri-bridge'

export type Sector = 'connect' | 'servers' | 'settings' | 'statistics'
export type ConnState = 'disconnected' | 'connecting' | 'connected' | 'disconnecting'
export type Theme = 'light' | 'dark' | 'system'

interface VisionState {
  // navigation
  sector: Sector
  setSector: (s: Sector) => void

  // locale + theme
  locale: Locale
  setLocale: (l: Locale) => void
  theme: Theme
  setTheme: (t: Theme) => void

  // connection
  connState: ConnState
  setConnState: (s: ConnState) => void
  activeServerId: string | null
  setActiveServerId: (id: string | null) => void

  // session timing (live, not persisted)
  connectedAt: number | null
  setConnectedAt: (t: number | null) => void

  // live traffic counters & speed (populated from sing-box Clash API)
  liveUpload: number
  liveDownload: number
  upBps: number
  downBps: number
  setLiveTraffic: (t: {
    liveUpload: number
    liveDownload: number
    upBps: number
    downBps: number
  }) => void
  resetLive: () => void

  // current exit IP info (on-demand / after connect)
  ipInfo: IpInfo | null
  setIpInfo: (info: IpInfo | null) => void

  // latency cache: serverId -> ms (null = timed out / unreachable)
  pingMs: Record<string, number | null>
  setPing: (id: string, ms: number | null) => void
  setPingsBatch: (map: Record<string, number | null>) => void
  removePing: (id: string) => void
}

export const useVisionStore = create<VisionState>()(
  persist(
    (set) => ({
      sector: 'connect',
      setSector: (sector) => set({ sector }),

      locale: 'en',
      setLocale: (locale) => set({ locale }),
      theme: 'system',
      setTheme: (theme) => set({ theme }),

      connState: 'disconnected',
      setConnState: (connState) => set({ connState }),
      activeServerId: null,
      setActiveServerId: (activeServerId) => set({ activeServerId }),

      connectedAt: null,
      setConnectedAt: (connectedAt) => set({ connectedAt }),

      liveUpload: 0,
      liveDownload: 0,
      upBps: 0,
      downBps: 0,
      setLiveTraffic: ({ liveUpload, liveDownload, upBps, downBps }) =>
        set({ liveUpload, liveDownload, upBps, downBps }),
      resetLive: () => set({ liveUpload: 0, liveDownload: 0, upBps: 0, downBps: 0 }),

      ipInfo: null,
      setIpInfo: (ipInfo) => set({ ipInfo }),

      pingMs: {},
      setPing: (id, ms) =>
        set((state) => ({ pingMs: { ...state.pingMs, [id]: ms } })),
      setPingsBatch: (map) =>
        set((state) => ({ pingMs: { ...state.pingMs, ...map } })),
      removePing: (id) =>
        set((state) => {
          if (!(id in state.pingMs)) return state
          const next = { ...state.pingMs }
          delete next[id]
          return { pingMs: next }
        }),
    }),
    {
      name: 'vision-store',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        sector: state.sector,
        locale: state.locale,
        theme: state.theme,
        activeServerId: state.activeServerId,
      }),
    },
  ),
)
