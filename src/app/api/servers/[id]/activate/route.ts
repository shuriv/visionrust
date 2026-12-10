import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { err, isNotFound } from '@/lib/api-helpers'

// POST /api/servers/[id]/activate — set this server as the active one
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params

    const updated = await db.$transaction(async (tx) => {
      // Verify the target exists first so we can return 404 (instead of P2025 mid-transaction).
      const target = await tx.server.findUnique({ where: { id }, select: { id: true } })
      if (!target) return null

      await tx.server.updateMany({
        where: { isActive: true, NOT: { id } },
        data: { isActive: false },
      })
      return tx.server.update({ where: { id }, data: { isActive: true } })
    })

    if (!updated) return err('Server not found', 404)
    return NextResponse.json(updated)
  } catch (e) {
    if (isNotFound(e)) return err('Server not found', 404)
    console.error('[POST /api/servers/[id]/activate]', e)
    return err('Failed to activate server', 500)
  }
}
