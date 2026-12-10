import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { err, isNotFound } from '@/lib/api-helpers'

// POST /api/servers/[id]/ping — simulated latency for UI demo.
// Real ping would need native code (ICMP / raw socket) which is not
// available from the browser; we randomize + tiny delay instead.
// A `?real=1` hook is reserved for a future native implementation.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params

    // Confirm the server exists so callers get a real 404 for typos.
    const server = await db.server.findUnique({ where: { id }, select: { id: true, address: true } })
    if (!server) return err('Server not found', 404)

    await new Promise((r) => setTimeout(r, 120))

    const latencyMs = Math.floor(20 + Math.random() * 161) // 20..180 inclusive

    return NextResponse.json({
      serverId: id,
      address: server.address,
      latencyMs,
      simulated: true,
      at: new Date().toISOString(),
    })
  } catch (e) {
    if (isNotFound(e)) return err('Server not found', 404)
    console.error('[POST /api/servers/[id]/ping]', e)
    return err('Failed to ping server', 500)
  }
}
