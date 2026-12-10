import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { err, isNotFound } from '@/lib/api-helpers'

interface CreateConfigBody {
  name?: unknown
  mtu?: unknown
  dnsServers?: unknown
  routing?: unknown
  autoConnect?: unknown
  killSwitch?: unknown
  splitTunnel?: unknown
}

// GET /api/servers/[id]/configs — list configs for the server (oldest first)
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    // Make sure the server exists; 404 if not.
    const server = await db.server.findUnique({ where: { id }, select: { id: true } })
    if (!server) return err('Server not found', 404)

    const configs = await db.config.findMany({
      where: { serverId: id },
      orderBy: { createdAt: 'asc' },
    })
    return NextResponse.json(configs)
  } catch (e) {
    if (isNotFound(e)) return err('Server not found', 404)
    console.error('[GET /api/servers/[id]/configs]', e)
    return err('Failed to list configs', 500)
  }
}

// POST /api/servers/[id]/configs — create a config with sensible defaults
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const body = (await req.json().catch(() => null)) as CreateConfigBody | null
    if (!body) return err('Invalid JSON body')

    if (typeof body.name !== 'string' || !body.name.trim())
      return err('Field "name" is required')

    const server = await db.server.findUnique({ where: { id }, select: { id: true } })
    if (!server) return err('Server not found', 404)

    const mtu =
      typeof body.mtu === 'number' && Number.isFinite(body.mtu) && body.mtu > 0
        ? Math.trunc(body.mtu)
        : typeof body.mtu === 'string' && body.mtu.trim()
          ? (() => {
              const n = Number(body.mtu)
              return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 1420
            })()
          : 1420

    const dnsServers =
      typeof body.dnsServers === 'string' && body.dnsServers.trim()
        ? body.dnsServers.trim()
        : '1.1.1.1,8.8.8.8'

    const routing =
      typeof body.routing === 'string' && body.routing.trim()
        ? body.routing.trim()
        : 'bypass-lan'

    const autoConnect = body.autoConnect === true
    const killSwitch = body.killSwitch !== false // default true unless explicitly false
    const splitTunnel = body.splitTunnel === true

    const created = await db.config.create({
      data: {
        serverId: id,
        name: body.name.trim(),
        mtu,
        dnsServers,
        routing,
        autoConnect,
        killSwitch,
        splitTunnel,
      },
    })

    return NextResponse.json(created, { status: 201 })
  } catch (e) {
    if (isNotFound(e)) return err('Server not found', 404)
    console.error('[POST /api/servers/[id]/configs]', e)
    return err('Failed to create config', 500)
  }
}
