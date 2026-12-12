'use client'

// Vision VPN — Statistics & Live Logs view.
// Responsive mobile/desktop layout, cohesive dark & light theme,
// Clash API real-time speed/bytes, traffic chart, sessions, and live sing-box logs.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { motion } from 'motion/react'
import { formatDistanceToNow } from 'date-fns'
import { toast } from 'sonner'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts'
import {
  ArrowUp,
  ArrowDown,
  HardDrive,
  History,
  Activity,
  Clock,
  Calendar,
  Terminal,
  Copy,
  Search,
  Cpu,
  Network,
  X,
  type LucideIcon,
} from 'lucide-react'

import { useT } from '@/lib/i18n-react'
import { useVisionStore } from '@/lib/store'
import {
  formatBytes,
  formatDuration,
  formatSpeed,
  parseDate,
} from '@/lib/format'
import {
  listServers,
  listSessions,
  getSessionStats,
  getLogs,
  listenLogs,
  clearLogs,
  getRuntimeMetrics,
  getClashConnections,
  closeClashConnection,
  type Session,
  type ClashConnection,
} from '@/lib/tauri-bridge'
import { cn } from '@/lib/utils'
import { Separator } from '@/components/ui/separator'
import { Input } from '@/components/ui/input'

interface AggStats {
  totalUpload: number
  totalDownload: number
  totalDuration: number
  count: number
}

type RangeKey = 'today' | 'week' | 'month' | 'all'

function aggregateByDay(
  sessions: Session[],
): { date: string; upload: number; download: number; ts: number }[] {
  const map = new Map<
    string,
    { date: string; upload: number; download: number; ts: number }
  >()
  for (const s of sessions) {
    const d = parseDate(s.connected_at)
    if (!d) continue
    const key = d.toISOString().slice(0, 10)
    const e = map.get(key) ?? { date: key, upload: 0, download: 0, ts: d.getTime() }
    e.upload += s.upload_bytes ?? 0
    e.download += s.download_bytes ?? 0
    map.set(key, e)
  }
  return Array.from(map.values()).sort((a, b) => a.ts - b.ts)
}

