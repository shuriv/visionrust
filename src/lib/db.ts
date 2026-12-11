import { PrismaClient } from '@prisma/client'
import fs from 'node:fs'
import path from 'node:path'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

/**
 * Resolve the SQLite URL robustly across layouts.
 *
 * Prisma resolves relative `file:` URLs against the generated client's
 * location, which differs between dev (`node_modules/@prisma/client`) and
 * the Next.js standalone bundle — the classic cause of SQLITE_CANTOPEN
 * (error 14) in standalone mode. Instead, anchor the path ourselves: walk
 * up from the working directory looking for the repo layout
 * (`db/custom.db` + `prisma/schema.prisma`) and use an absolute file URL.
 * Explicit non-file URLs and absolute file URLs from the environment are
 * respected as-is.
 */
function resolveDbUrl(): string {
  const envUrl = process.env.DATABASE_URL
  if (envUrl && !envUrl.startsWith('file:')) return envUrl
  if (envUrl && path.isAbsolute(envUrl.slice('file:'.length))) return envUrl

  let dir = process.cwd()
  for (;;) {
    const dbFile = path.join(dir, 'db', 'custom.db')
    const schema = path.join(dir, 'prisma', 'schema.prisma')
    if (fs.existsSync(dbFile) && fs.existsSync(schema)) {
      return `file:${dbFile.replace(/\\/g, '/')}`
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return envUrl ?? 'file:../db/custom.db'
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasources: { db: { url: resolveDbUrl() } },
    // Query logs include bound parameters (UUIDs/passwords) — never in prod.
    log: process.env.NODE_ENV === 'production' ? [] : ['query'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
