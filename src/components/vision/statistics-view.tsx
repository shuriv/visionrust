'use client'

// Vision VPN — Statistics sector view.
// Four stat cards, a stacked area chart of per-day upload/download volume,
// a live "current session" panel (uptime + live traffic), a scrollable
// recent-sessions list, and the real-time sing-box log panel. A sliding
// range-tab pill (motion layoutId) switches the data window
// (today / week / month / all).

import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { motion } from 'motion/react'
import { formatDistanceToNow } from 'date-fns'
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
  type LucideIcon,
} from 'lucide-react'

import { useT } from '@/lib/i18n-react'
import { useVisionStore } from '@/lib/store'
import { formatBytes, formatDuration, parseDate } from '@/lib/format'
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

// ---------------------------------------------------------------------------
// Types — canonical bridge shapes (snake_case); the bridge adapts the
// browser/Prisma rows into them, so this view is backend-agnostic.
// ---------------------------------------------------------------------------

interface AggStats {
  totalUpload: number
  totalDownload: number
  totalDuration: number
  count: number
}

type RangeKey = 'today' | 'week' | 'month' | 'all'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Group sessions by calendar day (YYYY-MM-DD) and sum upload/download per
 * bucket. Sorted ascending by date so the chart reads left-to-right.
 */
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
    const key = d.toISOString().slice(0, 10) // YYYY-MM-DD (UTC)
    const e = map.get(key) ?? { date: key, upload: 0, download: 0, ts: d.getTime() }
    e.upload += s.upload_bytes ?? 0
    e.download += s.download_bytes ?? 0
    map.set(key, e)
  }
  return Array.from(map.values()).sort((a, b) => a.ts - b.ts)
}

/**
 * Compact byte formatter for chart axis ticks — e.g. "1.2 MB", "500 KB",
 * "2 GB". Tighter than `formatBytes` so the axis doesn't overflow.
 */
