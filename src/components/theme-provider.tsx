'use client'

import { ThemeProvider as NextThemesProvider } from 'next-themes'
import { useVisionStore } from '@/lib/store'

/**
 * Theme provider that bridges next-themes with the Zustand store.
 *
 * - next-themes is the sole owner of the `.dark` class on <html>
 *   (attribute="class", enableSystem follows OS flips live).
 * - The Zustand store keeps the user's *preference* (light/dark/system)
 *   so Settings can render the highlighted option and so it persists
 *   alongside the rest of the UI state. Settings mirrors every change
 *   into next-themes via setTheme().
 *
 * There is intentionally no manual class toggling here — duplicating
 * next-themes' job caused stale themes on OS switches.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useVisionStore((s) => s.theme)

  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme={theme}
      enableSystem
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  )
}
