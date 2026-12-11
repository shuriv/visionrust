import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { err, isNotFound, strField, intField } from '@/lib/api-helpers'

interface CreateServerBody {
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
    if (!Number.isInteger(portNum) || portNum <= 0 || portNum > 65535)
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
          protocol: strField(body.protocol, 'vless'),
          security: strField(body.security, 'none'),
          wsPath: strField(body.wsPath, ''),
          wsHost: strField(body.wsHost, ''),
          grpcServiceName: strField(body.grpcServiceName, ''),
          realityPublicKey: strField(body.realityPublicKey, ''),
          realityShortId: strField(body.realityShortId, ''),
          tlsInsecure: body.tlsInsecure === true,
          alpn: strField(body.alpn, ''),
          utlsFingerprint: strField(body.utlsFingerprint, 'chrome'),
          pinSha256: strField(body.pinSha256, ''),
          serverPorts: strField(body.serverPorts, ''),
          plugin: strField(body.plugin, ''),
          pluginOpts: strField(body.pluginOpts, ''),
          subscriptionUrl: strField(body.subscriptionUrl, ''),
          mtu: intField(body.mtu, 1420),
          dnsServers: strField(body.dnsServers, '1.1.1.1,8.8.8.8'),
          routing: strField(body.routing, 'bypass-lan'),
          alterId: intField(body.alterId, 0),
          obfs: strField(body.obfs, ''),
          obfsPassword: strField(body.obfsPassword, ''),
          upMbps: intField(body.upMbps, 0),
          downMbps: intField(body.downMbps, 0),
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
