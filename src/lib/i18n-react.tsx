'use client'

// Vision VPN — React i18n helper.
// Exposes a `useT()` hook bound to the current locale in the Zustand store.
// `t('nav.connect')` returns the nested string from the dictionary, or the
// path itself as a fallback if the key is missing.

import { useVisionStore } from './store'
import { getDict, type Dict, type Locale } from './i18n'

export function useT() {
  const locale = useVisionStore((s) => s.locale)
  const dict = getDict(locale)

  const t = (path: string): string => {
    const value = path
      .split('.')
      .reduce<unknown>((acc, key) => {
        if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
          return (acc as Record<string, unknown>)[key]
        }
        return undefined
      }, dict as unknown)
    return typeof value === 'string' ? value : path
  }

  return { t, dict, locale }
}

export type { Dict, Locale }
