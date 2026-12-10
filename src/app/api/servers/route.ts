import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { err, isNotFound } from '@/lib/api-helpers'

interface CreateServerBody {
  name?: unknown
  address?: unknown
  port?: unknown
  userId?: unknown
  encryption?: unknown
  network?: unknown
  flow?: unknown
  sni?: unknown
  remarks?: unknown
  isActive?: unknown
}

// GET /api/servers — list all servers, newest first, with counts
export async function GET() {
  try {
    const servers = await db.server.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { configs: true, sessions: true } },
      },
    })
    return NextResponse.json(servers)
  } catch (e) {
    console.error('[GET /api/servers]', e)
    return err('Failed to list servers', 500)
  }
}

// POST /api/servers — create a server
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as CreateServerBody | null
    if (!body) return err('Invalid JSON body')

    const { name, address, port, userId } = body
    if (typeof name !== 'string' || !name.trim())
      return err('Field "name" is required')
    if (typeof address !== 'string' || !address.trim())
      return err('Field "address" is required')
    if (typeof userId !== 'string' || !userId.trim())
      return err('Field "userId" is required')

    const portNum =
      typeof port === 'number'
        ? port
        : typeof port === 'string'
          ? Number(port)
          : NaN
    if (!Number.isFinite(portNum) || portNum <= 0 || portNum > 65535)
      return err('Field "port" must be an integer between 1 and 65535')

    const isActive = body.isActive === true

    // Single-active invariant: deactivate all others before inserting active
    const created = await db.$transaction(async (tx) => {
      if (isActive) {
        await tx.server.updateMany({ where: { isActive: true }, data: { isActive: false } })
      }
      return tx.server.create({
        data: {
          name: name.trim(),
          address: address.trim(),
          port: portNum,
          userId: userId.trim(),
          // VLESS userId IS the uuid — keep both fields in sync.
          uuid: userId.trim(),
          encryption:
            typeof body.encryption === 'string' && body.encryption.trim()
              ? body.encryption.trim()
              : 'none',
          network:
            typeof body.network === 'string' && body.network.trim()
              ? body.network.trim()
              : 'tcp',
          flow:
            typeof body.flow === 'string' ? body.flow.trim() : '',
          sni:
            typeof body.sni === 'string' ? body.sni.trim() : '',
          remarks:
            typeof body.remarks === 'string' ? body.remarks.trim() : '',
          isActive,
        },
      })
    })

    return NextResponse.json(created, { status: 201 })
  } catch (e) {
    if (isNotFound(e)) return err('Not found', 404)
    console.error('[POST /api/servers]', e)
    return err('Failed to create server', 500)
  }
}
