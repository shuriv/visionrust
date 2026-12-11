// Vision VPN — Zustand store with persistence
// Persists only UI prefs: sector, locale, theme, activeServerId.
// Ephemeral state (connState, live traffic, ping) stays in-memory.

import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { Locale } from './i18n'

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

  // live traffic counters (ephemeral; backend byte counters not yet wired)
  liveUpload: number
  liveDownload: number
  resetLive: () => void

  // selected server for connect screen
  pingMs: Record<string, number> // serverId -> latency
  setPing: (id: string, ms: number) => void
  removePing: (id: string) => void
}

export const useVisionStore = create<VisionState>()(
  persist(
    (set) => ({
      // navigation
      sector: 'connect',
      setSector: (sector) => set({ sector }),

      // locale + theme
      locale: 'en',
      setLocale: (locale) => set({ locale }),
      theme: 'system',
      setTheme: (theme) => set({ theme }),

      // connection
      connState: 'disconnected',
      setConnState: (connState) => set({ connState }),
      activeServerId: null,
      setActiveServerId: (activeServerId) => set({ activeServerId }),

      // session timing
      connectedAt: null,
      setConnectedAt: (connectedAt) => set({ connectedAt }),

      // live traffic counters
      liveUpload: 0,
      liveDownload: 0,
      resetLive: () => set({ liveUpload: 0, liveDownload: 0 }),

      // ping map
      pingMs: {},
      setPing: (id, ms) =>
        set((state) => ({ pingMs: { ...state.pingMs, [id]: ms } })),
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
      // Only persist UI prefs + active server id.
      partialize: (state) => ({
        sector: state.sector,
        locale: state.locale,
        theme: state.theme,
        activeServerId: state.activeServerId,
      }),
    },
  ),
)
