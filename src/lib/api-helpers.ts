import { NextResponse } from 'next/server'

/**
 * Return a JSON error response with the given status (default 400).
 */
export function err(msg: string, status = 400) {
  return NextResponse.json({ error: msg }, { status })
}

/**
 * Return a JSON success response with the given status (default 200).
 */
export function ok<T>(data: T, status = 200) {
  return NextResponse.json(data, { status })
}

/**
 * Trimmed string field from an untrusted body, or the default when the
 * value is missing/not a non-empty string.
 */
export function strField(v: unknown, dflt: string): string {
  return typeof v === 'string' && v.trim() ? v.trim() : dflt
}

/**
 * Integer field from an untrusted body (number or numeric string),
 * or the default when missing/invalid.
 */
export function intField(v: unknown, dflt: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isInteger(n) ? n : dflt
}

/**
 * Returns true when the value is a Prisma "record not found" error (P2025).
 */
export function isNotFound(e: unknown): boolean {
  return (
    typeof e === 'object' &&
    e !== null &&
    'code' in e &&
    (e as { code?: unknown }).code === 'P2025'
  )
}
