import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { err, isNotFound } from '@/lib/api-helpers'

interface PatchSessionBody {
  disconnected?: unknown
  uploadBytes?: unknown
  downloadBytes?: unknown
  durationSec?: unknown
}

function toInt(v: unknown, field: string): number | null {
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 0) throw new Error(`Field "${field}" must be a non-negative number`)
    return Math.trunc(v)
  }
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0) throw new Error(`Field "${field}" must be a non-negative number`)
    return Math.trunc(n)
  }
  return null
}

// PATCH /api/sessions/[id] — used when disconnecting a session
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const body = (await req.json().catch(() => null)) as PatchSessionBody | null
    if (!body) return err('Invalid JSON body')

    const data: Record<string, unknown> = {}

    if (body.disconnected === null) {
      data.disconnected = null
    } else if (typeof body.disconnected === 'string' && body.disconnected.trim()) {
      const d = new Date(body.disconnected)
      if (Number.isNaN(d.getTime())) return err('Invalid "disconnected" date')
      data.disconnected = d
    } else if (body.disconnected === true) {
      data.disconnected = new Date()
    } else if (body.disconnected === false) {
      data.disconnected = null
    }

    try {
      const up = toInt(body.uploadBytes, 'uploadBytes')
      if (up !== null) data.uploadBytes = up
      const down = toInt(body.downloadBytes, 'downloadBytes')
      if (down !== null) data.downloadBytes = down
      const dur = toInt(body.durationSec, 'durationSec')
      if (dur !== null) data.durationSec = dur
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Invalid numeric field'
      return err(msg, 400)
    }

    if (Object.keys(data).length === 0)
      return err('No editable fields provided')

    const updated = await db.session.update({
      where: { id },
      data,
      include: {
        server: { select: { id: true, name: true, address: true } },
      },
    })
    return NextResponse.json(updated)
  } catch (e) {
    if (isNotFound(e)) return err('Session not found', 404)
    console.error('[PATCH /api/sessions/[id]]', e)
    return err('Failed to update session', 500)
  }
}
