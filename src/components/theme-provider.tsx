'use client'

import { ThemeProvider as NextThemesProvider } from 'next-themes'
import { useEffect } from 'react'
import { useVisionStore } from '@/lib/store'

/**
 * Theme provider that bridges next-themes with the Zustand store.
 *
 * - next-themes owns the actual `.dark` class on <html>.
 * - The Zustand store owns the user's *preference* (light/dark/system) so the
 *   Settings view can render the correct highlighted option and so the
 *   preference persists across reloads alongside the rest of the UI state.
 *
 * On mount we sync next-themes to the persisted preference once.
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
      <ThemeSync>{children}</ThemeSync>
    </NextThemesProvider>
  )
}

/** Applies the persisted theme preference to next-themes on first mount. */
function ThemeSync({ children }: { children: React.ReactNode }) {
  const theme = useVisionStore((s) => s.theme)

  useEffect(() => {
    // Apply on mount + whenever the user changes the preference via Settings.
    const root = document.documentElement
    const apply = () => {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      const isDark = theme === 'dark' || (theme === 'system' && mq.matches)
      root.classList.toggle('dark', isDark)
    }
    apply()
  }, [theme])

  return <>{children}</>
}
