'use client'

// Vision VPN — Settings sector view.
// Language picker (segmented control), theme picker (segmented control),
// config export/import (through the bridge, so it works on desktop too),
// and an About section featuring the "made by @shur1v" credit.

import { useRef, useState } from 'react'
import Image from 'next/image'
import { useTheme } from 'next-themes'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { motion } from 'motion/react'
import {
  Sun,
  Moon,
  Monitor,
  Languages,
  Palette,
  Trash2,
  Download,
  Upload,
  Info,
  RefreshCw,
} from 'lucide-react'

import { useT } from '@/lib/i18n-react'
import { useVisionStore, type Theme } from '@/lib/store'
import {
  listServers as bridgeListServers,
  createServer as bridgeCreateServer,
  makeServer,
  type VlessServer,
} from '@/lib/tauri-bridge'
import { cn } from '@/lib/utils'
import { Separator } from '@/components/ui/separator'
import { Button } from '@/components/ui/button'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** App version shown in About — keep in sync with package.json/tauri.conf. */
const APP_VERSION = '1.0.0'

/**
 * Loose shape of a server row read from an imported JSON file. All fields
 * are optional + `unknown` because the file is untrusted — every value is
 * narrowed + validated in `buildServer` before creation. Both the current
 * canonical field names and the legacy Prisma ones (`userId`, `isActive`)
 * are accepted so old exports still import.
 */
interface ImportedServer {
  name?: unknown
  address?: unknown
  port?: unknown
  uuid?: unknown
  userId?: unknown
  protocol?: unknown
  encryption?: unknown
  network?: unknown
  flow?: unknown
  sni?: unknown
  security?: unknown
  ws_path?: unknown
  ws_host?: unknown
  grpc_service_name?: unknown
  reality_public_key?: unknown
  reality_short_id?: unknown
  tls_insecure?: unknown
  alpn?: unknown
  utls_fingerprint?: unknown
  routing?: unknown
  dns_servers?: unknown
  mtu?: unknown
}

// ---------------------------------------------------------------------------
// SettingsView
// ---------------------------------------------------------------------------

