import type { NextConfig } from "next";

// When building for Tauri (TAURI_ENV=1), use static export (no Node.js server).
// When developing in the browser, use standalone (with API routes for the demo).
const isTauriBuild = process.env.TAURI_ENV === "1" || process.env.TAURI_PLATFORM !== undefined;

const nextConfig: NextConfig = {
  // Tauri: static export. Browser dev: standalone (API routes work).
  output: isTauriBuild ? "export" : "standalone",
  // Static export needs trailing slashes for clean asset paths in the Tauri webview.
  trailingSlash: isTauriBuild,
  // Images: unoptimized for static export (no server-side optimization).
  images: isTauriBuild ? { unoptimized: true } : undefined,
  // NOTE: StrictMode stays off because PrismaticBurst (ogl/WebGL) cannot
  // survive React 19's dev double-mount: the first mount's renderer throws
  // on the simulated remount and takes the whole webview down with it.
  // Production builds are unaffected by StrictMode either way.
  reactStrictMode: false,
  // Pin the workspace root to this project: a stray package-lock.json in the
  // home directory otherwise makes Next.js infer the wrong root (and Turbopack
  // panics on the Cyrillic folder name in the absolute path).
  turbopack: {
    root: process.cwd(),
  },
};

export default nextConfig;
