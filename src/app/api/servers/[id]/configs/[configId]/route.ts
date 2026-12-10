import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { err, isNotFound } from '@/lib/api-helpers'

interface UpdateConfigBody {
  name?: unknown
  mtu?: unknown
  dnsServers?: unknown
  routing?: unknown
  autoConnect?: unknown
  killSwitch?: unknown
  splitTunnel?: unknown
}

// PUT /api/servers/[id]/configs/[configId] — update a config (any subset)
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; configId: string }> },
) {
  try {
    const { id, configId } = await params
    const body = (await req.json().catch(() => null)) as UpdateConfigBody | null
    if (!body) return err('Invalid JSON body')

    const data: Record<string, unknown> = {}
    if (typeof body.name === 'string' && body.name.trim()) data.name = body.name.trim()
    if (typeof body.dnsServers === 'string' && body.dnsServers.trim())
      data.dnsServers = body.dnsServers.trim()
    if (typeof body.routing === 'string' && body.routing.trim())
      data.routing = body.routing.trim()
    if (typeof body.autoConnect === 'boolean') data.autoConnect = body.autoConnect
    if (typeof body.killSwitch === 'boolean') data.killSwitch = body.killSwitch
    if (typeof body.splitTunnel === 'boolean') data.splitTunnel = body.splitTunnel

    if (typeof body.mtu === 'number') {
      if (!Number.isFinite(body.mtu) || body.mtu <= 0)
        return err('Field "mtu" must be a positive integer')
      data.mtu = Math.trunc(body.mtu)
    } else if (typeof body.mtu === 'string' && body.mtu.trim()) {
      const n = Number(body.mtu)
      if (!Number.isFinite(n) || n <= 0)
        return err('Field "mtu" must be a positive integer')
      data.mtu = Math.trunc(n)
    }

    if (Object.keys(data).length === 0)
      return err('No editable fields provided')

    const updated = await db.config.update({
      where: { id: configId, serverId: id },
      data,
    })
    return NextResponse.json(updated)
  } catch (e) {
    if (isNotFound(e)) return err('Config not found', 404)
    console.error('[PUT /api/servers/[id]/configs/[configId]]', e)
    return err('Failed to update config', 500)
  }
}

// DELETE /api/servers/[id]/configs/[configId]
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; configId: string }> },
) {
  try {
    const { id, configId } = await params
    await db.config.delete({ where: { id: configId, serverId: id } })
    return new NextResponse(null, { status: 204 })
  } catch (e) {
    if (isNotFound(e)) return err('Config not found', 404)
    console.error('[DELETE /api/servers/[id]/configs/[configId]]', e)
    return err('Failed to delete config', 500)
  }
}
