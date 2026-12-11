import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { err, isNotFound } from '@/lib/api-helpers'

interface ImportBody {
  key?: unknown
}

interface ParsedVless {
  userId: string
  address: string
  port: number
  encryption: string
  security: string
  network: string
  flow: string
  sni: string
  remarks: string
  name: string
  wsPath: string
  wsHost: string
  grpcServiceName: string
  realityPublicKey: string
  realityShortId: string
  tlsInsecure: boolean
  alpn: string
  utlsFingerprint: string
}

function parseVlessKey(raw: string): ParsedVless {
  if (!raw.startsWith('vless://'))
    throw new Error('Key must start with "vless://"')

  const url = new URL(raw)

  const userId = url.username
  const address = url.hostname
  if (!userId) throw new Error('Missing UUID (username) in vless URI')
  if (!address) throw new Error('Missing host in vless URI')

  const port = url.port ? Number(url.port) : 443
  if (!Number.isFinite(port) || port <= 0 || port > 65535)
    throw new Error('Invalid port in vless URI')

  const encryption = url.searchParams.get('encryption') || 'none'
  const security = url.searchParams.get('security') || 'none'
  const network = url.searchParams.get('type') || 'tcp'
  const flow = url.searchParams.get('flow') || ''
  const sni = url.searchParams.get('sni') || ''
  const remarks = url.searchParams.get('remarks') || ''

  const hashName = url.hash.replace(/^#/, '')
  const name = hashName ? decodeURIComponent(hashName) : `${address}:${port}`

  const wsPath = url.searchParams.get('path') || ''
  const wsHost = url.searchParams.get('host') || ''
  const grpcServiceName =
    url.searchParams.get('serviceName') || url.searchParams.get('authority') || ''
  const realityPublicKey = url.searchParams.get('pbk') || ''
  const realityShortId = url.searchParams.get('sid') || ''
  const tlsInsecure = ['1', 'true'].includes(
    (url.searchParams.get('allowInsecure') || '').toLowerCase(),
  )
  const alpn = url.searchParams.get('alpn') || ''
  const utlsFingerprint = url.searchParams.get('fp') || 'chrome'

  return {
    userId, address, port, encryption, security, network, flow, sni, remarks,
    name, wsPath, wsHost, grpcServiceName, realityPublicKey, realityShortId,
    tlsInsecure, alpn, utlsFingerprint,
  }
}

// POST /api/servers/import — parse a vless:// URI and create a server (isActive=false)
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as ImportBody | null
    if (!body) return err('Invalid JSON body')

    const { key } = body
    if (typeof key !== 'string' || !key.trim())
      return err('Field "key" is required')

    let parsed: ParsedVless
    try {
      parsed = parseVlessKey(key.trim())
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Invalid vless URI'
      return err(msg, 400)
    }

    const data = {
      name: parsed.name,
      address: parsed.address,
      port: parsed.port,
      userId: parsed.userId,
      uuid: parsed.userId,
      encryption: parsed.encryption,
      network: parsed.network,
      flow: parsed.flow,
      sni: parsed.sni,
      remarks: parsed.remarks,
      isActive: false,
      protocol: 'vless',
      security: parsed.security,
      wsPath: parsed.wsPath,
      wsHost: parsed.wsHost,
      grpcServiceName: parsed.grpcServiceName,
      realityPublicKey: parsed.realityPublicKey,
      realityShortId: parsed.realityShortId,
      tlsInsecure: parsed.tlsInsecure,
      alpn: parsed.alpn,
      utlsFingerprint: parsed.utlsFingerprint,
    }

    // Dedupe on the natural key (same endpoint + identity): re-importing
    // the same key updates the existing row instead of duplicating it.
    const existing = await db.server.findFirst({
      where: {
        address: parsed.address,
        port: parsed.port,
        userId: parsed.userId,
        protocol: 'vless',
      },
    })
    if (existing) {
      const updated = await db.server.update({ where: { id: existing.id }, data })
      return NextResponse.json({ server: updated, parsed }, { status: 200 })
    }

    const created = await db.server.create({ data })

    // Include parsed fields alongside the record for debugging / UI preview.
    return NextResponse.json({ server: created, parsed }, { status: 201 })
  } catch (e) {
    if (isNotFound(e)) return err('Not found', 404)
    console.error('[POST /api/servers/import]', e)
    return err('Failed to import server', 500)
  }
}
