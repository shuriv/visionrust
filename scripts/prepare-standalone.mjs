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

console.log('[prepare-standalone] Copied static assets into .next/standalone')
