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

  return { userId, address, port, encryption, security, network, flow, sni, remarks, name }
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

    const created = await db.server.create({
      data: {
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
      },
    })

    // Include parsed fields alongside the record for debugging / UI preview.
    return NextResponse.json(
      { server: created, parsed: { ...parsed, security: parsed.security } },
      { status: 201 },
    )
  } catch (e) {
    if (isNotFound(e)) return err('Not found', 404)
    console.error('[POST /api/servers/import]', e)
    return err('Failed to import server', 500)
  }
}
