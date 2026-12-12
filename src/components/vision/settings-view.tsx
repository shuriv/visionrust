'use client'

// Vision VPN — Settings view (v3.0.0)
// Organized into 7 clean, mobile-friendly tabs:
// General · Appearance · Tunnel · DNS & Rules · Subscriptions · Automation · System

import { useEffect, useRef, useState } from 'react'
import { useTheme } from 'next-themes'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  Sliders,
  Palette,
  Network,
  Route,
  Rss,
  Wifi,
  Wrench,
  Sun,
  Moon,
  Monitor,
  Download,
  Upload,
  RefreshCw,
  Trash2,
  Loader2,
  Shield,
  ShieldAlert,
  Cpu,
  CloudUpload,
  CloudDownload,
  Link2,
  Plus,
  Check,
  EyeOff,
  Keyboard,
} from 'lucide-react'

import { useT } from '@/lib/i18n-react'
import { useVisionStore } from '@/lib/store'
import { formatBytes } from '@/lib/format'
import {
  DEFAULT_APP_SETTINGS,
  getAppSettings,
  saveAppSettings,
  getAutostartEnabled,
  setAutostartEnabled,
  getSystemInfo,
  getInstalledCores,
  checkCoreUpdates,
  downloadCoreBinary,
  getRuntimeMetrics,
  getCurrentWifiSsid,
  resetNetwork,
  registerUrlSchemes,
  clearDnsCache,
  refreshGeoRulesets,
  exportFullBackup,
  importFullBackup,
  webdavSyncPush,
  webdavSyncPull,
  type AppSettings,
  type CoreUpdateInfo,
} from '@/lib/tauri-bridge'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Separator } from '@/components/ui/separator'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select'

const APP_VERSION = '3.0.0'
const GITHUB_REPO = 'shuriv/visionrust'

type SettingsTab =
  | 'general'
  | 'appearance'
  | 'tunnel'
  | 'dns'
  | 'subs'
  | 'automation'
  | 'system'

const REMOTE_DNS_PRESETS = [
  { label: 'Cloudflare DoH', value: 'https://1.1.1.1/dns-query' },
  { label: 'AdGuard DoT', value: 'tls://dns.adguard-dns.com' },
  { label: 'AdGuard DoQ', value: 'quic://dns.adguard-dns.com' },
  { label: 'Google DoH', value: 'https://8.8.8.8/dns-query' },
] as const

const UA_PRESETS = [
  { label: 'Vision', value: 'VisionVPN/3.0 v2rayNG/1.8.5' },
  { label: 'Happ', value: 'Happ/2.4.0' },
  { label: 'v2rayN', value: 'v2rayN/7.0' },
  { label: 'Clash Verge', value: 'clash-verge/v2.0.0' },
  { label: 'Hiddify', value: 'HiddifyNext/2.0.0' },
] as const

const UI_SCALES = [85, 90, 100, 110, 120] as const

