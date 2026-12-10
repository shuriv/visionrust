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