function formatBytesCompact(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)))
  const value = n / Math.pow(1024, i)
  const digits = i === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(digits)} ${units[i]}`
}

/** Format a YYYY-MM-DD string as a short localized date ("Jan 5"). */
function formatShortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// ---------------------------------------------------------------------------
// StatisticsView
// ---------------------------------------------------------------------------

export function StatisticsView() {
  const { t } = useT()

  // --- store bindings -----------------------------------------------------
  const connState = useVisionStore((s) => s.connState)
  const connectedAt = useVisionStore((s) => s.connectedAt)
  const activeServerId = useVisionStore((s) => s.activeServerId)
  const liveUpload = useVisionStore((s) => s.liveUpload)
  const liveDownload = useVisionStore((s) => s.liveDownload)

  // --- local UI state -----------------------------------------------------
  const [range, setRange] = useState<RangeKey>('week')
  // `now` drives the uptime timer; only ticks while connected.
  const [now, setNow] = useState(0)

  // --- data: sessions for the selected range (Tauri bridge) ----------------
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

  // --- data: server list (only to resolve the active server's name) -------
  const { data: servers } = useQuery({
    queryKey: ['servers'],
    queryFn: listServers,
  })

  // Normalize: the bridge returns { sessions, stats }.
  const sessions: Session[] = data?.sessions ?? []
  const apiStats: AggStats | null = data?.stats
    ? {
        totalUpload: data.stats.total_upload,
        totalDownload: data.stats.total_download,
        totalDuration: data.stats.total_duration,
        count: data.stats.count,
      }
    : null

  // Fall back to client-side aggregation if stats aren't available.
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

  // --- uptime ticker ------------------------------------------------------
  // Same pattern as ConnectView: setInterval inside the effect, no
  // synchronous setState in the effect body (satisfies react-hooks rules).
  // The uptime derivation guards on `now > 0` so the first second reads
  // 00:00:00 until the first tick fires.
  useEffect(() => {
    if (connState !== 'connected' || connectedAt == null) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [connState, connectedAt])

  // --- derived values -----------------------------------------------------
  const isConnected = connState === 'connected' && connectedAt != null
  const uptimeSec =
    connectedAt && now > 0 ? Math.max(0, Math.floor((now - connectedAt) / 1000)) : 0
  const activeServer = servers?.find((s) => s.id === activeServerId)
  const activeServerName =
    activeServer?.name ?? (activeServerId ? 'Server' : t('statistics.server'))

  const chartData = aggregateByDay(sessions)
  const recentSessions = sessions.slice(0, 20)
  const totalData = stats.totalUpload + stats.totalDownload

  const ranges: { key: RangeKey; label: string }[] = [
    { key: 'today', label: t('statistics.today') },
    { key: 'week', label: t('statistics.week') },
    { key: 'month', label: t('statistics.month') },
    { key: 'all', label: t('statistics.total') },
  ]

  return (
    <div className="vision-sector-in mx-auto max-w-5xl px-4 pb-32 pt-8 sm:px-6">
      {/* ----------------------------------------------------------------- */}
      {/* Header + range tabs                                                */}
      {/* ----------------------------------------------------------------- */}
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
          className="relative flex gap-1 rounded-2xl border border-border/60 bg-card/30 p-1 backdrop-blur"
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

      {/* ----------------------------------------------------------------- */}
      {/* Stat cards (4 across on desktop, 2x2 on mobile)                    */}
      {/* ----------------------------------------------------------------- */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        <StatCard
          label={t('statistics.totalData')}
          value={formatBytes(totalData)}
          sublabel={t('statistics.dataUsed')}
          icon={HardDrive}
          delay={0.05}
        />
        <StatCard
          label={t('statistics.upload')}
          value={formatBytes(stats.totalUpload)}
          sublabel={t('statistics.upload')}
          icon={ArrowUp}
          iconColor="var(--chart-2)"
          delay={0.1}
        />
        <StatCard
          label={t('statistics.download')}
          value={formatBytes(stats.totalDownload)}
          sublabel={t('statistics.download')}
          icon={ArrowDown}
          iconColor="var(--vision)"
          delay={0.15}
        />
        <StatCard
          label={t('statistics.sessions')}
          value={String(stats.count)}
          sublabel={t('statistics.sessions')}
          icon={History}
          delay={0.2}
        />
      </div>

      {/* ----------------------------------------------------------------- */}
      {/* Data usage chart                                                   */}
      {/* ----------------------------------------------------------------- */}
      <motion.div
        className="mt-6 glass-panel rounded-2xl p-6"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.25, duration: 0.4, ease: 'easeOut' }}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-vision" />
            <h2 className="font-display text-lg">{t('statistics.data')}</h2>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ background: 'var(--vision)' }}
              />
              <span className="text-muted-foreground">
                {t('statistics.download')}
              </span>
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ background: 'var(--chart-2)' }}
              />
              <span className="text-muted-foreground">
                {t('statistics.upload')}
              </span>
            </span>
          </div>
        </div>

        <div className="h-[280px] w-full">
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
                    <stop
                      offset="0%"
                      stopColor="var(--vision)"
                      stopOpacity={0.55}
                    />
                    <stop
                      offset="100%"
                      stopColor="var(--vision)"
                      stopOpacity={0.04}
                    />
                  </linearGradient>
                  <linearGradient id="grad-upload" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor="var(--chart-2)"
                      stopOpacity={0.55}
                    />
                    <stop
                      offset="100%"
                      stopColor="var(--chart-2)"
                      stopOpacity={0.04}
                    />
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
                  cursor={{
                    stroke: 'var(--vision)',
                    strokeOpacity: 0.3,
                    strokeWidth: 1,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="upload"
                  stackId="1"
                  stroke="var(--chart-2)"
                  strokeWidth={2}
                  fill="url(#grad-upload)"
                  name={t('statistics.upload')}
                  isAnimationActive
                />
                <Area
                  type="monotone"
                  dataKey="download"
                  stackId="1"
                  stroke="var(--vision)"
                  strokeWidth={2}
                  fill="url(#grad-download)"
                  name={t('statistics.download')}
                  isAnimationActive
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </motion.div>

      {/* ----------------------------------------------------------------- */}
      {/* Current session panel                                              */}
      {/* ----------------------------------------------------------------- */}
      <motion.div
        className="mt-6 glass-panel rounded-2xl p-6"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3, duration: 0.4, ease: 'easeOut' }}
      >
        <div className="mb-4 flex items-center gap-2">
          <Clock className="h-4 w-4 text-vision" />
          <h2 className="font-display text-lg">
            {t('statistics.currentSession')}
          </h2>
        </div>

        {isConnected ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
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

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <span className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="font-mono tabular-nums">
                  {formatDuration(uptimeSec)}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                <ArrowDown
                  className="h-3.5 w-3.5"
                  style={{ color: 'var(--vision)' }}
                />
                <span className="font-mono tabular-nums">
                  {formatBytes(liveDownload)}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                <ArrowUp
                  className="h-3.5 w-3.5"
                  style={{ color: 'var(--chart-2)' }}
                />
                <span className="font-mono tabular-nums">
                  {formatBytes(liveUpload)}
                </span>
              </span>
            </div>

          </div>
        ) : (
          <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-muted-foreground/40" />
            <span>{t('statistics.noSessions')}</span>
          </div>
        )}
      </motion.div>

      {/* ----------------------------------------------------------------- */}
      {/* Recent sessions list                                               */}
      {/* ----------------------------------------------------------------- */}
      <motion.div
        className="mt-6 glass-panel rounded-2xl p-6"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.35, duration: 0.4, ease: 'easeOut' }}
      >
        <div className="mb-2 flex items-center gap-2">
          <Calendar className="h-4 w-4 text-vision" />
          <h2 className="font-display text-lg">{t('statistics.sessions')}</h2>
        </div>

        {recentSessions.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
            {t('statistics.noSessions')}
          </div>
        ) : (
          <div className="vision-scroll -mx-2 max-h-96 overflow-y-auto px-2">
            {recentSessions.map((s, i) => (
              <div key={s.id}>
                {i > 0 && <Separator />}
                <div className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-display text-sm">
                      {s.server_name ?? t('statistics.server')}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {s.server_id}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-xs">
                    <span className="flex items-center gap-1">
                      <ArrowDown
                        className="h-3 w-3"
                        style={{ color: 'var(--vision)' }}
                      />
                      <span className="font-mono tabular-nums">
                        {formatBytes(s.download_bytes ?? 0)}
                      </span>
                    </span>
                    <span className="flex items-center gap-1">
                      <ArrowUp
                        className="h-3 w-3"
                        style={{ color: 'var(--chart-2)' }}
                      />
                      <span className="font-mono tabular-nums">
                        {formatBytes(s.upload_bytes ?? 0)}
                      </span>
                    </span>
                  </div>

                  <div className="shrink-0 text-right text-xs text-muted-foreground">
                    <div className="font-mono tabular-nums">
                      {formatDuration(s.duration_sec ?? 0)}
                    </div>
                    <div>
                      {(() => {
                        const d = parseDate(s.connected_at)
                        return d
                          ? formatDistanceToNow(d, { addSuffix: true })
                          : '—'
                      })()}
                    </div>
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

      {/* Real-time sing-box log panel */}
      <LogPanel />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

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
      className="glass-panel rounded-2xl p-5"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: delay ?? 0, duration: 0.4, ease: 'easeOut' }}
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
      <div className="mt-2 text-3xl font-semibold leading-none tabular-nums">
        {value}
      </div>
      {sublabel && (
        <div className="mt-1.5 text-xs text-muted-foreground/70">{sublabel}</div>
      )}
    </motion.div>
  )
}

interface ChartTooltipPayload {
  name?: string | number
  value?: number | string
  color?: string
  dataKey?: string | number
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
          <span
            className="h-2 w-2 rounded-full"
            style={{ background: p.color }}
          />
          <span className="text-muted-foreground">{p.name}:</span>
          <span className="font-mono tabular-nums">
            {formatBytes(Number(p.value ?? 0))}
          </span>
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// LogPanel — real-time sing-box log viewer (Tauri only)
// ---------------------------------------------------------------------------

function LogPanel() {
  const { t } = useT()
  const [logs, setLogs] = useState<string[]>([])
  const [autoScroll, setAutoScroll] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Fetch existing logs on mount + subscribe to real-time events.
  // Lines arriving while the initial fetch is in flight are buffered and
  // appended after it, so the fetch cannot overwrite live lines.
  useEffect(() => {
    let unlisten: (() => void) | undefined
    let cancelled = false
    let initialDone = false
    const buffered: string[] = []

    const append = (line: string) =>
      setLogs((prev) => {
        const next = [...prev, line]
        return next.length > 500 ? next.slice(-500) : next
      })

    getLogs()
      .then((existing) => {
        if (cancelled) return
        initialDone = true
        const merged = [...existing, ...buffered.splice(0)]
        setLogs(merged.slice(-500))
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

  // Auto-scroll to bottom when new logs arrive
  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [logs, autoScroll])

  async function handleClear() {
    await clearLogs()
    setLogs([])
  }

  return (
    <motion.div
      className="mt-6 glass-panel rounded-2xl p-6"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.35, duration: 0.4, ease: 'easeOut' }}
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-vision" />
          <h2 className="font-display text-lg">{t('statistics.logs')}</h2>
          {logs.length > 0 && (
            <span className="text-xs text-muted-foreground">({logs.length})</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            className={cn(
              'rounded-md px-2 py-1 text-xs transition-colors',
              autoScroll
                ? 'bg-vision/15 text-vision'
                : 'bg-muted text-muted-foreground hover:bg-muted/80'
            )}
          >
            {t('statistics.autoScroll')}: {autoScroll ? 'ON' : 'OFF'}
          </button>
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
        className="h-64 overflow-y-auto rounded-lg border border-border/40 bg-black/80 p-3 font-mono text-xs leading-relaxed"
        style={{ scrollbarWidth: 'thin' }}
      >
        {logs.length === 0 ? (
          <div className="flex h-full items-center justify-center text-muted-foreground/50">
            {t('statistics.noLogs')}
          </div>
        ) : (
          logs.map((line, i) => (
            <div
              key={i}
              className={cn(
                'whitespace-pre-wrap break-all',
                line.includes('error') || line.includes('ERROR') || line.includes('failed')
                  ? 'text-red-400'
                  : line.includes('warn') || line.includes('WARN')
                    ? 'text-amber-400'
                    : line.includes('started') || line.includes('connected') || line.includes('Connected')
                      ? 'text-green-400'
                      : 'text-foreground/70'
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
