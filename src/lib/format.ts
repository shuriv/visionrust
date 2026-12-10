// Vision VPN — shared formatting helpers.
// Used by the Connect view (live traffic + uptime) and the Statistics view
// (session data totals + durations).

/**
 * Format a byte count into a human-readable string using binary units
 * (1024-based: B / KB / MB / GB / TB).
 *
 * Bytes are shown without decimals; KB and above use 2 decimals.
 *
 *   formatBytes(0)            → "0 B"
 *   formatBytes(512)          → "512 B"
 *   formatBytes(2048)         → "2.00 KB"
 *   formatBytes(12_345_678)   → "11.77 MB"
 *   formatBytes(1_073_741_824) → "1.00 GB"
 */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"] as const;
  const i = Math.min(
    units.length - 1,
    Math.floor(Math.log(n) / Math.log(1024)),
  );
  const value = n / Math.pow(1024, i);
  const digits = i === 0 ? 0 : 2;
  return `${value.toFixed(digits)} ${units[i]}`;
}

/**
 * Format a non-negative duration (in seconds) as a zero-padded `HH:MM:SS`
 * string. Durations longer than a day roll past 24h (no day grouping) so the
 * shape stays stable for tabular display.
 *
 *   formatDuration(0)        → "00:00:00"
 *   formatDuration(754)      → "00:12:34"
 *   formatDuration(3661)     → "01:01:01"
 *   formatDuration(100_000)  → "27:46:40"
 */
export function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/**
 * Parse a date string that might be in SQLite format ("YYYY-MM-DD HH:MM:SS")
 * or ISO 8601 ("YYYY-MM-DDTHH:MM:SS"). SQLite's datetime() uses a space
 * separator which JavaScript's Date constructor can't parse reliably, so we
 * replace the space with a T before parsing.
 *
 * Returns a valid Date object, or null if the input is empty/invalid.
 */
export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  // Replace space separator with T for ISO 8601 compatibility
  const iso = s.replace(" ", "T");
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}
