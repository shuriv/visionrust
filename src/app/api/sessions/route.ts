import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { err, isNotFound } from '@/lib/api-helpers'

interface CreateSessionBody {
  serverId?: unknown
  connectedAt?: unknown
}

type Range = 'today' | 'week' | 'month' | 'all'

function rangeStart(range: Range): Date | null {
  const now = new Date()
  switch (range) {
    case 'today': {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
      return d
    }
    case 'week': {
      const d = new Date(now)
      d.setUTCDate(d.getUTCDate() - 7)
      return d
    }
    case 'month': {
      const d = new Date(now)
      d.setUTCDate(d.getUTCDate() - 30)
      return d
    }
    case 'all':
    default:
      return null
  }
}

// GET /api/sessions?range=today|week|month|all — recent 50 sessions + aggregated stats
export async function GET(req: NextRequest) {
  try {
    const rangeParam = req.nextUrl.searchParams.get('range') as Range | null
    const range: Range =
      rangeParam === 'today' || rangeParam === 'week' || rangeParam === 'month' || rangeParam === 'all'
        ? rangeParam
        : 'all'

    const start = rangeStart(range)
    const where = start ? { connectedAt: { gte: start } } : {}

    const [sessions, agg] = await Promise.all([
      db.session.findMany({
        where,
        orderBy: { connectedAt: 'desc' },
        take: 50,
        include: {
          server: { select: { id: true, name: true, address: true } },
        },
      }),
      db.session.aggregate({
        where,
        _sum: { uploadBytes: true, downloadBytes: true, durationSec: true },
        _count: { _all: true },
      }),
    ])

    return NextResponse.json({
      sessions,
      stats: {
        totalUpload: agg._sum.uploadBytes ?? 0,
        totalDownload: agg._sum.downloadBytes ?? 0,
        totalDuration: agg._sum.durationSec ?? 0,
        count: agg._count._all,
      },
      range,
    })
  } catch (e) {
    if (isNotFound(e)) return err('Not found', 404)
    console.error('[GET /api/sessions]', e)
    return err('Failed to list sessions', 500)
  }
}

// POST /api/sessions — create a new session
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as CreateSessionBody | null
    if (!body) return err('Invalid JSON body')

    const { serverId, connectedAt } = body
    if (typeof serverId !== 'string' || !serverId.trim())
      return err('Field "serverId" is required')

    // Verify server exists (foreign-key check + friendly 404).
    const server = await db.server.findUnique({
      where: { id: serverId.trim() },
      select: { id: true },
    })
    if (!server) return err('Server not found', 404)

    let connectedDate: Date | undefined
    if (typeof connectedAt === 'string' && connectedAt.trim()) {
      const parsed = new Date(connectedAt)
      if (Number.isNaN(parsed.getTime())) return err('Invalid "connectedAt" date')
      connectedDate = parsed
    }

    const created = await db.session.create({
      data: {
        serverId: serverId.trim(),
        ...(connectedDate ? { connectedAt: connectedDate } : {}),
      },
      include: {
        server: { select: { id: true, name: true, address: true } },
      },
    })

    return NextResponse.json(created, { status: 201 })
  } catch (e) {
    if (isNotFound(e)) return err('Server not found', 404)
    console.error('[POST /api/sessions]', e)
    return err('Failed to create session', 500)
  }
}
