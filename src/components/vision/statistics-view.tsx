'use client'

// Vision VPN — Statistics & Live Logs view.
// Real-time throughput (Clash API), per-period volume cards, stacked AreaChart,
// recent sessions list, and filterable/copyable real-time sing-box log viewer.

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
  type Session,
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
    <div className="vision-sector-in mx-auto max-w-5xl">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-4xl leading-none sm:text-5xl">
            {t('statistics.title')}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {t('statistics.subtitle')}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Range"
          className="relative flex gap-1 rounded-2xl border border-border/60 bg-card/30 p-1"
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
                  'relative rounded-xl px-3 py-1.5 text-xs font-medium transition-colors sm:px-4 sm:text-sm',
                  active
                    ? 'text-vision'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {active && (
                  <motion.span
                    layoutId="stats-range-active"
                    className="absolute inset-0 rounded-xl border border-vision/40 bg-vision/15"
                    transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                  />
                )}
                <span className="relative z-10 whitespace-nowrap">{r.label}</span>
              </button>
            )
          })}
        </div>
      </header>

      {/* Stat Cards */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        <StatCard
          label={t('statistics.totalData')}
          value={formatBytes(totalData)}
          sublabel={t('statistics.dataUsed')}
          icon={HardDrive}
          delay={0.04}
        />
        <StatCard
          label={t('statistics.download')}
          value={formatBytes(totalDownloadDisplay)}
          sublabel={isConnected ? formatSpeed(downBps) : t('statistics.download')}
          icon={ArrowDown}
          iconColor="var(--vision)"
          delay={0.08}
        />
        <StatCard
          label={t('statistics.upload')}
          value={formatBytes(totalUploadDisplay)}
          sublabel={isConnected ? formatSpeed(upBps) : t('statistics.upload')}
          icon={ArrowUp}
          iconColor="var(--chart-2)"
          delay={0.12}
        />
        <StatCard
          label={t('statistics.sessions')}
          value={String(stats.count)}
          sublabel={formatDuration(stats.totalDuration + uptimeSec)}
          icon={History}
          delay={0.16}
        />
      </div>

      {/* Current Session Live Panel */}
      <motion.div
        className="mt-5 glass-panel rounded-2xl p-5 sm:p-6"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.18, duration: 0.35, ease: 'easeOut' }}
      >
        <div className="mb-3 flex items-center gap-2">
          <Clock className="h-4 w-4 text-vision" />
          <h2 className="font-display text-lg">{t('statistics.currentSession')}</h2>
        </div>

        {isConnected ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-vision opacity-60" />
                <span
                  className="relative inline-flex h-2.5 w-2.5 rounded-full"
                  style={{ background: 'var(--vision)' }}
                />
              </span>
              <span className="text-sm">
                {t('statistics.connectedAt')}{' '}
                <span className="font-medium text-foreground">
                  {activeServerName}
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm">
              <span className="flex items-center gap-1.5 font-mono tabular-nums">
                <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                {formatDuration(uptimeSec)}
              </span>
              <span className="flex items-center gap-1.5 font-mono tabular-nums">
                <ArrowDown className="h-3.5 w-3.5" style={{ color: 'var(--vision)' }} />
                {formatSpeed(downBps)}{' '}
                <span className="text-muted-foreground">({formatBytes(liveDownload)})</span>
              </span>
              <span className="flex items-center gap-1.5 font-mono tabular-nums">
                <ArrowUp className="h-3.5 w-3.5" style={{ color: 'var(--chart-2)' }} />
                {formatSpeed(upBps)}{' '}
                <span className="text-muted-foreground">({formatBytes(liveUpload)})</span>
              </span>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 py-1 text-sm text-muted-foreground">
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-muted-foreground/40" />
            <span>{t('connect.statusDisconnected')}</span>
          </div>
        )}
      </motion.div>

      {/* Data Usage Chart */}
      <motion.div
        className="mt-5 glass-panel rounded-2xl p-5 sm:p-6"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.22, duration: 0.35, ease: 'easeOut' }}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-vision" />
            <h2 className="font-display text-lg">{t('statistics.data')}</h2>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--vision)' }} />
              <span className="text-muted-foreground">{t('statistics.download')}</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: 'var(--chart-2)' }} />
              <span className="text-muted-foreground">{t('statistics.upload')}</span>
            </span>
          </div>
        </div>

        <div className="h-[240px] w-full">
          {chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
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
                    <stop offset="0%" stopColor="var(--vision)" stopOpacity={0.55} />
                    <stop offset="100%" stopColor="var(--vision)" stopOpacity={0.04} />
                  </linearGradient>
                  <linearGradient id="grad-upload" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--chart-2)" stopOpacity={0.55} />
                    <stop offset="100%" stopColor="var(--chart-2)" stopOpacity={0.04} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--border)"
                  strokeOpacity={0.4}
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
                  width={64}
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
      </motion.div>

      {/* Recent Sessions */}
      <motion.div
        className="mt-5 glass-panel rounded-2xl p-5 sm:p-6"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.26, duration: 0.35, ease: 'easeOut' }}
      >
        <div className="mb-2 flex items-center gap-2">
          <Calendar className="h-4 w-4 text-vision" />
          <h2 className="font-display text-lg">{t('statistics.sessions')}</h2>
        </div>

        {recentSessions.length === 0 ? (
          <div className="flex h-24 items-center justify-center text-sm text-muted-foreground">
            {t('statistics.noSessions')}
          </div>
        ) : (
          <div className="vision-scroll -mx-2 max-h-80 overflow-y-auto px-2">
            {recentSessions.map((s, i) => (
              <div key={s.id}>
                {i > 0 && <Separator />}
                <div className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-sm">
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
                  </div>

                  <div className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                    {formatDuration(s.duration_sec ?? 0)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </motion.div>

      {isError && (
        <div className="mt-4 text-center text-sm text-destructive">
          {t('common.error')}
        </div>
      )}

      {/* Real-time sing-box Log Viewer */}
      <LogPanel />
    </div>
  )
}

function StatCard({
  label,
  value,
  sublabel,
  icon: Icon,
  iconColor,
  delay,
}: {
  label: string
  value: string | number
  sublabel?: string
  icon: LucideIcon
  iconColor?: string
  delay?: number
}) {
  return (
    <motion.div
      className="glass-panel rounded-2xl p-4 sm:p-5"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: delay ?? 0, duration: 0.35, ease: 'easeOut' }}
    >
      <div className="flex items-start justify-between">
        <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
          {label}
        </span>
        <Icon
          className="h-4 w-4"
          style={{ color: iconColor ?? 'var(--muted-foreground)' }}
        />
      </div>
      <div className="mt-2 text-2xl font-semibold leading-none tabular-nums sm:text-3xl">
        {value}
      </div>
      {sublabel && (
        <div className="mt-1.5 font-mono text-[11px] tabular-nums text-muted-foreground/75">
          {sublabel}
        </div>
      )}
    </motion.div>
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
    <div className="glass-strong rounded-lg border border-border/60 px-3 py-2 text-xs shadow-xl">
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

function LogPanel() {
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
    <motion.div
      className="mt-5 glass-panel rounded-2xl p-5 sm:p-6"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.3, duration: 0.35, ease: 'easeOut' }}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-vision" />
          <h2 className="font-display text-lg">{t('statistics.logs')}</h2>
          {logs.length > 0 && (
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              ({visibleLogs.length})
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-40 sm:w-52">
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
          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            className={cn(
              'rounded-md px-2 py-1 text-xs transition-colors',
              autoScroll
                ? 'bg-vision/15 text-vision'
                : 'bg-muted text-muted-foreground hover:bg-muted/80',
            )}
          >
            {t('statistics.autoScroll')}: {autoScroll ? 'ON' : 'OFF'}
          </button>
          {visibleLogs.length > 0 && (
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
            >
              <Copy size={11} />
              {t('statistics.copyLogs')}
            </button>
          )}
          {logs.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
            >
              {t('statistics.clearLogs')}
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        className="vision-scroll h-64 overflow-y-auto rounded-xl border border-border/40 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200"
      >
        {visibleLogs.length === 0 ? (
          <div className="flex h-full items-center justify-center text-zinc-500">
            {t('statistics.noLogs')}
          </div>
        ) : (
          visibleLogs.map((line, i) => (
            <div
              key={i}
              className={cn(
                'whitespace-pre-wrap break-all',
                line.includes('error') || line.includes('ERROR') || line.includes('failed') || line.includes('FATAL')
                  ? 'text-red-400'
                  : line.includes('warn') || line.includes('WARN')
                    ? 'text-amber-400'
                    : line.includes('Tunnel UP') || line.includes('Auto-switch') || line.includes('OK')
                      ? 'text-emerald-400'
                      : 'text-zinc-300',
              )}
            >
              {line}
            </div>
          ))
        )}
      </div>
    </motion.div>
  )
}
