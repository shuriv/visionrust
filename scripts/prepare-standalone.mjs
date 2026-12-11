// scripts/prepare-standalone.mjs
// Cross-platform replacement for the old `cp -r .next/static ...` build
// step (which only worked in POSIX shells): copies Next.js static assets
// and public/ into the standalone output so `bun run start` can serve it.

import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const standalone = join(root, '.next', 'standalone')

if (!existsSync(standalone)) {
  console.error('[prepare-standalone] .next/standalone not found — run `next build` first.')
  process.exit(1)
}

cpSync(join(root, '.next', 'static'), join(standalone, '.next', 'static'), {
  recursive: true,
  force: true,
})
cpSync(join(root, 'public'), join(standalone, 'public'), {
  recursive: true,
  force: true,
})

// The browser-preview backend (Prisma/SQLite) must work from the standalone
// layout too: mirror prisma/, db/ and .env next to server.js. db.ts anchors
// the SQLite path by walking up from cwd looking for exactly this layout.
cpSync(join(root, 'prisma'), join(standalone, 'prisma'), {
  recursive: true,
  force: true,
})
const dbDir = join(root, 'db')
if (existsSync(join(dbDir, 'custom.db'))) {
  cpSync(dbDir, join(standalone, 'db'), { recursive: true, force: true })
}
if (existsSync(join(root, '.env'))) {
  cpSync(join(root, '.env'), join(standalone, '.env'), { force: true })
}

console.log('[prepare-standalone] Copied static assets + prisma/db into .next/standalone')