function formatBytesCompact(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  const value = n / Math.pow(1024, i)
  const digits = i === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(digits)} ${units[i]}`
}

function formatShortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function StatisticsView() {
  const { t } = useT()

  const connState = useVisionStore((s) => s.connState)
  const connectedAt = useVisionStore((s) => s.connectedAt)
  const activeServerId = useVisionStore((s) => s.activeServerId)
  const liveUpload = useVisionStore((s) => s.liveUpload)
  const liveDownload = useVisionStore((s) => s.liveDownload)
  const upBps = useVisionStore((s) => s.upBps)
  const downBps = useVisionStore((s) => s.downBps)

  const [range, setRange] = useState<RangeKey>('week')
  const [now, setNow] = useState<number>(() => Date.now())

  const { data, isError } = useQuery({
    queryKey: ['sessions', range],
    queryFn: async () => {
      const [sessions, stats] = await Promise.all([
        listSessions(range),
        getSessionStats(range),
      ])
      return { sessions, stats }
    },
  })

  const { data: servers } = useQuery({
    queryKey: ['servers'],
    queryFn: listServers,
  })

  const { data: metrics } = useQuery({
    queryKey: ['runtime-metrics'],
    queryFn: getRuntimeMetrics,
    refetchInterval: connState === 'connected' ? 2000 : false,
  })

  const sessions: Session[] = useMemo(
    () => data?.sessions ?? [],
    [data?.sessions],
  )
  const apiStats: AggStats | null = data?.stats
    ? {
        totalUpload: data.stats.total_upload,
        totalDownload: data.stats.total_download,
        totalDuration: data.stats.total_duration,
        count: data.stats.count,
      }
    : null

  const stats: AggStats =
    apiStats ??
    sessions.reduce<AggStats>(
      (acc, s) => ({
        totalUpload: acc.totalUpload + (s.upload_bytes ?? 0),
        totalDownload: acc.totalDownload + (s.download_bytes ?? 0),
        totalDuration: acc.totalDuration + (s.duration_sec ?? 0),
        count: acc.count + 1,
      }),
      { totalUpload: 0, totalDownload: 0, totalDuration: 0, count: 0 },
    )

  useEffect(() => {
    if (connState !== 'connected' || connectedAt == null) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [connState, connectedAt])

  const isConnected = connState === 'connected' && connectedAt != null
  const uptimeSec =
    isConnected && connectedAt
      ? Math.max(0, Math.floor((now - connectedAt) / 1000))
      : 0
  const activeServer = servers?.find((s) => s.id === activeServerId)
  const activeServerName =
    activeServer?.name ?? (activeServerId ? 'Server' : t('statistics.server'))

  const chartData = useMemo(() => aggregateByDay(sessions), [sessions])
  const recentSessions = sessions.slice(0, 20)
  const totalUploadDisplay = stats.totalUpload + (isConnected ? liveUpload : 0)
  const totalDownloadDisplay = stats.totalDownload + (isConnected ? liveDownload : 0)
  const totalData = totalUploadDisplay + totalDownloadDisplay

  const ranges: { key: RangeKey; label: string }[] = [
    { key: 'today', label: t('statistics.today') },
    { key: 'week', label: t('statistics.week') },
    { key: 'month', label: t('statistics.month') },
    { key: 'all', label: t('statistics.total') },
  ]

  return (
    <div className="vision-sector-in mx-auto w-full max-w-3xl">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">
          {t('statistics.title')}
        </h1>

        <div
          role="tablist"
          aria-label="Range"
          className="grid grid-cols-4 gap-1 rounded-xl border border-border bg-card p-1 sm:flex"
        >
          {ranges.map((r) => {
            const active = range === r.key
            return (
              <button
                key={r.key}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setRange(r.key)}
                className={cn(
                  'relative rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors sm:px-3 sm:text-xs',
                  active
                    ? 'text-vision'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="stats-range-active"
                    className="absolute inset-0 rounded-lg border border-vision/35 bg-vision/10"
                    transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                  />
                )}
                <span className="relative z-10 block truncate">{r.label}</span>
              </button>
            )
          })}
        </div>
      </header>

      {/* Stat Cards */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard
          label={t('statistics.totalData')}
          value={formatBytes(totalData)}
          icon={HardDrive}
        />
        <StatCard
          label={t('statistics.download')}
          value={formatBytes(totalDownloadDisplay)}
          sublabel={isConnected ? formatSpeed(downBps) : undefined}
          icon={ArrowDown}
          iconColor="var(--vision)"
        />
        <StatCard
          label={t('statistics.upload')}
          value={formatBytes(totalUploadDisplay)}
          sublabel={isConnected ? formatSpeed(upBps) : undefined}
          icon={ArrowUp}
          iconColor="var(--chart-2)"
        />
        <StatCard
          label={t('statistics.sessions')}
          value={String(stats.count)}
          sublabel={formatDuration(stats.totalDuration + uptimeSec)}
          icon={History}
        />
      </div>

      {/* Current Session */}
      <section className="glass-panel mt-4 rounded-2xl p-4 sm:p-5">
        <div className="mb-2.5 flex items-center gap-2">
          <Clock className="h-4 w-4 text-vision" />
          <h2 className="text-sm font-semibold">{t('statistics.currentSession')}</h2>
        </div>

        {isConnected ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: 'var(--vision)' }}
              />
              <span className="truncate text-sm font-medium text-foreground">
                {activeServerName}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
              <span className="flex items-center gap-1 font-mono tabular-nums text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />
                {formatDuration(uptimeSec)}
              </span>
              <span className="flex items-center gap-1 font-mono tabular-nums">
                <ArrowDown className="h-3.5 w-3.5" style={{ color: 'var(--vision)' }} />
                {formatSpeed(downBps)}
              </span>
              <span className="flex items-center gap-1 font-mono tabular-nums">
                <ArrowUp className="h-3.5 w-3.5" style={{ color: 'var(--chart-2)' }} />
                {formatSpeed(upBps)}
              </span>
              {metrics && metrics.memory_inuse_bytes > 0 && (
                <span className="flex items-center gap-1 font-mono tabular-nums text-muted-foreground">
                  <Cpu className="h-3.5 w-3.5" />
                  {formatBytes(metrics.memory_inuse_bytes)}
                </span>
              )}
              {metrics && (
                <span className="flex items-center gap-1 font-mono tabular-nums text-muted-foreground">
                  <Network className="h-3.5 w-3.5" />
                  {metrics.active_connections}
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="inline-flex h-2 w-2 rounded-full bg-muted-foreground/40" />
            <span>{t('connect.statusDisconnected')}</span>
          </div>
        )}
      </section>

      {/* Traffic Chart */}
      <section className="glass-panel mt-4 rounded-2xl p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-vision" />
            <h2 className="text-sm font-semibold">{t('statistics.data')}</h2>
          </div>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: 'var(--vision)' }} />
              {t('statistics.download')}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ background: 'var(--chart-2)' }} />
              {t('statistics.upload')}
            </span>
          </div>
        </div>

        <div className="h-[200px] w-full sm:h-[220px]">
          {chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
              {t('statistics.noData')}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={chartData}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="grad-download" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--vision)" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="var(--vision)" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="grad-upload" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--chart-2)" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="var(--chart-2)" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--border)"
                  vertical={false}
                />
                <XAxis
                  dataKey="date"
                  tickFormatter={formatShortDate}
                  tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={32}
                />
                <YAxis
                  tickFormatter={(v) => formatBytesCompact(Number(v))}
                  tick={{ fill: 'var(--muted-foreground)', fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={56}
                />
                <Tooltip
                  content={<ChartTooltip />}
                  cursor={{ stroke: 'var(--vision)', strokeOpacity: 0.3, strokeWidth: 1 }}
                />
                <Area
                  type="monotone"
                  dataKey="upload"
                  stackId="1"
                  stroke="var(--chart-2)"
                  strokeWidth={2}
                  fill="url(#grad-upload)"
                  name={t('statistics.upload')}
                />
                <Area
                  type="monotone"
                  dataKey="download"
                  stackId="1"
                  stroke="var(--vision)"
                  strokeWidth={2}
                  fill="url(#grad-download)"
                  name={t('statistics.download')}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Recent Sessions */}
      <section className="glass-panel mt-4 rounded-2xl p-4 sm:p-5">
        <div className="mb-2 flex items-center gap-2">
          <Calendar className="h-4 w-4 text-vision" />
          <h2 className="text-sm font-semibold">{t('statistics.sessions')}</h2>
        </div>

        {recentSessions.length === 0 ? (
          <div className="flex h-20 items-center justify-center text-xs text-muted-foreground">
            {t('statistics.noSessions')}
          </div>
        ) : (
          <div>
            {recentSessions.map((s, i) => (
              <div key={s.id}>
                {i > 0 && <Separator />}
                <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">
                      {s.server_name ?? t('statistics.server')}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {(() => {
                        const d = parseDate(s.connected_at)
                        return d
                          ? formatDistanceToNow(d, { addSuffix: true })
                          : '—'
                      })()}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-xs">
                    <span className="flex items-center gap-1 font-mono tabular-nums">
                      <ArrowDown className="h-3 w-3" style={{ color: 'var(--vision)' }} />
                      {formatBytes(s.download_bytes ?? 0)}
                    </span>
                    <span className="flex items-center gap-1 font-mono tabular-nums">
                      <ArrowUp className="h-3 w-3" style={{ color: 'var(--chart-2)' }} />
                      {formatBytes(s.upload_bytes ?? 0)}
                    </span>
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {formatDuration(s.duration_sec ?? 0)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {isError && (
        <div className="mt-4 text-center text-xs text-destructive">
          {t('common.error')}
        </div>
      )}

      <DiagnosticsPanel isConnected={isConnected} />
    </div>
  )
}

function StatCard({
  label,
  value,
  sublabel,
  icon: Icon,
  iconColor,
}: {
  label: string
  value: string | number
  sublabel?: string
  icon: LucideIcon
  iconColor?: string
}) {
  return (
    <div className="glass-panel rounded-2xl p-3.5 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs text-muted-foreground">{label}</span>
        <Icon
          className="h-4 w-4 shrink-0"
          style={{ color: iconColor ?? 'var(--muted-foreground)' }}
        />
      </div>
      <div className="mt-2 truncate text-xl font-semibold leading-none tabular-nums sm:text-2xl">
        {value}
      </div>
      {sublabel && (
        <div className="mt-1.5 truncate font-mono text-[11px] tabular-nums text-muted-foreground">
          {sublabel}
        </div>
      )}
    </div>
  )
}

interface ChartTooltipPayload {
  name?: string | number
  value?: number | string
  color?: string
}

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean
  payload?: ChartTooltipPayload[]
  label?: string | number
}) {
  if (!active || !payload || payload.length === 0) return null
  return (
    <div className="glass-panel rounded-xl px-3 py-2 text-xs shadow-md">
      {label != null && (
        <div className="mb-1 text-muted-foreground">
          {formatShortDate(String(label))}
        </div>
      )}
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
          <span className="text-muted-foreground">{p.name}:</span>
          <span className="font-mono tabular-nums">
            {formatBytes(Number(p.value ?? 0))}
          </span>
        </div>
      ))}
    </div>
  )
}

function DiagnosticsPanel({ isConnected }: { isConnected: boolean }) {
  const { t } = useT()
  const [panelTab, setPanelTab] = useState<'logs' | 'packets'>('logs')

  return (
    <section className="glass-panel mt-4 rounded-2xl p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          className="inline-flex gap-1 rounded-xl border border-border bg-secondary/40 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'logs'}
            onClick={() => setPanelTab('logs')}
            className={cn(
              'flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
              panelTab === 'logs'
                ? 'bg-card text-vision shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Terminal className="h-3.5 w-3.5" />
            {t('statistics.logs')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'packets'}
            onClick={() => setPanelTab('packets')}
            className={cn(
              'flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors',
              panelTab === 'packets'
                ? 'bg-card text-vision shadow-xs'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Network className="h-3.5 w-3.5" />
            {t('statistics.packetInspector')}
          </button>
        </div>
      </div>

      {panelTab === 'logs' ? <LogPanelInner /> : <PacketInspectorInner isConnected={isConnected} />}
    </section>
  )
}

function PacketInspectorInner({ isConnected }: { isConnected: boolean }) {
  const { t } = useT()
  const [search, setSearch] = useState('')

  const { data: conns = [], refetch } = useQuery<ClashConnection[]>({
    queryKey: ['clash-connections'],
    queryFn: getClashConnections,
    enabled: isConnected,
    refetchInterval: isConnected ? 1500 : false,
  })

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return conns
    return conns.filter(
      (c) =>
        c.host.toLowerCase().includes(q) ||
        c.dst_ip.toLowerCase().includes(q) ||
        c.rule.toLowerCase().includes(q) ||
        c.process.toLowerCase().includes(q) ||
        c.chains.join(' ').toLowerCase().includes(q),
    )
  }, [conns, search])

  async function handleClose(id?: string) {
    await closeClashConnection(id)
    void refetch()
  }

  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search
            size={12}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('common.search')}
            className="h-7 pl-7 text-xs"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {filtered.length}
          </span>
          {conns.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClose()}
              className="rounded-lg bg-secondary px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-destructive"
            >
              {t('statistics.closeAllConns')}
            </button>
          )}
        </div>
      </div>

      <div className="vision-scroll h-64 overflow-y-auto rounded-xl border border-border bg-secondary/40 p-2 font-mono text-xs dark:bg-zinc-950">
        {!isConnected || filtered.length === 0 ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-muted-foreground">
            {t('statistics.noConnections')}
          </div>
        ) : (
          <div className="space-y-1">
            {filtered.map((c) => {
              const target = c.host || c.dst_ip || '—'
              const chain = c.chains[0] || 'direct'
              return (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 rounded-lg bg-card/70 px-2.5 py-1.5 dark:bg-white/[0.03]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-vision/15 px-1 py-0.5 text-[10px] font-semibold uppercase text-vision">
                        {c.network || 'tcp'}
                      </span>
                      <span className="vision-sensitive truncate text-foreground">
                        {target}:{c.dst_port}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-muted-foreground">
                      <span>{chain}</span>
                      {c.rule && (
                        <>
                          <span>·</span>
                          <span className="truncate">
                            {c.rule}
                            {c.rule_payload ? `(${c.rule_payload})` : ''}
                          </span>
                        </>
                      )}
                      {c.process && (
                        <>
                          <span>·</span>
                          <span className="truncate">{c.process.split(/[\\/]/).pop()}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 text-[11px] tabular-nums">
                    <span className="text-muted-foreground">
                      ↓{formatBytesCompact(c.download)} ↑{formatBytesCompact(c.upload)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleClose(c.id)}
                      className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-destructive"
                      aria-label={t('common.close')}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function LogPanelInner() {
  const { t } = useT()
  const [logs, setLogs] = useState<string[]>([])
  const [filter, setFilter] = useState('')
  const [autoScroll, setAutoScroll] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let unlisten: (() => void) | undefined
    let cancelled = false
    let initialDone = false
    const buffered: string[] = []

    const append = (line: string) =>
      setLogs((prev) => {
        const next = [...prev, line]
        return next.length > 600 ? next.slice(-600) : next
      })

    getLogs()
      .then((existing) => {
        if (cancelled) return
        initialDone = true
        const merged = [...existing, ...buffered.splice(0)]
        setLogs(merged.slice(-600))
      })
      .catch(() => {
        initialDone = true
      })

    listenLogs((line) => {
      if (!initialDone) {
        buffered.push(line)
        return
      }
      append(line)
    })
      .then((un) => {
        if (cancelled) un()
        else unlisten = un
      })
      .catch(() => {})

    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [])

  const visibleLogs = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return logs
    return logs.filter((line) => line.toLowerCase().includes(q))
  }, [logs, filter])

  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [visibleLogs, autoScroll])

  async function handleClear() {
    await clearLogs()
    setLogs([])
  }

  async function handleCopy() {
    if (visibleLogs.length === 0) return
    try {
      await navigator.clipboard.writeText(visibleLogs.join('\n'))
      toast.success(t('common.copied'))
    } catch {
      toast.error(t('common.error'))
    }
  }

  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-xs">
          <Search
            size={12}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t('statistics.logFilterPlaceholder')}
            className="h-7 pl-7 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            className={cn(
              'rounded-lg px-2 py-1 text-xs transition-colors',
              autoScroll
                ? 'bg-vision/12 text-vision'
                : 'bg-secondary text-muted-foreground hover:text-foreground',
            )}
          >
            {autoScroll ? 'Auto' : 'Manual'}
          </button>
          {visibleLogs.length > 0 && (
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1 rounded-lg bg-secondary px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              <Copy size={11} />
              {t('statistics.copyLogs')}
            </button>
          )}
          {logs.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className="rounded-lg bg-secondary px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              {t('statistics.clearLogs')}
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        className="vision-scroll vision-sensitive h-64 overflow-y-auto rounded-xl border border-border bg-secondary/50 p-3 font-mono text-xs leading-relaxed text-foreground dark:bg-zinc-950 dark:text-zinc-200"
      >
        {visibleLogs.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-muted-foreground">
            {t('statistics.noLogs')}
          </div>
        ) : (
          visibleLogs.map((line, i) => (
            <div
              key={i}
              className={cn(
                'whitespace-pre-wrap break-all',
                line.includes('error') || line.includes('ERROR') || line.includes('failed') || line.includes('FATAL')
                  ? 'text-red-600 dark:text-red-400'
                  : line.includes('warn') || line.includes('WARN')
                    ? 'text-amber-600 dark:text-amber-400'
                    : line.includes('Tunnel UP') || line.includes('Auto-switch') || line.includes('OK')
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-foreground/80 dark:text-zinc-300',
              )}
            >
              {line}
            </div>
          ))
        )}
      </div>
    </div>
  )
}
