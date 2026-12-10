// scripts/tauri-build.mjs
// Cross-platform helper for building the Next.js frontend as a static export
// for Tauri. Temporarily renames src/app/api → src/app/_api so Next.js
// doesn't try to statically export API routes (which it can't — they need
// a server). Restores the folder after the build.

import { existsSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { execSync } from 'node:child_process'

const root = process.cwd()
const apiDir = join(root, 'src', 'app', 'api')
const hiddenDir = join(root, 'src', 'app', '_api')

let restored = false
const restore = () => {
  if (restored) return
  restored = true
  if (existsSync(hiddenDir)) {
    if (existsSync(apiDir)) rmSync(apiDir, { recursive: true, force: true })
    renameSync(hiddenDir, apiDir)
    console.log('[tauri-build] Restored src/app/api')
  }
}

try {
  // Recover from a previously interrupted build (e.g. Ctrl+C / power loss
  // between the rename and the finally-restore): if the API folder is
  // missing but the hidden one exists, put it back before doing anything.
  if (existsSync(hiddenDir) && !existsSync(apiDir)) {
    renameSync(hiddenDir, apiDir)
    console.log('[tauri-build] Restored src/app/api from interrupted build')
  } else if (existsSync(hiddenDir) && existsSync(apiDir)) {
    rmSync(hiddenDir, { recursive: true, force: true })
    console.log('[tauri-build] Removed stale src/app/_api')
  }

  // Hide API routes so Next.js static export doesn't try to build them.
  if (existsSync(apiDir)) {
    renameSync(apiDir, hiddenDir)
    console.log('[tauri-build] Hidden src/app/api for static export')
  }

  // Run the static build — set TAURI_ENV via env (cross-platform, no cross-env needed)
  console.log('[tauri-build] Running next build (static export)...')
  execSync('npx next build --webpack', {
    stdio: 'inherit',
    cwd: root,
    env: { ...process.env, TAURI_ENV: '1' },
  })
} catch (e) {
  console.error('[tauri-build] Build failed')
  restore()
  process.exit(1)
} finally {
  restore()
}
