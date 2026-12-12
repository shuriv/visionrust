'use client'

// Vision VPN — Settings view organized into 4 focused sub-tabs:
// General · Network · Rules & Auto · System

import { useEffect, useId, useRef, useState } from 'react'
import { useTheme } from 'next-themes'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { motion } from 'motion/react'
import {
  Sun,
  Moon,
  Monitor,
  SlidersHorizontal,
  Shield,
  Route,
  Wrench,
  Trash2,
  Download,
  Upload,
  RefreshCw,
  Save,
} from 'lucide-react'

import { useT } from '@/lib/i18n-react'
import { useVisionStore, type Theme } from '@/lib/store'
import {
  listServers as bridgeListServers,
  createServer as bridgeCreateServer,
  getAppSettings,
  saveAppSettings,
  getAutostartEnabled,
  setAutostartEnabled,
  getSystemInfo,
  isTauri,
  makeServer,
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type VlessServer,
} from '@/lib/tauri-bridge'
import { cn } from '@/lib/utils'
import { Separator } from '@/components/ui/separator'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

const APP_VERSION = '2.0.1'

type SettingsTab = 'general' | 'network' | 'rules' | 'system'

const DNS_PRESETS = [
  { key: 'settings.dnsPresetCloudflare', value: 'https://1.1.1.1/dns-query,1.1.1.1' },
  { key: 'settings.dnsPresetGoogle', value: 'https://8.8.8.8/dns-query,8.8.8.8' },
  { key: 'settings.dnsPresetAdguard', value: 'https://dns.adguard-dns.com/dns-query,94.140.14.14' },
  { key: 'settings.dnsPresetQuad9', value: 'https://9.9.9.9/dns-query,9.9.9.9' },
] as const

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
  tuic_congestion_control?: unknown
  tuic_udp_relay_mode?: unknown
  wg_private_key?: unknown
  wg_public_key?: unknown
  wg_preshared_key?: unknown
  wg_local_address?: unknown
  wg_reserved?: unknown
}

