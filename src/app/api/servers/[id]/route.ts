import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { err, isNotFound } from '@/lib/api-helpers'

interface UpdateServerBody {
  name?: unknown
  address?: unknown
  port?: unknown
  userId?: unknown
  uuid?: unknown
  encryption?: unknown
  network?: unknown
  flow?: unknown
  sni?: unknown
  remarks?: unknown
  isActive?: unknown
  protocol?: unknown
  security?: unknown
  wsPath?: unknown
  wsHost?: unknown
  grpcServiceName?: unknown
  realityPublicKey?: unknown
  realityShortId?: unknown
  tlsInsecure?: unknown
  alpn?: unknown
  utlsFingerprint?: unknown
  pinSha256?: unknown
  serverPorts?: unknown
  plugin?: unknown
  pluginOpts?: unknown
  subscriptionUrl?: unknown
  mtu?: unknown
  dnsServers?: unknown
  routing?: unknown
  alterId?: unknown
  obfs?: unknown
  obfsPassword?: unknown
  upMbps?: unknown
  downMbps?: unknown
}

// GET /api/servers/[id] — one server with configs + recent sessions
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const server = await db.server.findUnique({
      where: { id },
      include: {
        configs: { orderBy: { createdAt: 'asc' } },
        sessions: {
          orderBy: { connectedAt: 'desc' },
          take: 50,
        },
      },
    })
    if (!server) return err('Server not found', 404)
    return NextResponse.json(server)
  } catch (e) {
    if (isNotFound(e)) return err('Server not found', 404)
    console.error('[GET /api/servers/[id]]', e)
    return err('Failed to fetch server', 500)
  }
}

// PUT /api/servers/[id] — update any subset of editable fields
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const body = (await req.json().catch(() => null)) as UpdateServerBody | null
    if (!body) return err('Invalid JSON body')

    const data: Record<string, unknown> = {}
    if (typeof body.name === 'string' && body.name.trim()) data.name = body.name.trim()
    if (typeof body.address === 'string' && body.address.trim()) data.address = body.address.trim()
    if (typeof body.userId === 'string' && body.userId.trim()) {
      data.userId = body.userId.trim()
      data.uuid = body.userId.trim() // keep uuid in sync with userId
    }
    if (typeof body.encryption === 'string') data.encryption = body.encryption.trim()
    if (typeof body.network === 'string') data.network = body.network.trim()
    if (typeof body.flow === 'string') data.flow = body.flow.trim()
    if (typeof body.sni === 'string') data.sni = body.sni.trim()
    if (typeof body.remarks === 'string') data.remarks = body.remarks.trim()
    // Extended canonical fields (kept in sync with the Rust model).
    const stringFields = [
      'protocol', 'security', 'wsPath', 'wsHost', 'grpcServiceName',
      'realityPublicKey', 'realityShortId', 'alpn', 'utlsFingerprint',
      'pinSha256', 'serverPorts', 'plugin', 'pluginOpts', 'subscriptionUrl',
      'dnsServers', 'routing', 'obfs', 'obfsPassword',
    ] as const
    for (const f of stringFields) {
      const v = body[f]
      if (typeof v === 'string') data[f] = v.trim()
    }
    if (typeof body.tlsInsecure === 'boolean') data.tlsInsecure = body.tlsInsecure
    const intFields = ['mtu', 'alterId', 'upMbps', 'downMbps'] as const
    for (const f of intFields) {
      const v = body[f]
      if (v !== undefined) {
        const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
        if (!Number.isInteger(n) || n < 0)
          return err(`Field "${f}" must be a non-negative integer`)
        data[f] = n
      }
    }
    if (typeof body.port === 'number') {
      if (!Number.isInteger(body.port) || body.port <= 0 || body.port > 65535)
        return err('Field "port" must be an integer between 1 and 65535')
      data.port = body.port
    } else if (typeof body.port === 'string') {
      const p = Number(body.port)
      if (!Number.isInteger(p) || p <= 0 || p > 65535)
        return err('Field "port" must be an integer between 1 and 65535')
      data.port = p
    }
    if (typeof body.isActive === 'boolean') data.isActive = body.isActive

    if (Object.keys(data).length === 0)
      return err('No editable fields provided')

    const willActivate = data.isActive === true

    const updated = await db.$transaction(async (tx) => {
      if (willActivate) {
        await tx.server.updateMany({
          where: { isActive: true, NOT: { id } },
          data: { isActive: false },
        })
      }
      return tx.server.update({ where: { id }, data })
    })

    return NextResponse.json(updated)
  } catch (e) {
    if (isNotFound(e)) return err('Server not found', 404)
    console.error('[PUT /api/servers/[id]]', e)
    return err('Failed to update server', 500)
  }
}

// DELETE /api/servers/[id] — cascade removes configs + sessions
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    await db.server.delete({ where: { id } })
    return new NextResponse(null, { status: 204 })
  } catch (e) {
    if (isNotFound(e)) return err('Server not found', 404)
    console.error('[DELETE /api/servers/[id]]', e)
    return err('Failed to delete server', 500)
  }
}