export function SettingsView() {
  const { t, locale } = useT()
  const setLocale = useVisionStore((s) => s.setLocale)
  const { theme, setTheme } = useTheme()
  const qc = useQueryClient()
  const connState = useVisionStore((s) => s.connState)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [tab, setTab] = useState<SettingsTab>('general')
  const [saving, setSaving] = useState(false)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [checkingCores, setCheckingCores] = useState(false)
  const [downloadingCore, setDownloadingCore] = useState<string | null>(null)
  const [coreUpdates, setCoreUpdates] = useState<Record<string, CoreUpdateInfo>>({})
  const [resettingNet, setResettingNet] = useState(false)
  const [clearingDns, setClearingDns] = useState(false)
  const [refreshingGeo, setRefreshingGeo] = useState(false)
  const [syncingWebdav, setSyncingWebdav] = useState<'push' | 'pull' | null>(null)
  const [registeringSchemes, setRegisteringSchemes] = useState(false)

  const { data: settings = DEFAULT_APP_SETTINGS } = useQuery({
    queryKey: ['app-settings'],
    queryFn: getAppSettings,
  })

  const { data: autostart = false } = useQuery({
    queryKey: ['autostart'],
    queryFn: getAutostartEnabled,
  })

  const { data: sysInfo } = useQuery({
    queryKey: ['system-info'],
    queryFn: getSystemInfo,
    staleTime: 60_000,
  })

  const { data: installedCores = [], refetch: refetchCores } = useQuery({
    queryKey: ['installed-cores'],
    queryFn: getInstalledCores,
    staleTime: 30_000,
  })

  const { data: metrics } = useQuery({
    queryKey: ['runtime-metrics'],
    queryFn: getRuntimeMetrics,
    refetchInterval: tab === 'system' ? 3000 : false,
  })

  const { data: wifiSsid, refetch: refetchWifi } = useQuery({
    queryKey: ['current-wifi'],
    queryFn: getCurrentWifiSsid,
    enabled: tab === 'automation',
  })

  // Local text drafts synced when persisted settings load/change
  const [draft, setDraft] = useState<AppSettings>(DEFAULT_APP_SETTINGS)
  useEffect(() => {
    setDraft(settings)
  }, [settings])

  async function patchSettings(patch: Partial<AppSettings>, silent = false) {
    const next: AppSettings = { ...settings, ...patch }
    setDraft(next)
    setSaving(true)
    try {
      const saved = await saveAppSettings(next)
      qc.setQueryData(['app-settings'], saved)
      if (!silent) {
        const netKeys: (keyof AppSettings)[] = [
          'core_engine',
          'connection_mode',
          'mixed_port',
          'tun_stack',
          'auto_detect_interface',
          'routing_mode',
          'remote_dns',
          'direct_dns',
          'bootstrap_dns',
          'fakeip_enabled',
          'dns_hijack',
          'dns_cache_enabled',
          'custom_hosts',
          'domain_strategy',
          'ip_preference',
          'geo_source',
          'ad_block',
          'ipv6_enabled',
          'kill_switch',
          'mtu',
          'sniffing',
          'mux_enabled',
          'mux_protocol',
          'mux_max_connections',
          'mux_padding',
          'fragment_enabled',
          'fragment_length',
          'fragment_interval',
          'global_utls',
          'global_allow_insecure',
          'per_app_mode',
          'per_app_list',
          'group_strategy',
          'custom_bypass_rules',
          'custom_proxy_rules',
        ]
        const touchedNetwork = Object.keys(patch).some((k) =>
          netKeys.includes(k as keyof AppSettings),
        )
        toast.success(
          connState === 'connected' && touchedNetwork
            ? t('settings.reconnectHint')
            : t('settings.saved'),
        )
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setSaving(false)
    }
  }

  async function handleToggleAutostart(enabled: boolean) {
    try {
      const result = await setAutostartEnabled(enabled)
      qc.setQueryData(['autostart'], result)
      toast.success(t('settings.saved'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    }
  }

  async function handleCheckCores() {
    setCheckingCores(true)
    try {
      const list = await checkCoreUpdates()
      const map: Record<string, CoreUpdateInfo> = {}
      for (const item of list) map[item.core] = item
      setCoreUpdates(map)
      toast.success(t('settings.coreCheckUpdates'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setCheckingCores(false)
    }
  }

  async function handleDownloadCore(core: string) {
    setDownloadingCore(core)
    try {
      const res = await downloadCoreBinary(core)
      await refetchCores()
      toast.success(`${t('settings.coreUpdated')}: ${res.core} ${res.version}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setDownloadingCore(null)
    }
  }

  async function handleClearDnsCache() {
    setClearingDns(true)
    try {
      const msg = await clearDnsCache()
      toast.success(msg)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setClearingDns(false)
    }
  }

  async function handleRefreshGeo() {
    setRefreshingGeo(true)
    try {
      const msg = await refreshGeoRulesets()
      toast.success(msg)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setRefreshingGeo(false)
    }
  }

  async function handleRegisterUrlSchemes() {
    setRegisteringSchemes(true)
    try {
      const schemes = await registerUrlSchemes()
      toast.success(`${t('settings.urlSchemesRegistered')} (${schemes.length})`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setRegisteringSchemes(false)
    }
  }

  async function handleResetNetwork() {
    setResettingNet(true)
    try {
      const steps = await resetNetwork()
      toast.success(`${t('settings.fixNetworkDone')} (${steps.length})`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setResettingNet(false)
    }
  }

  async function handleExportBackup() {
    try {
      const json = await exportFullBackup()
      const blob = new Blob([json], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `vision-backup-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast.success(t('settings.saved'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    }
  }

  async function handleImportBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const res = await importFullBackup(text)
      qc.invalidateQueries({ queryKey: ['app-settings'] })
      qc.invalidateQueries({ queryKey: ['servers'] })
      qc.invalidateQueries({ queryKey: ['subscriptions'] })
      toast.success(
        `${t('settings.saved')} (${res.servers_restored} ${t('servers.subServers')})`,
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('common.error'))
    }
  }

  async function handleWebdavPush() {
    setSyncingWebdav('push')
    try {
      await patchSettings(
        {
          webdav_url: draft.webdav_url,
          webdav_username: draft.webdav_username,
          webdav_password: draft.webdav_password,
        },
        true,
      )
      await webdavSyncPush()
      toast.success(t('settings.webdavPushed'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setSyncingWebdav(null)
    }
  }

  async function handleWebdavPull() {
    setSyncingWebdav('pull')
    try {
      await patchSettings(
        {
          webdav_url: draft.webdav_url,
          webdav_username: draft.webdav_username,
          webdav_password: draft.webdav_password,
        },
        true,
      )
      const res = await webdavSyncPull()
      qc.invalidateQueries({ queryKey: ['app-settings'] })
      qc.invalidateQueries({ queryKey: ['servers'] })
      qc.invalidateQueries({ queryKey: ['subscriptions'] })
      toast.success(
        `${t('settings.webdavPulled')} (${res.servers_restored} ${t('servers.subServers')})`,
      )
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setSyncingWebdav(null)
    }
  }

  function handleClearUiCache() {
    const keepKeys = ['vision-ui']
    Object.keys(localStorage).forEach((k) => {
      if (!keepKeys.includes(k)) localStorage.removeItem(k)
    })
    qc.invalidateQueries()
    toast.success(t('settings.cacheCleared'))
  }

  async function handleCheckUpdates() {
    setCheckingUpdate(true)
    try {
      const r = await fetch(
        `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
        { headers: { Accept: 'application/vnd.github+json' } },
      )
      if (!r.ok) {
        toast.info(`${t('settings.upToDate')} (v${APP_VERSION})`)
        return
      }
      const data = (await r.json()) as { tag_name?: string; html_url?: string }
      const latest = (data.tag_name ?? '').replace(/^v/i, '')
      if (latest && latest !== APP_VERSION) {
        toast.info(`${t('settings.updateAvailable')}: v${latest}`, {
          action: data.html_url
            ? {
                label: 'GitHub',
                onClick: () => window.open(data.html_url, '_blank'),
              }
            : undefined,
        })
      } else {
        toast.success(`${t('settings.upToDate')} (v${APP_VERSION})`)
      }
    } catch {
      toast.info(`${t('settings.upToDate')} (v${APP_VERSION})`)
    } finally {
      setCheckingUpdate(false)
    }
  }

  function handleAddCurrentWifi() {
    if (!wifiSsid) return
    const existing = draft.trusted_wifi_ssids
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (existing.some((s) => s.toLowerCase() === wifiSsid.toLowerCase())) {
      toast.info(wifiSsid)
      return
    }
    const next = [...existing, wifiSsid].join(', ')
    void patchSettings({ trusted_wifi_ssids: next })
  }

  const tabs: { key: SettingsTab; label: string; icon: typeof Sliders }[] = [
    { key: 'general', label: t('settings.tabGeneral'), icon: Sliders },
    { key: 'appearance', label: t('settings.tabAppearance'), icon: Palette },
    { key: 'tunnel', label: t('settings.tabTunnel'), icon: Network },
    { key: 'dns', label: t('settings.tabDns'), icon: Route },
    { key: 'subs', label: t('settings.tabSubs'), icon: Rss },
    { key: 'automation', label: t('settings.tabAutomation'), icon: Wifi },
    { key: 'system', label: t('settings.tabSystem'), icon: Wrench },
  ]

  const isDesktop = sysInfo?.platform !== 'android' && sysInfo?.platform !== 'ios'
  const currentTheme = theme ?? 'dark'

  return (
    <div className="vision-sector-in mx-auto w-full max-w-3xl">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">
          {t('settings.title')}
        </h1>
        {saving && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </header>

      {/* Horizontally scrollable 7-tab strip (zero truncation on 390px mobile, clean single row on desktop) */}
      <div
        role="tablist"
        aria-label={t('settings.title')}
        className="vision-hide-scroll mt-4 flex gap-1 overflow-x-auto rounded-2xl border border-border bg-card p-1"
      >
        {tabs.map(({ key, label, icon: Icon }) => {
          const active = tab === key
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(key)}
              className={cn(
                'flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium transition-colors',
                active
                  ? 'bg-vision/12 text-vision'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <Icon size={14} className="shrink-0" />
              <span>{label}</span>
            </button>
          )
        })}
      </div>

      {/* ================================================================= */}
      {/* TAB 1: GENERAL                                                    */}
      {/* ================================================================= */}
      {tab === 'general' && (
        <div className="mt-4 space-y-3">
          <SectionCard>
            <SettingRow label={t('settings.language')}>
              <SegmentedControl
                value={locale}
                onChange={(v) => setLocale(v as 'en' | 'ru')}
                options={[
                  { value: 'en', label: 'EN' },
                  { value: 'ru', label: 'RU' },
                ]}
              />
            </SettingRow>

            <Separator />

            <SettingRow label={t('settings.theme')}>
              <SegmentedControl
                value={currentTheme}
                onChange={(v) => setTheme(v)}
                options={[
                  { value: 'light', label: t('settings.themeLight'), icon: Sun },
                  { value: 'dark', label: t('settings.themeDark'), icon: Moon },
                  { value: 'system', label: t('settings.themeSystem'), icon: Monitor },
                ]}
              />
            </SettingRow>
          </SectionCard>

          <SectionCard>
            {isDesktop && (
              <>
                <ToggleRow
                  label={t('settings.minimizeToTray')}
                  checked={settings.minimize_to_tray}
                  onCheckedChange={(v) => patchSettings({ minimize_to_tray: v })}
                />
                <Separator />
                <ToggleRow
                  label={t('settings.startMinimized')}
                  checked={settings.start_minimized}
                  onCheckedChange={(v) => patchSettings({ start_minimized: v })}
                />
                <Separator />
                <ToggleRow
                  label={t('settings.launchAtStartup')}
                  checked={autostart}
                  onCheckedChange={handleToggleAutostart}
                />
                <Separator />
              </>
            )}
            <ToggleRow
              label={t('settings.autoConnect')}
              checked={settings.auto_connect}
              onCheckedChange={(v) => patchSettings({ auto_connect: v })}
            />
            <Separator />
            <ToggleRow
              label={t('settings.disconnectOnSleep')}
              checked={settings.disconnect_on_sleep}
              onCheckedChange={(v) => patchSettings({ disconnect_on_sleep: v })}
            />
          </SectionCard>

          {isDesktop && (
            <SectionCard title={t('settings.hotkeys')} icon={Keyboard}>
              <ToggleRow
                label={t('settings.hotkeysEnabled')}
                checked={settings.hotkeys_enabled}
                onCheckedChange={(v) => patchSettings({ hotkeys_enabled: v })}
              />
              {settings.hotkeys_enabled && (
                <>
                  <Separator />
                  <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs text-muted-foreground">
                        {t('settings.hotkeyToggleVpn')}
                      </label>
                      <Input
                        value={draft.hotkey_toggle_vpn}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, hotkey_toggle_vpn: e.target.value }))
                        }
                        onBlur={() =>
                          patchSettings({ hotkey_toggle_vpn: draft.hotkey_toggle_vpn })
                        }
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-muted-foreground">
                        {t('settings.hotkeySwitchRouting')}
                      </label>
                      <Input
                        value={draft.hotkey_switch_routing}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, hotkey_switch_routing: e.target.value }))
                        }
                        onBlur={() =>
                          patchSettings({
                            hotkey_switch_routing: draft.hotkey_switch_routing,
                          })
                        }
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-muted-foreground">
                        {t('settings.hotkeyToggleMode')}
                      </label>
                      <Input
                        value={draft.hotkey_toggle_mode}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, hotkey_toggle_mode: e.target.value }))
                        }
                        onBlur={() =>
                          patchSettings({ hotkey_toggle_mode: draft.hotkey_toggle_mode })
                        }
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                  </div>
                </>
              )}
            </SectionCard>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: APPEARANCE                                                 */}
      {/* ================================================================= */}
      {tab === 'appearance' && (
        <div className="mt-4 space-y-3">
          <SectionCard title={t('settings.appearance')} icon={Palette}>
            <SettingRow label={t('settings.fontFamily')}>
              <Select
                value={settings.ui_font}
                onValueChange={(v) =>
                  patchSettings({ ui_font: v as AppSettings['ui_font'] })
                }
              >
                <SelectTrigger className="w-full sm:w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unbounded">{t('settings.fontUnbounded')}</SelectItem>
                  <SelectItem value="drabina">{t('settings.fontDrabina')}</SelectItem>
                  <SelectItem value="system">{t('settings.fontSystem')}</SelectItem>
                  <SelectItem value="mono">{t('settings.fontMono')}</SelectItem>
                </SelectContent>
              </Select>
            </SettingRow>

            <Separator />

            <SettingRow label={t('settings.uiScale')}>
              <SegmentedControl
                value={String(settings.ui_scale)}
                onChange={(v) => patchSettings({ ui_scale: Number(v) })}
                options={UI_SCALES.map((s) => ({
                  value: String(s),
                  label: `${s}%`,
                }))}
              />
            </SettingRow>

            <Separator />

            <ToggleRow
              label={t('settings.fontSmoothing')}
              checked={settings.font_smoothing}
              onCheckedChange={(v) => patchSettings({ font_smoothing: v })}
            />

            <Separator />

            <ToggleRow
              label={t('settings.hardwareAccel')}
              checked={settings.hardware_acceleration}
              onCheckedChange={(v) => patchSettings({ hardware_acceleration: v })}
            />

            <Separator />

            <ToggleRow
              label={t('settings.reduceMotion')}
              checked={settings.reduce_motion}
              onCheckedChange={(v) => patchSettings({ reduce_motion: v })}
            />

            <Separator />

            <ToggleRow
              label={t('settings.compactMode')}
              checked={settings.compact_mode}
              onCheckedChange={(v) => patchSettings({ compact_mode: v })}
            />
          </SectionCard>

          <SectionCard title={t('settings.privacyMode')} icon={EyeOff}>
            <ToggleRow
              label={t('settings.privacyMode')}
              hint={t('settings.privacyModeDesc')}
              checked={settings.privacy_mode}
              onCheckedChange={(v) => patchSettings({ privacy_mode: v })}
            />
          </SectionCard>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: TUNNEL & CORE                                              */}
      {/* ================================================================= */}
      {tab === 'tunnel' && (
        <div className="mt-4 space-y-3">
          {/* Core Engine Selector + GitHub Updater */}
          <SectionCard
            title={t('settings.coreEngine')}
            icon={Cpu}
            headerRight={
              isDesktop ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleCheckCores}
                  disabled={checkingCores}
                  className="h-7 gap-1.5 rounded-lg text-xs"
                >
                  {checkingCores ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <RefreshCw size={12} />
                  )}
                  {t('settings.coreCheckUpdates')}
                </Button>
              ) : undefined
            }
          >
            <div className="space-y-2">
              {installedCores.map((c) => {
                const selected = settings.core_engine === c.core
                const upd = coreUpdates[c.core]
                const isDl = downloadingCore === c.core
                return (
                  <div
                    key={c.core}
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors',
                      selected
                        ? 'border-vision/45 bg-vision/[0.07]'
                        : 'border-border bg-secondary/25',
                    )}
                  >
                    <button
                      type="button"
                      disabled={!c.supported_on_platform}
                      onClick={() =>
                        patchSettings({
                          core_engine: c.core as AppSettings['core_engine'],
                        })
                      }
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left disabled:opacity-50"
                    >
                      <span
                        className={cn(
                          'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border',
                          selected
                            ? 'border-vision bg-vision text-vision-foreground'
                            : 'border-border bg-card',
                        )}
                      >
                        {selected && <Check size={11} strokeWidth={3} />}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground">
                          {c.name}
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {c.installed
                            ? `v${c.version ?? 'ok'}`
                            : t('settings.coreNotInstalled')}
                          {upd?.latest_version && (
                            <span className="ml-2 text-vision">
                              → v{upd.latest_version}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    {isDesktop && c.supported_on_platform && (
                      <Button
                        size="sm"
                        variant={c.installed && !upd?.update_available ? 'outline' : 'default'}
                        disabled={downloadingCore != null}
                        onClick={() => handleDownloadCore(c.core)}
                        className={cn(
                          'h-8 gap-1.5 rounded-lg text-xs',
                          (!c.installed || upd?.update_available) &&
                            'bg-vision text-vision-foreground hover:bg-vision/90',
                        )}
                      >
                        {isDl ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Download size={12} />
                        )}
                        {c.installed ? t('settings.coreUpdate') : t('settings.coreDownload')}
                      </Button>
                    )}
                  </div>
                )
              })}
            </div>
          </SectionCard>

          {/* Connection & TUN Interface */}
          <SectionCard title={t('settings.tunInterface')} icon={Network}>
            {isDesktop && (
              <>
                <SettingRow label={t('settings.connectionMode')}>
                  <SegmentedControl
                    value={settings.connection_mode}
                    onChange={(v) =>
                      patchSettings({ connection_mode: v as 'proxy' | 'tun' })
                    }
                    options={[
                      { value: 'proxy', label: t('settings.modeProxy') },
                      { value: 'tun', label: t('settings.modeTun') },
                    ]}
                  />
                </SettingRow>
                <Separator />
              </>
            )}

            <SettingRow label={t('settings.tunStack')}>
              <SegmentedControl
                value={settings.tun_stack}
                onChange={(v) =>
                  patchSettings({ tun_stack: v as AppSettings['tun_stack'] })
                }
                options={[
                  { value: 'system', label: 'System' },
                  { value: 'gvisor', label: 'gVisor' },
                  { value: 'mixed', label: 'Mixed' },
                ]}
              />
            </SettingRow>

            <Separator />

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  {t('settings.mixedPort')}
                </label>
                <Input
                  type="number"
                  min={1024}
                  max={65535}
                  value={draft.mixed_port}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, mixed_port: Number(e.target.value) }))
                  }
                  onBlur={() => {
                    const n = draft.mixed_port
                    if (Number.isFinite(n) && n >= 1024 && n <= 65535 && n !== settings.mixed_port) {
                      void patchSettings({ mixed_port: n })
                    }
                  }}
                  className="h-9 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  {t('settings.mtu')}
                </label>
                <Input
                  type="number"
                  min={576}
                  max={9000}
                  value={draft.mtu}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, mtu: Number(e.target.value) }))
                  }
                  onBlur={() => {
                    const n = draft.mtu
                    if (Number.isFinite(n) && n >= 576 && n <= 9000 && n !== settings.mtu) {
                      void patchSettings({ mtu: n })
                    }
                  }}
                  className="h-9 font-mono text-xs"
                />
              </div>
            </div>

            <Separator />

            <ToggleRow
              label={t('settings.killSwitch')}
              checked={settings.kill_switch}
              onCheckedChange={(v) => patchSettings({ kill_switch: v })}
            />
            <Separator />
            <ToggleRow
              label={t('settings.autoDetectInterface')}
              checked={settings.auto_detect_interface}
              onCheckedChange={(v) => patchSettings({ auto_detect_interface: v })}
            />
            <Separator />
            <SettingRow label={t('settings.ipPreference')}>
              <Select
                value={settings.ip_preference}
                onValueChange={(v) =>
                  patchSettings({ ip_preference: v as AppSettings['ip_preference'] })
                }
              >
                <SelectTrigger className="w-full sm:w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">{t('settings.ipAuto')}</SelectItem>
                  <SelectItem value="prefer_ipv4">{t('settings.ipPreferV4')}</SelectItem>
                  <SelectItem value="prefer_ipv6">{t('settings.ipPreferV6')}</SelectItem>
                  <SelectItem value="ipv4_only">{t('settings.ipV4Only')}</SelectItem>
                  <SelectItem value="ipv6_only">{t('settings.ipV6Only')}</SelectItem>
                </SelectContent>
              </Select>
            </SettingRow>
          </SectionCard>

          {/* Protocol, Mux, Fragmentation & uTLS */}
          <SectionCard title={t('settings.protocolAndDpi')}>
            <ToggleRow
              label={t('settings.sniffing')}
              checked={settings.sniffing}
              onCheckedChange={(v) => patchSettings({ sniffing: v })}
            />
            <Separator />
            <ToggleRow
              label={t('settings.muxEnabled')}
              checked={settings.mux_enabled}
              onCheckedChange={(v) => patchSettings({ mux_enabled: v })}
            />
            {settings.mux_enabled && (
              <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    {t('settings.muxProtocol')}
                  </label>
                  <Select
                    value={settings.mux_protocol}
                    onValueChange={(v) =>
                      patchSettings({
                        mux_protocol: v as AppSettings['mux_protocol'],
                      })
                    }
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="h2mux">h2mux</SelectItem>
                      <SelectItem value="smux">smux</SelectItem>
                      <SelectItem value="yamux">yamux</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    {t('settings.muxMaxConns')}
                  </label>
                  <Input
                    type="number"
                    min={1}
                    max={32}
                    value={draft.mux_max_connections}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        mux_max_connections: Number(e.target.value),
                      }))
                    }
                    onBlur={() =>
                      patchSettings({
                        mux_max_connections: draft.mux_max_connections,
                      })
                    }
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <div className="flex items-end pb-1">
                  <div className="flex w-full items-center justify-between rounded-lg border border-border px-2.5 py-1.5">
                    <span className="text-xs">{t('settings.muxPadding')}</span>
                    <Switch
                      checked={settings.mux_padding}
                      onCheckedChange={(v) => patchSettings({ mux_padding: v })}
                    />
                  </div>
                </div>
              </div>
            )}

            <Separator />

            <ToggleRow
              label={t('settings.fragmentEnabled')}
              checked={settings.fragment_enabled}
              onCheckedChange={(v) => patchSettings({ fragment_enabled: v })}
            />
            {settings.fragment_enabled && (
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    {t('settings.fragmentLength')}
                  </label>
                  <Input
                    value={draft.fragment_length}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, fragment_length: e.target.value }))
                    }
                    onBlur={() =>
                      patchSettings({ fragment_length: draft.fragment_length })
                    }
                    className="h-9 font-mono text-xs"
                    placeholder="10-50"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    {t('settings.fragmentInterval')}
                  </label>
                  <Input
                    value={draft.fragment_interval}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, fragment_interval: e.target.value }))
                    }
                    onBlur={() =>
                      patchSettings({ fragment_interval: draft.fragment_interval })
                    }
                    className="h-9 font-mono text-xs"
                    placeholder="10-30"
                  />
                </div>
              </div>
            )}

            <Separator />

            <SettingRow label={t('settings.globalUtls')}>
              <Select
                value={settings.global_utls}
                onValueChange={(v) =>
                  patchSettings({ global_utls: v as AppSettings['global_utls'] })
                }
              >
                <SelectTrigger className="w-full sm:w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">{t('settings.globalUtlsAuto')}</SelectItem>
                  <SelectItem value="chrome">Chrome</SelectItem>
                  <SelectItem value="firefox">Firefox</SelectItem>
                  <SelectItem value="safari">Safari</SelectItem>
                  <SelectItem value="edge">Edge</SelectItem>
                  <SelectItem value="ios">iOS</SelectItem>
                  <SelectItem value="android">Android</SelectItem>
                  <SelectItem value="randomized">Randomized</SelectItem>
                  <SelectItem value="random">Random</SelectItem>
                  <SelectItem value="none">{t('settings.globalUtlsNone')}</SelectItem>
                </SelectContent>
              </Select>
            </SettingRow>

            <Separator />

            <ToggleRow
              label={t('settings.globalAllowInsecure')}
              checked={settings.global_allow_insecure}
              onCheckedChange={(v) => patchSettings({ global_allow_insecure: v })}
            />
          </SectionCard>

          {/* Per-App Split Tunneling */}
          <SectionCard title={t('settings.perAppTitle')}>
            <SettingRow label={t('settings.perAppMode')}>
              <SegmentedControl
                value={settings.per_app_mode}
                onChange={(v) =>
                  patchSettings({
                    per_app_mode: v as AppSettings['per_app_mode'],
                  })
                }
                options={[
                  { value: 'all', label: t('settings.perAppAll') },
                  { value: 'bypass', label: t('settings.perAppBypass') },
                  { value: 'only', label: t('settings.perAppOnly') },
                ]}
              />
            </SettingRow>
            {settings.per_app_mode !== 'all' && (
              <Textarea
                rows={3}
                value={draft.per_app_list}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, per_app_list: e.target.value }))
                }
                onBlur={() => patchSettings({ per_app_list: draft.per_app_list })}
                placeholder={t('settings.perAppPlaceholder')}
                className="font-mono text-xs"
              />
            )}
          </SectionCard>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: DNS & RULES                                                */}
      {/* ================================================================= */}
      {tab === 'dns' && (
        <div className="mt-4 space-y-3">
          <SectionCard title={t('settings.splitDnsTitle')}>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">
                {t('settings.remoteDns')}
              </label>
              <Input
                value={draft.remote_dns}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, remote_dns: e.target.value }))
                }
                onBlur={() => patchSettings({ remote_dns: draft.remote_dns })}
                className="font-mono text-xs"
                placeholder="https://1.1.1.1/dns-query"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {REMOTE_DNS_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => patchSettings({ remote_dns: p.value })}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors',
                      settings.remote_dns === p.value
                        ? 'border-vision/45 bg-vision/10 text-vision'
                        : 'border-border bg-secondary/40 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  {t('settings.directDns')}
                </label>
                <Input
                  value={draft.direct_dns}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, direct_dns: e.target.value }))
                  }
                  onBlur={() => patchSettings({ direct_dns: draft.direct_dns })}
                  className="h-9 font-mono text-xs"
                  placeholder="https://77.88.8.8/dns-query"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  {t('settings.bootstrapDns')}
                </label>
                <Input
                  value={draft.bootstrap_dns}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, bootstrap_dns: e.target.value }))
                  }
                  onBlur={() =>
                    patchSettings({ bootstrap_dns: draft.bootstrap_dns })
                  }
                  className="h-9 font-mono text-xs"
                  placeholder="1.1.1.1"
                />
              </div>
            </div>

            <Separator />

            <ToggleRow
              label={t('settings.fakeIp')}
              checked={settings.fakeip_enabled}
              onCheckedChange={(v) => patchSettings({ fakeip_enabled: v })}
            />
            <Separator />
            <ToggleRow
              label={t('settings.dnsHijack')}
              checked={settings.dns_hijack}
              onCheckedChange={(v) => patchSettings({ dns_hijack: v })}
            />
            <Separator />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium">{t('settings.dnsCache')}</span>
                <Switch
                  checked={settings.dns_cache_enabled}
                  onCheckedChange={(v) => patchSettings({ dns_cache_enabled: v })}
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={handleClearDnsCache}
                disabled={clearingDns}
                className="h-8 gap-1.5 rounded-lg text-xs"
              >
                {clearingDns ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Trash2 size={12} />
                )}
                {t('settings.clearDnsCache')}
              </Button>
            </div>

            <Separator />

            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">
                {t('settings.localHosts')}
              </label>
              <Textarea
                rows={3}
                value={draft.custom_hosts}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, custom_hosts: e.target.value }))
                }
                onBlur={() => patchSettings({ custom_hosts: draft.custom_hosts })}
                placeholder={t('settings.localHostsPlaceholder')}
                className="font-mono text-xs"
              />
            </div>
          </SectionCard>

          <SectionCard title={t('settings.splitRules')} icon={Route}>
            <SettingRow label={t('settings.routingMode')}>
              <Select
                value={settings.routing_mode}
                onValueChange={(v) =>
                  patchSettings({
                    routing_mode: v as AppSettings['routing_mode'],
                  })
                }
              >
                <SelectTrigger className="w-full sm:w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="bypass-lan">
                    {t('servers.routingBypassLan')}
                  </SelectItem>
                  <SelectItem value="bypass-ru">
                    {t('servers.routingBypassRu')}
                  </SelectItem>
                  <SelectItem value="bypass-cn">
                    {t('servers.routingBypassCn')}
                  </SelectItem>
                  <SelectItem value="global">
                    {t('servers.routingGlobal')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </SettingRow>

            <Separator />

            <SettingRow label={t('settings.domainStrategy')}>
              <SegmentedControl
                value={settings.domain_strategy}
                onChange={(v) =>
                  patchSettings({
                    domain_strategy: v as AppSettings['domain_strategy'],
                  })
                }
                options={[
                  { value: 'AsIs', label: 'AsIs' },
                  { value: 'IPIfNonMatch', label: 'IPIfNonMatch' },
                  { value: 'IPOnDemand', label: 'IPOnDemand' },
                ]}
              />
            </SettingRow>

            <Separator />

            <SettingRow label={t('settings.geoSource')}>
              <Select
                value={settings.geo_source}
                onValueChange={(v) =>
                  patchSettings({ geo_source: v as AppSettings['geo_source'] })
                }
              >
                <SelectTrigger className="w-full sm:w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sagernet">SagerNet Official</SelectItem>
                  <SelectItem value="loyalsoldier">MetaCubeX / Loyalsoldier</SelectItem>
                  <SelectItem value="runetfreedom">RuNetFreedom</SelectItem>
                </SelectContent>
              </Select>
            </SettingRow>

            <Separator />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium">{t('settings.geoAutoUpdate')}</span>
                <Switch
                  checked={settings.geo_auto_update}
                  onCheckedChange={(v) => patchSettings({ geo_auto_update: v })}
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={handleRefreshGeo}
                disabled={refreshingGeo}
                className="h-8 gap-1.5 rounded-lg text-xs"
              >
                {refreshingGeo ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <RefreshCw size={12} />
                )}
                {t('settings.refreshGeo')}
              </Button>
            </div>

            <Separator />

            <ToggleRow
              label={t('settings.adBlock')}
              checked={settings.ad_block}
              onCheckedChange={(v) => patchSettings({ ad_block: v })}
            />
            <Separator />
            <ToggleRow
              label={t('settings.ipv6')}
              checked={settings.ipv6_enabled}
              onCheckedChange={(v) => patchSettings({ ipv6_enabled: v })}
            />

            <Separator />

            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">
                {t('settings.customBypass')}
              </label>
              <Textarea
                rows={3}
                value={draft.custom_bypass_rules}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, custom_bypass_rules: e.target.value }))
                }
                onBlur={() =>
                  patchSettings({ custom_bypass_rules: draft.custom_bypass_rules })
                }
                placeholder={t('settings.customBypassPlaceholder')}
                className="font-mono text-xs"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">
                {t('settings.customProxy')}
              </label>
              <Textarea
                rows={3}
                value={draft.custom_proxy_rules}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, custom_proxy_rules: e.target.value }))
                }
                onBlur={() =>
                  patchSettings({ custom_proxy_rules: draft.custom_proxy_rules })
                }
                placeholder={t('settings.customProxyPlaceholder')}
                className="font-mono text-xs"
              />
            </div>
          </SectionCard>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 5: SUBSCRIPTIONS, GROUPS, PING & URL SCHEMES                  */}
      {/* ================================================================= */}
      {tab === 'subs' && (
        <div className="mt-4 space-y-3">
          <SectionCard title={t('settings.subsTitle')} icon={Rss}>
            <ToggleRow
              label={t('settings.autoUpdateSubs')}
              checked={settings.auto_update_subs}
              onCheckedChange={(v) => patchSettings({ auto_update_subs: v })}
            />

            {settings.auto_update_subs && (
              <>
                <Separator />
                <SettingRow label={t('settings.subUpdateInterval')}>
                  <Input
                    type="number"
                    min={1}
                    max={720}
                    value={draft.sub_update_interval_hours}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        sub_update_interval_hours: Number(e.target.value),
                      }))
                    }
                    onBlur={() =>
                      patchSettings({
                        sub_update_interval_hours: draft.sub_update_interval_hours,
                      })
                    }
                    className="h-9 w-24 font-mono text-xs"
                  />
                </SettingRow>
              </>
            )}

            <Separator />
            <ToggleRow
              label={t('settings.notifySubUpdate')}
              checked={settings.notify_on_sub_update}
              onCheckedChange={(v) => patchSettings({ notify_on_sub_update: v })}
            />
            <Separator />
            <ToggleRow
              label={t('settings.subViaProxy')}
              checked={settings.sub_via_proxy}
              onCheckedChange={(v) => patchSettings({ sub_via_proxy: v })}
            />
            <Separator />
            <ToggleRow
              label={t('settings.sendHwid')}
              checked={settings.send_hwid}
              onCheckedChange={(v) => patchSettings({ send_hwid: v })}
            />

            <Separator />

            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">
                {t('settings.subUserAgent')}
              </label>
              <Input
                value={draft.sub_user_agent}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, sub_user_agent: e.target.value }))
                }
                onBlur={() =>
                  patchSettings({ sub_user_agent: draft.sub_user_agent })
                }
                className="font-mono text-xs"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {UA_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => patchSettings({ sub_user_agent: p.value })}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors',
                      settings.sub_user_agent === p.value
                        ? 'border-vision/45 bg-vision/10 text-vision'
                        : 'border-border bg-secondary/40 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <Separator />

            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">
                {t('settings.subFilterRegex')}
              </label>
              <Input
                value={draft.sub_filter_regex}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, sub_filter_regex: e.target.value }))
                }
                onBlur={() =>
                  patchSettings({ sub_filter_regex: draft.sub_filter_regex })
                }
                placeholder={t('settings.subFilterPlaceholder')}
                className="font-mono text-xs"
              />
            </div>

            <ToggleRow
              label={t('settings.subDeduplicate')}
              checked={settings.sub_deduplicate}
              onCheckedChange={(v) => patchSettings({ sub_deduplicate: v })}
            />
          </SectionCard>

          <SectionCard title={t('settings.groupsAndPing')}>
            <SettingRow label={t('settings.groupStrategy')}>
              <Select
                value={settings.group_strategy}
                onValueChange={(v) =>
                  patchSettings({
                    group_strategy: v as AppSettings['group_strategy'],
                  })
                }
              >
                <SelectTrigger className="w-full sm:w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="manual">{t('settings.groupManual')}</SelectItem>
                  <SelectItem value="url-test">{t('settings.groupUrlTest')}</SelectItem>
                  <SelectItem value="fallback">{t('settings.groupFallback')}</SelectItem>
                  <SelectItem value="load-balance">{t('settings.groupLoadBalance')}</SelectItem>
                </SelectContent>
              </Select>
            </SettingRow>

            <Separator />

            <ToggleRow
              label={t('settings.pingOnStartup')}
              checked={settings.ping_on_startup}
              onCheckedChange={(v) => patchSettings({ ping_on_startup: v })}
            />

            <Separator />

            <SettingRow label={t('settings.defaultSort')}>
              <Select
                value={settings.default_sort}
                onValueChange={(v) =>
                  patchSettings({
                    default_sort: v as AppSettings['default_sort'],
                  })
                }
              >
                <SelectTrigger className="w-full sm:w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">{t('servers.sortDefault')}</SelectItem>
                  <SelectItem value="latency">{t('servers.sortLatency')}</SelectItem>
                  <SelectItem value="name">{t('servers.sortName')}</SelectItem>
                  <SelectItem value="protocol">{t('servers.sortProtocol')}</SelectItem>
                </SelectContent>
              </Select>
            </SettingRow>

            <Separator />

            <SettingRow label={t('settings.pingMethod')}>
              <SegmentedControl
                value={settings.ping_method}
                onChange={(v) =>
                  patchSettings({ ping_method: v as 'http' | 'tcp' })
                }
                options={[
                  { value: 'http', label: t('settings.pingHttp') },
                  { value: 'tcp', label: t('settings.pingTcp') },
                ]}
              />
            </SettingRow>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-muted-foreground">
                  {t('settings.pingTestUrl')}
                </label>
                <Input
                  value={draft.ping_test_url}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, ping_test_url: e.target.value }))
                  }
                  onBlur={() =>
                    patchSettings({ ping_test_url: draft.ping_test_url })
                  }
                  className="h-9 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  {t('settings.pingTimeout')}
                </label>
                <Input
                  type="number"
                  min={500}
                  max={15000}
                  value={draft.ping_timeout_ms}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      ping_timeout_ms: Number(e.target.value),
                    }))
                  }
                  onBlur={() =>
                    patchSettings({ ping_timeout_ms: draft.ping_timeout_ms })
                  }
                  className="h-9 font-mono text-xs"
                />
              </div>
            </div>

            {isDesktop && (
              <>
                <Separator />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">
                    vision:// · happ:// · v2rayng:// · vless:// · hy2://
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleRegisterUrlSchemes}
                    disabled={registeringSchemes}
                    className="h-8 gap-1.5 rounded-lg text-xs"
                  >
                    {registeringSchemes ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Link2 size={12} />
                    )}
                    {t('settings.registerUrlSchemes')}
                  </Button>
                </div>
              </>
            )}
          </SectionCard>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 6: AUTOMATION (Wi-Fi Trusted Networks & Auto-Switch)          */}
      {/* ================================================================= */}
      {tab === 'automation' && (
        <div className="mt-4 space-y-3">
          {isDesktop && (
            <SectionCard title={t('settings.wifiTitle')} icon={Wifi}>
              <ToggleRow
                label={t('settings.wifiAutomation')}
                checked={settings.wifi_automation}
                onCheckedChange={(v) => patchSettings({ wifi_automation: v })}
              />

              <Separator />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-muted-foreground">
                  {t('settings.wifiCurrent')}:{' '}
                  <span className="font-mono font-medium text-foreground">
                    {wifiSsid || t('settings.wifiNotConnected')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void refetchWifi()}
                    className="h-7 px-2 text-xs"
                  >
                    <RefreshCw size={12} />
                  </Button>
                  {wifiSsid && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleAddCurrentWifi}
                      className="h-7 gap-1 rounded-lg text-xs"
                    >
                      <Plus size={12} />
                      {t('settings.wifiAddCurrent')}
                    </Button>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">
                  {t('settings.wifiTrustedList')}
                </label>
                <Textarea
                  rows={3}
                  value={draft.trusted_wifi_ssids}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, trusted_wifi_ssids: e.target.value }))
                  }
                  onBlur={() =>
                    patchSettings({ trusted_wifi_ssids: draft.trusted_wifi_ssids })
                  }
                  placeholder={t('settings.wifiTrustedPlaceholder')}
                  className="font-mono text-xs"
                />
              </div>
            </SectionCard>
          )}

          <SectionCard title={t('settings.automation')}>
            <ToggleRow
              label={t('settings.autoSwitch')}
              checked={settings.auto_switch}
              onCheckedChange={(v) => patchSettings({ auto_switch: v })}
            />
            {settings.auto_switch && (
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    {t('settings.autoSwitchInterval')}
                  </label>
                  <Input
                    type="number"
                    min={15}
                    max={3600}
                    value={draft.auto_switch_interval_sec}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        auto_switch_interval_sec: Number(e.target.value),
                      }))
                    }
                    onBlur={() =>
                      patchSettings({
                        auto_switch_interval_sec: draft.auto_switch_interval_sec,
                      })
                    }
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    {t('settings.autoSwitchThreshold')}
                  </label>
                  <Input
                    type="number"
                    min={50}
                    max={5000}
                    value={draft.auto_switch_threshold_ms}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        auto_switch_threshold_ms: Number(e.target.value),
                      }))
                    }
                    onBlur={() =>
                      patchSettings({
                        auto_switch_threshold_ms: draft.auto_switch_threshold_ms,
                      })
                    }
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 7: SYSTEM (Fix Network, Backup/WebDAV, Memory, About)         */}
      {/* ================================================================= */}
      {tab === 'system' && (
        <div className="mt-4 space-y-3">
          {/* Fix Network Golden Button */}
          <SectionCard title={t('settings.fixNetworkTitle')} icon={Wrench}>
            <Button
              variant="outline"
              onClick={handleResetNetwork}
              disabled={resettingNet}
              className="w-full justify-center gap-2 rounded-xl border-vision/45 text-vision hover:bg-vision/10 hover:text-vision"
            >
              {resettingNet ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Wrench size={15} />
              )}
              {t('settings.fixNetworkBtn')}
            </Button>
          </SectionCard>

          {/* Full Backup & WebDAV Cloud Sync */}
          <SectionCard title={t('settings.webdavTitle')}>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportBackup}
                className="gap-1.5 rounded-xl"
              >
                <Download size={14} /> {t('settings.exportConfig')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                className="gap-1.5 rounded-xl"
              >
                <Upload size={14} /> {t('settings.importConfig')}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportBackup}
                className="hidden"
              />
            </div>

            <Separator />

            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-xs text-muted-foreground">
                  {t('settings.webdavUrl')}
                </label>
                <Input
                  value={draft.webdav_url}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, webdav_url: e.target.value }))
                  }
                  onBlur={() => patchSettings({ webdav_url: draft.webdav_url })}
                  placeholder="https://webdav.yandex.ru/vision/"
                  className="vision-sensitive h-9 font-mono text-xs"
                />
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    {t('settings.webdavUser')}
                  </label>
                  <Input
                    value={draft.webdav_username}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, webdav_username: e.target.value }))
                    }
                    onBlur={() =>
                      patchSettings({ webdav_username: draft.webdav_username })
                    }
                    className="vision-sensitive h-9 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    {t('settings.webdavPass')}
                  </label>
                  <Input
                    type="password"
                    value={draft.webdav_password}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, webdav_password: e.target.value }))
                    }
                    onBlur={() =>
                      patchSettings({ webdav_password: draft.webdav_password })
                    }
                    className="h-9 text-xs"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleWebdavPush}
                  disabled={syncingWebdav != null}
                  className="gap-1.5 rounded-xl"
                >
                  {syncingWebdav === 'push' ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <CloudUpload size={14} />
                  )}
                  {t('settings.webdavPush')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleWebdavPull}
                  disabled={syncingWebdav != null}
                  className="gap-1.5 rounded-xl"
                >
                  {syncingWebdav === 'pull' ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <CloudDownload size={14} />
                  )}
                  {t('settings.webdavPull')}
                </Button>
              </div>
            </div>
          </SectionCard>

          {/* Diagnostics & About */}
          <SectionCard>
            <SettingRow label={t('settings.logLevel')}>
              <Select
                value={settings.log_level}
                onValueChange={(v) =>
                  patchSettings({
                    log_level: v as AppSettings['log_level'],
                  })
                }
              >
                <SelectTrigger className="w-full sm:w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="debug">{t('settings.logLevelDebug')}</SelectItem>
                  <SelectItem value="info">{t('settings.logLevelInfo')}</SelectItem>
                  <SelectItem value="warn">{t('settings.logLevelWarn')}</SelectItem>
                  <SelectItem value="error">{t('settings.logLevelError')}</SelectItem>
                </SelectContent>
              </Select>
            </SettingRow>

            <Separator />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <img
                  src="/logo/vision_logo.svg"
                  alt="Vision"
                  width={36}
                  height={22}
                  className="h-6 w-auto"
                />
                <div className="flex items-baseline gap-2">
                  <span className="font-display text-lg tracking-tight">VISION</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    v{APP_VERSION}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleClearUiCache}
                  className="gap-1.5 rounded-xl text-xs text-muted-foreground"
                >
                  <Trash2 size={13} /> {t('settings.clearCache')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCheckUpdates}
                  disabled={checkingUpdate}
                  className="gap-1.5 rounded-xl text-xs"
                >
                  {checkingUpdate ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <RefreshCw size={13} />
                  )}
                  {t('settings.checkUpdates')}
                </Button>
              </div>
            </div>

            <Separator />

            <div className="space-y-2 text-xs">
              <InfoLine
                label={t('settings.coreEngine')}
                value={`${settings.core_engine}${sysInfo?.singbox_version && settings.core_engine === 'sing-box' ? ` v${sysInfo.singbox_version}` : ''}`}
              />
              {metrics && (
                <>
                  <InfoLine
                    label={t('settings.memoryUsage')}
                    value={
                      metrics.memory_inuse_bytes > 0
                        ? formatBytes(metrics.memory_inuse_bytes)
                        : '—'
                    }
                  />
                  <InfoLine
                    label={t('settings.activeConns')}
                    value={String(metrics.active_connections)}
                  />
                </>
              )}
              {sysInfo && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">{t('settings.privileges')}</span>
                  <span className="inline-flex items-center gap-1.5 font-mono text-foreground">
                    {sysInfo.is_elevated ? (
                      <>
                        <Shield size={12} className="text-emerald-600 dark:text-emerald-400" />
                        {t('settings.elevated')}
                      </>
                    ) : (
                      <>
                        <ShieldAlert size={12} className="text-amber-600 dark:text-amber-400" />
                        {t('settings.standardUser')}
                      </>
                    )}
                  </span>
                </div>
              )}
            </div>
          </SectionCard>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Clean shared primitives
// ---------------------------------------------------------------------------

function SectionCard({
  title,
  icon: Icon,
  headerRight,
  children,
}: {
  title?: string
  icon?: React.ComponentType<{ size?: number; className?: string }>
  headerRight?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="glass-panel rounded-2xl p-4 sm:p-5">
      {title && (
        <div className="mb-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {Icon && <Icon size={15} className="text-vision" />}
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              {title}
            </h2>
          </div>
          {headerRight}
        </div>
      )}
      <div className="space-y-3.5">{children}</div>
    </section>
  )
}

function SettingRow({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="text-sm font-medium text-foreground">{label}</div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function ToggleRow({
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string
  hint?: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-sm font-medium text-foreground">{label}</div>
        {hint && (
          <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>
        )}
      </div>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}

function SegmentedControl({
  value,
  onChange,
  options,
}: {
  value: string
  onChange: (value: string) => void
  options: {
    value: string
    label: string
    icon?: React.ComponentType<{ size?: number; className?: string }>
  }[]
}) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-xl border border-border bg-secondary/50 p-1">
      {options.map(({ value: optVal, label, icon: Icon }) => {
        const active = value === optVal
        return (
          <button
            key={optVal}
            type="button"
            onClick={() => onChange(optVal)}
            className={cn(
              'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
              active
                ? 'bg-card text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {Icon && <Icon size={13} />}
            {label}
          </button>
        )
      })}
    </div>
  )
}

function InfoLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono text-foreground">{value}</span>
    </div>
  )
}