export function SettingsView() {
  const { t } = useT()
  const { setTheme: setNextTheme } = useTheme()
  const queryClient = useQueryClient()

  const locale = useVisionStore((s) => s.locale)
  const setLocale = useVisionStore((s) => s.setLocale)
  const theme = useVisionStore((s) => s.theme)
  const setStoreTheme = useVisionStore((s) => s.setTheme)
  const connState = useVisionStore((s) => s.connState)

  const { data: savedSettings = DEFAULT_APP_SETTINGS } = useQuery({
    queryKey: ['app-settings'],
    queryFn: getAppSettings,
  })

  const { data: sysInfo } = useQuery({
    queryKey: ['system-info'],
    queryFn: getSystemInfo,
    staleTime: Infinity,
  })

  const { data: autostart = false } = useQuery({
    queryKey: ['autostart'],
    queryFn: getAutostartEnabled,
    enabled: isTauri,
  })

  const [tab, setTab] = useState<SettingsTab>('general')
  const [draft, setDraft] = useState<AppSettings>(savedSettings)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [checking, setChecking] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const dnsId = useId()
  const portId = useId()
  const mtuId = useId()
  const bypassId = useId()
  const proxyId = useId()
  const intervalId = useId()
  const thresholdId = useId()

  useEffect(() => {
    setDraft(savedSettings)
    setDirty(false)
  }, [savedSettings])

  async function persistSettings(next: AppSettings, notifyReconnect = false) {
    setSaving(true)
    try {
      const result = await saveAppSettings(next)
      setDraft(result)
      setDirty(false)
      queryClient.setQueryData(['app-settings'], result)
      toast.success(
        notifyReconnect && connState === 'connected'
          ? `${t('settings.saved')} · ${t('settings.reconnectHint')}`
          : t('settings.saved'),
      )
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setSaving(false)
    }
  }

  function toggleInstant<K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
    notifyReconnect = false,
  ) {
    const next = { ...draft, [key]: value }
    setDraft(next)
    void persistSettings(next, notifyReconnect)
  }

  async function handleAutostartChange(enabled: boolean) {
    try {
      const actual = await setAutostartEnabled(enabled)
      queryClient.setQueryData(['autostart'], actual)
      toast.success(t('settings.saved'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    }
  }

  function handleClearCache() {
    queryClient.clear()
    useVisionStore.setState({
      theme: 'system',
      pingMs: {},
      ipInfo: null,
    })
    setNextTheme('system')
    try {
      localStorage.removeItem('theme')
    } catch {}
    toast.success(t('settings.cacheCleared'))
  }

  async function handleExport() {
    setExporting(true)
    try {
      const servers = await bridgeListServers()
      const blob = new Blob(
        [
          JSON.stringify(
            {
              version: APP_VERSION,
              exportedAt: new Date().toISOString(),
              settings: draft,
              servers,
            },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      )
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `vision-backup-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast.success(t('settings.exportConfig'))
    } catch {
      toast.error(t('common.error'))
    } finally {
      setExporting(false)
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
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
      await queryClient.invalidateQueries({ queryKey: ['servers'] })
      if (fail === 0) {
        toast.success(`${t('settings.importConfig')} — ${ok}`)
      } else {
        toast.message(`${t('settings.importConfig')} — ${ok}/${list.length}`)
      }
    } catch {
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
    } catch {
      toast.error(t('common.error'))
    } finally {
      setChecking(false)
    }
  }

  const isDesktop =
    !sysInfo || (sysInfo.platform !== 'android' && sysInfo.platform !== 'ios')

  const tabs: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'general', label: t('settings.tabGeneral'), icon: <SlidersHorizontal size={14} /> },
    { id: 'network', label: t('settings.tabNetwork'), icon: <Shield size={14} /> },
    { id: 'rules', label: t('settings.tabRules'), icon: <Route size={14} /> },
    { id: 'system', label: t('settings.tabSystem'), icon: <Wrench size={14} /> },
  ]

  return (
    <div className="vision-sector-in mx-auto w-full max-w-2xl">
      <header className="mb-4">
        <h1 className="text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">
          {t('settings.title')}
        </h1>
      </header>

      {/* Sub-tabs navigation */}
      <div
        role="tablist"
        aria-label={t('settings.title')}
        className="vision-hide-scroll mb-5 flex gap-1 overflow-x-auto rounded-2xl border border-border bg-card p-1"
      >
        {tabs.map((item) => {
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={cn(
                'relative flex shrink-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-2 text-xs font-medium transition-colors sm:px-3',
                active ? 'text-vision' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {active && (
                <motion.span
                  layoutId="settings-subtab-active"
                  className="absolute inset-0 rounded-xl border border-vision/35 bg-vision/10"
                  transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                />
              )}
              <span className="relative z-10 hidden shrink-0 sm:inline-flex">{item.icon}</span>
              <span className="relative z-10">{item.label}</span>
            </button>
          )
        })}
      </div>

      {/* Tab 1: General & Startup */}
      {tab === 'general' && (
        <div className="space-y-4">
          <Section>
            <Row label={t('settings.language')}>
              <LanguagePicker locale={locale} onChange={(l) => setLocale(l)} />
            </Row>
            <Separator />
            <Row label={t('settings.theme')}>
              <ThemePicker
                theme={theme}
                onChange={(next) => {
                  setStoreTheme(next)
                  setNextTheme(next)
                }}
              />
            </Row>
          </Section>

          <Section>
            {isDesktop && (
              <>
                <ToggleRow
                  label={t('settings.minimizeToTray')}
                  description={t('settings.minimizeToTrayDesc')}
                  checked={draft.minimize_to_tray}
                  onCheckedChange={(v) => toggleInstant('minimize_to_tray', v)}
                />
                <Separator />
                <ToggleRow
                  label={t('settings.startMinimized')}
                  checked={draft.start_minimized}
                  onCheckedChange={(v) => toggleInstant('start_minimized', v)}
                />
                <Separator />
                {isTauri && (
                  <>
                    <ToggleRow
                      label={t('settings.launchAtStartup')}
                      checked={autostart}
                      onCheckedChange={(v) => void handleAutostartChange(v)}
                    />
                    <Separator />
                  </>
                )}
              </>
            )}
            <ToggleRow
              label={t('settings.autoConnect')}
              checked={draft.auto_connect}
              onCheckedChange={(v) => toggleInstant('auto_connect', v)}
            />
            <Separator />
            <ToggleRow
              label={t('settings.autoUpdateSubs')}
              checked={draft.auto_update_subs}
              onCheckedChange={(v) => toggleInstant('auto_update_subs', v)}
            />
          </Section>
        </div>
      )}

      {/* Tab 2: Network & Core */}
      {tab === 'network' && (
        <div className="space-y-4">
          <Section>
            {isDesktop && (
              <>
                <div className="py-3">
                  <div className="mb-2.5 text-sm font-medium">
                    {t('settings.connectionMode')}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {(
                      [
                        {
                          value: 'proxy',
                          title: t('settings.modeProxy'),
                          desc: t('settings.modeProxyDesc'),
                        },
                        {
                          value: 'tun',
                          title: t('settings.modeTun'),
                          desc: t('settings.modeTunDesc'),
                        },
                      ] as const
                    ).map((opt) => {
                      const active = draft.connection_mode === opt.value
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            toggleInstant('connection_mode', opt.value, true)
                          }
                          className={cn(
                            'rounded-xl border p-3 text-left transition-[border-color,background-color,transform] active:scale-[0.98]',
                            active
                              ? 'border-vision/45 bg-vision/10'
                              : 'border-border bg-secondary/40 hover:border-foreground/20',
                          )}
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold">{opt.title}</span>
                            <span
                              className={cn(
                                'h-2 w-2 rounded-full',
                                active ? 'bg-vision' : 'bg-foreground/20',
                              )}
                            />
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                            {opt.desc}
                          </p>
                        </button>
                      )
                    })}
                  </div>
                </div>
                <Separator />
              </>
            )}

            <Row label={t('settings.routingMode')}>
              <Select
                value={draft.routing_mode}
                onValueChange={(v) =>
                  toggleInstant(
                    'routing_mode',
                    v as AppSettings['routing_mode'],
                    true,
                  )
                }
              >
                <SelectTrigger className="w-full text-xs sm:w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="bypass-lan">{t('servers.routingBypassLan')}</SelectItem>
                  <SelectItem value="bypass-ru">{t('servers.routingBypassRu')}</SelectItem>
                  <SelectItem value="bypass-cn">{t('servers.routingBypassCn')}</SelectItem>
                  <SelectItem value="global">{t('servers.routingGlobal')}</SelectItem>
                </SelectContent>
              </Select>
            </Row>
            <Separator />
            <ToggleRow
              label={t('settings.adBlock')}
              description={t('settings.adBlockDesc')}
              checked={draft.ad_block}
              onCheckedChange={(v) => toggleInstant('ad_block', v, true)}
            />
            <Separator />
            <ToggleRow
              label={t('settings.killSwitch')}
              description={t('settings.killSwitchDesc')}
              checked={draft.kill_switch}
              onCheckedChange={(v) => toggleInstant('kill_switch', v, true)}
            />
            <Separator />
            <ToggleRow
              label={t('settings.ipv6')}
              description={t('settings.ipv6Desc')}
              checked={draft.ipv6_enabled}
              onCheckedChange={(v) => toggleInstant('ipv6_enabled', v, true)}
            />
          </Section>

          <Section>
            <div className="space-y-3 py-3">
              <div className="space-y-1.5">
                <Label htmlFor={dnsId} className="text-xs text-muted-foreground">
                  {t('settings.dnsServers')}
                </Label>
                <Input
                  id={dnsId}
                  value={draft.dns_servers}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, dns_servers: e.target.value }))
                    setDirty(true)
                  }}
                  className="font-mono text-xs"
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {DNS_PRESETS.map((p) => (
                    <button
                      key={p.key}
                      type="button"
                      onClick={() => {
                        const next = { ...draft, dns_servers: p.value }
                        setDraft(next)
                        void persistSettings(next, true)
                      }}
                      className={cn(
                        'rounded-lg border px-2 py-1 text-[11px] transition-colors',
                        draft.dns_servers === p.value
                          ? 'border-vision/45 bg-vision/12 text-vision'
                          : 'border-border text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t(p.key)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor={portId} className="text-xs text-muted-foreground">
                    {t('settings.mixedPort')}
                  </Label>
                  <Input
                    id={portId}
                    type="number"
                    value={draft.mixed_port}
                    onChange={(e) => {
                      setDraft((d) => ({
                        ...d,
                        mixed_port: Number(e.target.value) || 2080,
                      }))
                      setDirty(true)
                    }}
                    className="font-mono text-xs tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={mtuId} className="text-xs text-muted-foreground">
                    {t('settings.mtu')}
                  </Label>
                  <Input
                    id={mtuId}
                    type="number"
                    value={draft.mtu}
                    onChange={(e) => {
                      setDraft((d) => ({
                        ...d,
                        mtu: Number(e.target.value) || 1420,
                      }))
                      setDirty(true)
                    }}
                    className="font-mono text-xs tabular-nums"
                  />
                </div>
              </div>
            </div>
          </Section>
        </div>
      )}

      {/* Tab 3: Rules & Auto-Switch */}
      {tab === 'rules' && (
        <div className="space-y-4">
          <Section>
            <ToggleRow
              label={t('settings.autoSwitch')}
              description={t('settings.autoSwitchDesc')}
              checked={draft.auto_switch}
              onCheckedChange={(v) => toggleInstant('auto_switch', v, true)}
            />
            {draft.auto_switch && (
              <div className="grid grid-cols-1 gap-3 pb-3 pt-1 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={intervalId} className="text-xs text-muted-foreground">
                    {t('settings.autoSwitchInterval')}
                  </Label>
                  <Input
                    id={intervalId}
                    type="number"
                    min={15}
                    value={draft.auto_switch_interval_sec}
                    onChange={(e) => {
                      setDraft((d) => ({
                        ...d,
                        auto_switch_interval_sec: Number(e.target.value) || 60,
                      }))
                      setDirty(true)
                    }}
                    className="font-mono text-xs tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={thresholdId} className="text-xs text-muted-foreground">
                    {t('settings.autoSwitchThreshold')}
                  </Label>
                  <Input
                    id={thresholdId}
                    type="number"
                    min={50}
                    value={draft.auto_switch_threshold_ms}
                    onChange={(e) => {
                      setDraft((d) => ({
                        ...d,
                        auto_switch_threshold_ms: Number(e.target.value) || 450,
                      }))
                      setDirty(true)
                    }}
                    className="font-mono text-xs tabular-nums"
                  />
                </div>
              </div>
            )}
          </Section>

          <Section title={t('settings.splitRules')}>
            <div className="space-y-3 py-2">
              <div className="space-y-1.5">
                <Label htmlFor={bypassId} className="text-xs text-muted-foreground">
                  {t('settings.customBypass')}
                </Label>
                <Textarea
                  id={bypassId}
                  rows={3}
                  value={draft.custom_bypass_rules}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, custom_bypass_rules: e.target.value }))
                    setDirty(true)
                  }}
                  placeholder={t('settings.customBypassPlaceholder')}
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={proxyId} className="text-xs text-muted-foreground">
                  {t('settings.customProxy')}
                </Label>
                <Textarea
                  id={proxyId}
                  rows={3}
                  value={draft.custom_proxy_rules}
                  onChange={(e) => {
                    setDraft((d) => ({ ...d, custom_proxy_rules: e.target.value }))
                    setDirty(true)
                  }}
                  placeholder={t('settings.customProxyPlaceholder')}
                  className="font-mono text-xs"
                />
              </div>
            </div>
          </Section>
        </div>
      )}

      {/* Tab 4: System, Backup & About */}
      {tab === 'system' && (
        <div className="space-y-4">
          <Section>
            <Row label={t('settings.logLevel')}>
              <Select
                value={draft.log_level}
                onValueChange={(v) =>
                  toggleInstant('log_level', v as AppSettings['log_level'], true)
                }
              >
                <SelectTrigger className="w-full text-xs sm:w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="debug">{t('settings.logLevelDebug')}</SelectItem>
                  <SelectItem value="info">{t('settings.logLevelInfo')}</SelectItem>
                  <SelectItem value="warn">{t('settings.logLevelWarn')}</SelectItem>
                  <SelectItem value="error">{t('settings.logLevelError')}</SelectItem>
                </SelectContent>
              </Select>
            </Row>
            <Separator />
            <div className="flex flex-wrap gap-2 py-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExport}
                disabled={exporting}
                className="active:scale-[0.96]"
              >
                <Download size={14} />
                {t('settings.exportConfig')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="active:scale-[0.96]"
              >
                <Upload size={14} />
                {t('settings.importConfig')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClearCache}
                className="active:scale-[0.96]"
              >
                <Trash2 size={14} />
                {t('settings.clearCache')}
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

          <Section>
            <div className="flex flex-col items-center gap-2 py-4 text-center">
              <img
                src="/logo/vision_logo.svg"
                alt="Vision"
                width={50}
                height={30}
                className="h-8 w-auto"
              />
              <div className="font-display text-2xl tracking-tight">VISION</div>
              <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                <span>
                  {t('settings.version')}{' '}
                  <span className="font-mono tabular-nums text-foreground">
                    {APP_VERSION}
                  </span>
                </span>
                {sysInfo?.singbox_version && (
                  <>
                    <span>·</span>
                    <span>
                      sing-box{' '}
                      <span className="font-mono tabular-nums text-foreground">
                        {sysInfo.singbox_version}
                      </span>
                    </span>
                  </>
                )}
                {sysInfo && isDesktop && sysInfo.platform !== 'browser' && (
                  <>
                    <span>·</span>
                    <span
                      className={cn(
                        'font-mono',
                        sysInfo.is_elevated
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400',
                      )}
                    >
                      {sysInfo.is_elevated
                        ? t('settings.elevated')
                        : t('settings.standardUser')}
                    </span>
                  </>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2 active:scale-[0.96]"
                onClick={handleCheckUpdates}
                disabled={checking}
              >
                <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />
                {t('settings.checkUpdates')}
              </Button>
            </div>
            <Separator />
            <div className="flex justify-end py-2">
              <span className="text-[11px] text-muted-foreground/70">
                {t('settings.madeBy')}
              </span>
            </div>
          </Section>
        </div>
      )}

      {/* Floating Save bar when text/number inputs were modified */}
      {dirty && (
        <div className="sticky bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 mt-4 flex items-center justify-between gap-3 rounded-2xl border border-vision/40 bg-card px-4 py-3 shadow-lg">
          <span className="text-xs text-muted-foreground">
            {t('settings.reconnectHint')}
          </span>
          <Button
            size="sm"
            disabled={saving}
            onClick={() => void persistSettings(draft, true)}
            className="shrink-0 gap-1.5 bg-vision text-vision-foreground hover:bg-vision/90"
          >
            <Save size={14} />
            {t('common.save')}
          </Button>
        </div>
      )}
    </div>
  )
}

function Section({
  title,
  children,
}: {
  title?: string
  children: React.ReactNode
}) {
  return (
    <section className="glass-panel rounded-2xl px-4 py-2 sm:px-5 sm:py-2.5">
      {title && (
        <h2 className="pb-1 pt-2 text-xs font-medium text-muted-foreground">
          {title}
        </h2>
      )}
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
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <span className="text-sm font-medium">{label}</span>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  )
}

function ToggleRow({
  label,
  description,
  checked,
  onCheckedChange,
}: {
  label: string
  description?: string
  checked: boolean
  onCheckedChange: (v: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <Label htmlFor={id} className="cursor-pointer text-sm font-medium">
          {label}
        </Label>
        {description && (
          <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}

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
      aria-label="Language"
      className="relative flex gap-1 rounded-xl bg-secondary p-1"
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
              'relative min-w-[52px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vision/50',
              active ? 'text-vision' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {active && (
              <motion.span
                layoutId="lang-active"
                className="absolute inset-0 rounded-lg border border-vision/35 bg-card"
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

function ThemePicker({
  theme,
  onChange,
}: {
  theme: Theme
  onChange: (t: Theme) => void
}) {
  const { t } = useT()
  const options: { value: Theme; label: string; icon: React.ReactNode }[] = [
    { value: 'light', label: t('settings.themeLight'), icon: <Sun size={14} /> },
    { value: 'dark', label: t('settings.themeDark'), icon: <Moon size={14} /> },
    { value: 'system', label: t('settings.themeSystem'), icon: <Monitor size={14} /> },
  ]
  return (
    <div
      role="radiogroup"
      aria-label={t('settings.theme')}
      className="relative flex w-full gap-1 rounded-xl bg-secondary p-1 sm:w-auto"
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
              'relative flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors sm:flex-initial',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vision/50',
              active ? 'text-vision' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {active && (
              <motion.span
                layoutId="theme-active"
                className="absolute inset-0 rounded-lg border border-vision/35 bg-card"
                transition={{ type: 'spring', stiffness: 400, damping: 32 }}
              />
            )}
            <span className="relative z-10 flex items-center gap-1.5">
              {opt.icon}
              <span>{opt.label}</span>
            </span>
          </button>
        )
      })}
    </div>
  )
}

function extractServerList(parsed: unknown): ImportedServer[] {
  if (Array.isArray(parsed)) return parsed as ImportedServer[]
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    if (Array.isArray(obj.servers)) return obj.servers as ImportedServer[]
    if (Array.isArray(obj.list)) return obj.list as ImportedServer[]
  }
  return []
}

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
    tuic_congestion_control: S(srv.tuic_congestion_control) || 'bbr',
    tuic_udp_relay_mode: S(srv.tuic_udp_relay_mode) || 'native',
    wg_private_key: S(srv.wg_private_key),
    wg_public_key: S(srv.wg_public_key),
    wg_preshared_key: S(srv.wg_preshared_key),
    wg_local_address: S(srv.wg_local_address),
    wg_reserved: S(srv.wg_reserved),
    routing: S(srv.routing) || 'bypass-lan',
    dns_servers: S(srv.dns_servers) || 'https://1.1.1.1/dns-query,1.1.1.1',
    mtu: typeof srv.mtu === 'number' && srv.mtu >= 576 && srv.mtu <= 9000 ? srv.mtu : 1420,
  })
}
