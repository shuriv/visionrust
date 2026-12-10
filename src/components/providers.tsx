'use client'

import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

/**
 * App-wide client providers.
 *
 * Mounts a single `QueryClient` for the lifetime of the app so caches are
 * shared across sectors (Connect / Servers / Statistics all read from
 * `/api/servers` and friends). Wrap the page tree with this once, near the
 * root — the assembling page agent should render `<Providers>{page}</Providers>`
 * inside the body (or in a `layout.tsx`).
 */
export function Providers({ children }: { children: React.ReactNode }) {
  // `useState` initializer guarantees one client per browser tab, created only
  // on mount (not on every render), surviving re-renders.
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // 30s before a list is considered stale — enough to avoid
            // hammering the DB on rapid sector switches, short enough to
            // reflect new servers/sessions quickly.
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  )

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