export function SettingsView() {
  const { t } = useT()
  const { setTheme: setNextTheme } = useTheme()
  const queryClient = useQueryClient()

  // --- store bindings -----------------------------------------------------
  const locale = useVisionStore((s) => s.locale)
  const setLocale = useVisionStore((s) => s.setLocale)
  const theme = useVisionStore((s) => s.theme)
  const setStoreTheme = useVisionStore((s) => s.setTheme)

  // --- local UI state -------------------------------------------------------
  const [checking, setChecking] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // --- handlers -----------------------------------------------------------

  function handleLocaleChange(next: 'en' | 'ru') {
    if (next === locale) return
    setLocale(next)
  }

  function handleThemeChange(next: Theme) {
    if (next === theme) return
    // Mirror the choice into BOTH the Zustand store (drives this view's
    // highlight + is persisted) AND next-themes (applies the actual class
    // to <html>). The store is the source of truth for the active pill.
    setStoreTheme(next)
    setNextTheme(next)
  }

  function handleClearCache() {
    queryClient.clear()
    // Reset in-memory prefs AND persisted copies — removing only the
    // localStorage key would be undone by the next persist write.
    useVisionStore.setState({
      sector: 'connect',
      locale: 'en',
      theme: 'system',
      activeServerId: null,
    })
    setNextTheme('system')
    void useVisionStore.persist.clearStorage()
    try {
      localStorage.removeItem('theme')
    } catch {
      // storage unavailable — the in-memory reset above already applied
    }
    toast.success(t('settings.cacheCleared'))
  }

  async function handleExport() {
    setExporting(true)
    try {
      const servers = await bridgeListServers()
      const blob = new Blob(
        [JSON.stringify({ exportedAt: new Date().toISOString(), servers }, null, 2)],
        { type: 'application/json' },
      )
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'vision-config.json'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast.success(t('settings.exportConfig'))
    } catch (e) {
      console.error('[settings-view] export failed', e)
      toast.error(t('common.error'))
    } finally {
      setExporting(false)
    }
  }

  function handleImportClick() {
    fileInputRef.current?.click()
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    // Reset the input value so re-selecting the same file fires onChange.
    e.target.value = ''
    if (!file) return

    setImporting(true)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as unknown
      const list = extractServerList(parsed)
      if (list.length === 0) {
        toast.error(t('common.error'))
        return
      }

      let ok = 0
      let fail = 0
      // Sequential to keep ordering deterministic.
      for (const srv of list) {
        const server = buildServer(srv)
        if (!server) {
          fail++
          continue
        }
        try {
          await bridgeCreateServer(server)
          ok++
        } catch {
          fail++
        }
      }

      // Refresh the shared servers cache so the Servers view re-renders.
      await queryClient.invalidateQueries({ queryKey: ['servers'] })

      if (fail === 0) {
        toast.success(`${t('settings.importConfig')} — ${ok}`)
      } else {
        toast.message(`${t('settings.importConfig')} — ${ok}/${list.length}`)
      }
    } catch (err) {
      console.error('[settings-view] import failed', err)
      toast.error(t('common.error'))
    } finally {
      setImporting(false)
    }
  }

  async function handleCheckUpdates() {
    setChecking(true)
    try {
      const r = await fetch(
        'https://api.github.com/repos/shuriv/visionrust/releases/latest',
        { headers: { Accept: 'application/vnd.github+json' } },
      )
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const data = (await r.json()) as { tag_name?: string }
      const latest = (data.tag_name ?? '').replace(/^v/, '')
      const isNewer = (a: string, b: string): boolean => {
        const pa = a.split('.').map((n) => parseInt(n, 10) || 0)
        const pb = b.split('.').map((n) => parseInt(n, 10) || 0)
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
          if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0)
        }
        return false
      }
      if (latest && isNewer(latest, APP_VERSION)) {
        toast.success(`${t('settings.updateAvailable')}: ${data.tag_name}`)
      } else {
        toast.success(t('settings.upToDate'))
      }
    } catch (e) {
      console.error('[settings-view] update check failed', e)
      toast.error(t('common.error'))
    } finally {
      setChecking(false)
    }
  }

  // --- render -------------------------------------------------------------

  return (
    <div className="vision-sector-in mx-auto w-full max-w-2xl px-4 pb-32 pt-8 sm:px-6">
      {/* Header */}
      <header className="mb-8">
        <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
          {t('settings.title')}
        </h1>
        <p className="mt-2 text-sm text-foreground/55">{t('settings.subtitle')}</p>
      </header>

      <div className="space-y-6">
        {/* ── General ──────────────────────────────────────────────── */}
        <Section icon={<Languages size={14} />} label={t('settings.general')}>
          <Row label={t('settings.language')}>
            <LanguagePicker locale={locale} onChange={handleLocaleChange} />
          </Row>
          <Separator />
          <Row label={t('settings.theme')}>
            <ThemePicker theme={theme} onChange={handleThemeChange} />
          </Row>
        </Section>

        {/* ── Advanced ─────────────────────────────────────────────── */}
        <Section icon={<Palette size={14} />} label={t('settings.advanced')}>
          <div className="flex flex-wrap gap-2 py-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleClearCache}
            >
              <Trash2 size={14} />
              {t('settings.clearCache')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExport}
              disabled={exporting}
            >
              <Download size={14} className={exporting ? 'animate-pulse' : ''} />
              {t('settings.exportConfig')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleImportClick}
              disabled={importing}
            >
              <Upload size={14} className={importing ? 'animate-pulse' : ''} />
              {t('settings.importConfig')}
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleFileChange}
            />
          </div>
        </Section>

        {/* ── About ────────────────────────────────────────────────── */}
        <Section icon={<Info size={14} />} label={t('settings.about')}>
          <div className="flex flex-col items-center gap-2 py-3 text-center">
            <div className="relative h-12 w-12">
              <Image
                src="/logo/vision-logo-white-transparent-bg.png"
                alt="Vision"
                fill
                sizes="48px"
                className="object-contain"
                priority
              />
            </div>
            <div className="font-display text-2xl tracking-tight">Vision</div>
            <div className="text-xs text-foreground/55">
              {t('settings.version')}{' '}
              <span className="font-mono tabular-nums">{APP_VERSION}</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={handleCheckUpdates}
              disabled={checking}
            >
              <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />
              {t('settings.checkUpdates')}
            </Button>
          </div>
          <Separator />
          {/* The credit — tiny, understated, right-aligned. HARD REQUIREMENT. */}
          <div className="flex justify-end py-2">
            <span className="text-[10px] tracking-wider text-muted-foreground/60">
              {t('settings.madeBy')}
            </span>
          </div>
        </Section>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function Section({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode
  label: string
  children: React.ReactNode
}) {
  return (
    <section className="glass-panel rounded-2xl p-6">
      <div className="mb-4 flex items-center gap-2 text-muted-foreground">
        {icon}
        <span className="font-display text-xs uppercase tracking-widest">
          {label}
        </span>
      </div>
      {children}
    </section>
  )
}

function Row({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <span className="text-sm font-medium">{label}</span>
      {children}
    </div>
  )
}

/**
 * Segmented control for the locale. The active pill is a `motion.span` with
 * `layoutId="lang-active"` so it slides smoothly between EN and RU.
 */
