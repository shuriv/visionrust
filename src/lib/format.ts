// Vision VPN — shared formatting helpers.

/**
 * Format a byte count into binary units (1024-based: B / KB / MB / GB / TB).
 */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const
  const i = Math.min(
    units.length - 1,
    Math.floor(Math.log(n) / Math.log(1024)),
  )
  const value = n / Math.pow(1024, i)
  const digits = i === 0 ? 0 : value >= 100 ? 1 : 2
  return `${value.toFixed(digits)} ${units[i]}`
}

/**
 * Format a bytes-per-second throughput value (e.g. "1.42 MB/s").
 */
export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 B/s'
  return `${formatBytes(bps)}/s`
}

/**
 * Format a non-negative duration (in seconds) as zero-padded `HH:MM:SS`.
 */
export function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  const s = Math.floor(sec % 60)
  const m = Math.floor((sec / 60) % 60)
  const h = Math.floor(sec / 3600)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)}`
}

/**
 * Format a Unix timestamp (seconds) as remaining days / expiry date.
 */
export function formatExpiry(expireUnixSec: number, locale: 'en' | 'ru'): string {
  if (!Number.isFinite(expireUnixSec) || expireUnixSec <= 0) {
    return locale === 'ru' ? 'Без срока' : 'No expiry'
  }
  const nowSec = Math.floor(Date.now() / 1000)
  const diffDays = Math.ceil((expireUnixSec - nowSec) / 86400)
  if (diffDays <= 0) {
    return locale === 'ru' ? 'Истекла' : 'Expired'
  }
  if (diffDays <= 60) {
    return locale === 'ru' ? `Осталось ${diffDays} дн.` : `${diffDays}d left`
  }
  const d = new Date(expireUnixSec * 1000)
  return d.toLocaleDateString(locale === 'ru' ? 'ru-RU' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

/**
 * Parse a date string in SQLite ("YYYY-MM-DD HH:MM:SS") or ISO 8601 format.
 */
export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null
  const iso = s.includes('T') ? s : s.replace(' ', 'T') + (s.endsWith('Z') ? '' : 'Z')
  const d = new Date(iso)
  return isNaN(d.getTime()) ? null : d
}

/**
 * Convert an ISO 3166-1 alpha-2 country code (e.g. "NL", "DE") into a regional flag emoji.
 */
export function countryFlag(code?: string): string {
  if (!code || code.length !== 2) return ''
  const upper = code.toUpperCase()
  const a = upper.charCodeAt(0)
  const b = upper.charCodeAt(1)
  if (a < 65 || a > 90 || b < 65 || b > 90) return ''
  return String.fromCodePoint(0x1f1e6 + (a - 65), 0x1f1e6 + (b - 65))
}