function LanguagePicker({
  locale,
  onChange,
}: {
  locale: 'en' | 'ru'
  onChange: (l: 'en' | 'ru') => void
}) {
  const options: { value: 'en' | 'ru'; label: string }[] = [
    { value: 'en', label: 'EN' },
    { value: 'ru', label: 'RU' },
  ]
  return (
    <div
      role="radiogroup"
      aria-label="language"
      className="relative flex gap-1 rounded-xl bg-foreground/5 p-1"
    >
      {options.map((opt) => {
        const active = locale === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'relative min-w-[60px] rounded-lg px-4 py-1.5 text-sm font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vision/50',
              active ? 'text-vision' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {active && (
              <motion.span
                layoutId="lang-active"
                className="absolute inset-0 rounded-lg border border-vision/40 bg-vision/15"
                transition={{ type: 'spring', stiffness: 400, damping: 32 }}
              />
            )}
            <span className="relative z-10">{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/**
 * Segmented control for the theme. The active pill uses `layoutId="theme-active"`
 * so it slides smoothly between Light / Dark / System. Highlight is driven by
 * the Zustand store's `theme` (the chosen preference), NOT next-themes'
 * `resolvedTheme` (the actual applied theme) — so picking "System" still
 * highlights the System button even though the rendered theme is light/dark.
 */
function ThemePicker({
  theme,
  onChange,
}: {
  theme: Theme
  onChange: (t: Theme) => void
}) {
  const options: { value: Theme; label: string; icon: React.ReactNode }[] = [
    { value: 'light', label: 'Light', icon: <Sun size={14} /> },
    { value: 'dark', label: 'Dark', icon: <Moon size={14} /> },
    { value: 'system', label: 'System', icon: <Monitor size={14} /> },
  ]
  return (
    <div
      role="radiogroup"
      aria-label="theme"
      className="relative flex gap-1 rounded-xl bg-foreground/5 p-1"
    >
      {options.map((opt) => {
        const active = theme === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={opt.label}
            onClick={() => onChange(opt.value)}
            className={cn(
              'relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vision/50',
              active ? 'text-vision' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {active && (
              <motion.span
                layoutId="theme-active"
                className="absolute inset-0 rounded-lg border border-vision/40 bg-vision/15"
                transition={{ type: 'spring', stiffness: 400, damping: 32 }}
              />
            )}
            <span className="relative z-10 flex items-center gap-1.5">
              {opt.icon}
              <span className="hidden sm:inline">{opt.label}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Import helpers
// ---------------------------------------------------------------------------

/** Accepts either a bare `Server[]` or a `{ servers: Server[] }` envelope. */
function extractServerList(parsed: unknown): ImportedServer[] {
  if (Array.isArray(parsed)) return parsed as ImportedServer[]
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    if (Array.isArray(obj.servers)) return obj.servers as ImportedServer[]
    if (Array.isArray(obj.list)) return obj.list as ImportedServer[]
  }
  return []
}

/**
 * Narrows + validates an untrusted imported row into a full canonical
 * server. Returns `null` if required fields are missing or the port is
 * out of range — the caller counts it as a failed import. This preserves
 * every transport/TLS field on export→import round-trips.
 */
function buildServer(srv: ImportedServer): VlessServer | null {
  const S = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
  const name = S(srv.name)
  const address = S(srv.address)
  const uuid = S(srv.uuid) || S(srv.userId)
  const portNum =
    typeof srv.port === 'number'
      ? srv.port
      : typeof srv.port === 'string'
        ? Number(srv.port)
        : NaN
  if (!name || !address || !uuid || !Number.isFinite(portNum) || portNum <= 0 || portNum > 65535) {
    return null
  }
  return makeServer({
    id: crypto.randomUUID(),
    name,
    address,
    port: portNum,
    uuid,
    protocol: S(srv.protocol) || 'vless',
    encryption: S(srv.encryption) || 'none',
    network: S(srv.network) || 'tcp',
    flow: S(srv.flow),
    sni: S(srv.sni),
    security: S(srv.security) || 'none',
    ws_path: S(srv.ws_path),
    ws_host: S(srv.ws_host),
    grpc_service_name: S(srv.grpc_service_name),
    reality_public_key: S(srv.reality_public_key),
    reality_short_id: S(srv.reality_short_id),
    tls_insecure: srv.tls_insecure === true,
    alpn: S(srv.alpn),
    utls_fingerprint: S(srv.utls_fingerprint) || 'chrome',
    routing: S(srv.routing) || 'bypass-lan',
    dns_servers: S(srv.dns_servers) || '1.1.1.1,8.8.8.8',
    mtu: typeof srv.mtu === 'number' && srv.mtu >= 576 && srv.mtu <= 9000 ? srv.mtu : 1420,
  })
}
