# Vision VPN — Build & Publish Guide

This guide walks you through downloading sing-box, building the Tauri desktop app, and publishing it. The app is a real, functional VLESS VPN client powered by **sing-box** as the core, wrapped in **Tauri** (Rust) with the Next.js frontend as the renderer.

---

## Table of Contents

1. [Prerequisites](#1-prerequisites)
2. [Download sing-box](#2-download-sing-box)
3. [Install Tauri CLI + Rust](#3-install-tauri-cli--rust)
4. [Build the frontend](#4-build-the-frontend)
5. [Run in development](#5-run-in-development)
6. [Build the desktop app](#6-build-the-desktop-app)
7. [Where the app gets built](#7-where-the-app-gets-built)
8. [Code signing (macOS / Windows)](#8-code-signing-macos--windows)
9. [Publishing your app](#9-publishing-your-app)
10. [Troubleshooting](#10-troubleshooting)

---

## 1. Prerequisites

You need **all three** of these installed on your machine:

### Node.js + Bun
```bash
# Node.js 20+ (for Next.js)
# Install from https://nodejs.org/

# Bun (fast JS runtime — optional but recommended)
curl -fsSL https://bun.sh/install | bash
```

### Rust toolchain
```bash
# Install rustup (Rust installer + version manager)
# Linux/macOS:
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
# Windows: download https://win.rustup.rs/x86_64 and run it

# Verify:
rustc --version
cargo --version
```

### Tauri system dependencies

**macOS** (nothing extra needed if you have Xcode Command Line Tools):
```bash
xcode-select --install
```

**Ubuntu/Debian Linux**:
```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

**Fedora Linux**:
```bash
sudo dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file \
  libappindicator-gtk3-devel librsvg2-devel gcc
```

**Windows** (use the MSVC toolchain, comes with Visual Studio Build Tools):
- Install [Visual Studio Build Tools 2022](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
- Select "Desktop development with C++" workload
- Install [WebView2](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) (usually pre-installed on Windows 10/11)

---

## 2. Download sing-box

sing-box is the actual VPN engine. You need to download the binary for your platform and place it in `src-tauri/sing-box/`.

### Option A: Download a prebuilt binary (recommended)

1. Go to the sing-box releases page:  
   **https://github.com/SagerNet/sing-box/releases**

2. Download the binary for your platform:

   | Platform | File to download | Rename to |
   |----------|-----------------|-----------|
   | **Windows x64** | `sing-box-{version}-windows-amd64.zip` | `sing-box-x86_64-pc-windows-msvc.exe` |
   | **macOS Apple Silicon** | `sing-box-{version}-darwin-arm64.tar.gz` | `sing-box-aarch64-apple-darwin` |
   | **macOS Intel** | `sing-box-{version}-darwin-amd64.tar.gz` | `sing-box-x86_64-apple-darwin` |
   | **Linux x64** | `sing-box-{version}-linux-amd64.tar.gz` | `sing-box-x86_64-unknown-linux-gnu` |

   The triple-suffixed name is required for release builds: Tauri bundles it as an `externalBin` sidecar (`bundle.externalBin: ["sing-box/sing-box"]` in `tauri.conf.json`). For plain `tauri dev` (debug builds), a binary named simply `sing-box.exe` / `sing-box` in the same folder also works. Vision pins **sing-box 1.14.8** (see `SING_BOX_VERSION` in `.github/workflows/release.yml`) and verifies the version at connect time — older than 1.12 is rejected.

3. Extract the archive and copy the sing-box binary into the project:

   ```bash
   # Example for macOS Apple Silicon:
   tar xzf sing-box-*-darwin-arm64.tar.gz
   cp sing-box-*-darwin-arm64/sing-box  src-tauri/sing-box/sing-box-aarch64-apple-darwin

   # Example for Linux:
   tar xzf sing-box-*-linux-amd64.tar.gz
   cp sing-box-*-linux-amd64/sing-box  src-tauri/sing-box/sing-box-x86_64-unknown-linux-gnu

   # Example for Windows (in PowerShell):
   Expand-Archive sing-box-*-windows-amd64.zip
   Copy-Item sing-box-*-windows-amd64\sing-box.exe src-tauri\sing-box\sing-box-x86_64-pc-windows-msvc.exe
   ```

4. **Make it executable** (macOS/Linux only):
   ```bash
   chmod +x src-tauri/sing-box/sing-box-*
   ```

5. **macOS only** — remove the quarantine attribute (otherwise Gatekeeper blocks it):
   ```bash
   xattr -cr src-tauri/sing-box/sing-box-aarch64-apple-darwin
   ```

### Option B: Build sing-box from source

```bash
# Requires Go 1.21+
git clone https://github.com/SagerNet/sing-box.git
cd sing-box
go build -o ../vision/src-tauri/sing-box/sing-box .
```

### Verify

```bash
# Should print the sing-box version (use your platform's file name)
src-tauri/sing-box/sing-box-x86_64-unknown-linux-gnu version
# or on Windows:
src-tauri\sing-box\sing-box-x86_64-pc-windows-msvc.exe version
# or on macOS:
src-tauri/sing-box/sing-box-aarch64-apple-darwin version
```

---

## 3. Install Tauri CLI + Rust dependencies

The Tauri CLI is already in your `package.json` devDependencies. Install everything:

```bash
cd /path/to/vision   # your project root
bun install           # or: npm install
```

This installs:
- `@tauri-apps/cli` — the Tauri build tool
- `@tauri-apps/api` + plugins — frontend ↔ Rust bridge

Verify the Tauri CLI works:
```bash
bunx tauri --version
# or: npx tauri --version
```

---

## 4. Build the frontend

The Tauri app loads the Next.js frontend as a **static export** (no Node.js server needed in the desktop app). The `next.config.ts` is configured with `output: 'export'`.

Build the static frontend:
```bash
bun run build:static
# or: npm run build:static
```

This generates an `out/` directory with the static HTML/CSS/JS. Tauri loads this via `frontendDist: "../out"` in `tauri.conf.json`.

> **Note:** During development (`tauri dev`), Tauri loads `http://localhost:3000` (the Next.js dev server) instead of the static build. So you don't need to rebuild the frontend on every change during dev.

---

## 5. Run in development

```bash
bun run tauri:dev
# or: npm run tauri:dev
# or: bunx tauri dev
```

This will:
1. Start the Next.js dev server on port 3000 (`beforeDevCommand`)
2. Compile the Rust backend (`cargo build`)
3. Open a desktop window showing `http://localhost:3000`
4. Hot-reload both frontend (Next.js HMR) and backend (cargo watch) on changes

The first build takes 2-5 minutes (compiling all Rust dependencies). Subsequent builds are much faster.

### What you'll see
- The desktop window shows the Vision UI exactly as in the browser preview
- When you click **Connect**, the Rust backend:
  1. Loads the active server from SQLite
  2. Generates a sing-box JSON config
  3. Spawns `sing-box run -c config.json`
  4. sing-box creates a TUN interface and routes traffic through the VLESS server
- When you click **Disconnect**, the Rust backend kills the sing-box process

> **Admin privileges:** sing-box's TUN mode requires **root/admin** on macOS/Linux and **administrator** on Windows. The app will need to be run with elevated privileges, or you can configure Tauri to request them (see [Troubleshooting](#10-troubleshooting)).

---

## 6. Build the desktop app

Once everything works in dev, build the production app:

```bash
bun run tauri:build
# or: npm run tauri:build
# or: bunx tauri build
```

This will:
1. Build the Next.js frontend (`bun run build:static` → `out/`)
2. Compile the Rust backend in release mode (`cargo build --release`)
3. Bundle the sing-box binary as a resource
4. Package everything into a platform-specific installer

### Build targets by platform

| Platform | Output format(s) | Location |
|----------|-----------------|----------|
| **macOS** | `.app` + `.dmg` | `src-tauri/target/release/bundle/dmg/` |
| **Windows** | `.exe` (NSIS installer) + `.msi` | `src-tauri/target/release/bundle/nsis/` |
| **Linux** | `.deb` + `.AppImage` + `.rpm` | `src-tauri/target/release/bundle/deb/` etc. |

---

## 7. Where the app gets built

After `tauri build`, the distributable files are in:

```
src-tauri/target/release/
├── vision                    # the raw executable
├── bundle/
│   ├── dmg/
│   │   └── Vision_1.0.0_aarch64.dmg    # macOS installer
│   ├── nsis/
│   │   └── Vision_1.0.0_x64-setup.exe  # Windows installer
│   ├── deb/
│   │   └── vision_1.0.0_amd64.deb      # Linux Debian package
│   ├── appimage/
│   │   └── Vision_1.0.0_amd64.AppImage # Linux portable
│   └── rpm/
│       └── vision-1.0.0.x86_64.rpm     # Linux RPM package
```

The `.app` (macOS), `.dmg`, `.exe`, `.msi`, `.deb`, `.AppImage`, and `.rpm` are the files you distribute to users.

---

## 8. Code signing (macOS / Windows)

### macOS

To distribute outside your own machine, you **must** code-sign + notarize:

1. **Get an Apple Developer certificate** ($99/year from https://developer.apple.com/)

2. **Set environment variables:**
   ```bash
   export APPLE_CERTIFICATE_PATH="/path/to/DeveloperIDApplication.p12"
   export APPLE_CERTIFICATE_PASSWORD="your-password"
   export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (XXXXXXXXXX)"
   export APPLE_ID="your@email.com"
   export APPLE_PASSWORD="app-specific-password"  # from appleid.apple.com
   export APPLE_TEAM_ID="XXXXXXXXXX"
   ```

3. **Build with signing:**
   ```bash
   bunx tauri build
   ```
   Tauri automatically signs + notarizes when the env vars are set.

### Windows

1. **Get a code signing certificate** (OV or EV from DigiCert, Sectigo, etc.)

2. **Set environment variables:**
   ```powershell
   $env:TAURI_SIGNING_PRIVATE_KEY = "C:\path\to\cert.pfx"
   $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "your-password"
   ```

3. **Build:**
   ```powershell
   bunx tauri build
   ```

> Without signing, Windows shows "Unknown publisher" warnings and macOS blocks the app entirely (Gatekeeper).

---

## 9. Publishing your app

### Option A: GitHub Releases (free, simple)

1. Create a GitHub repo for your app
2. Push your code (make sure `src-tauri/sing-box/` binaries are in `.gitignore` — they're large)
3. Build for each platform (you need to build ON each platform, or use CI):
   - Build on macOS → produces `.dmg`
   - Build on Windows → produces `.exe`
   - Build on Linux → produces `.deb` / `.AppImage`
4. Create a GitHub Release and upload the installers as assets

### Option B: GitHub Actions (automated CI/CD)

Tauri has official GitHub Action templates. Create `.github/workflows/release.yml`:

```yaml
name: Release
on:
  push:
    tags: ['v*']

jobs:
  build:
    strategy:
      matrix:
        include:
          - platform: macos-latest
            args: '--target aarch64-apple-darwin'
          - platform: macos-latest
            args: '--target x86_64-apple-darwin'
          - platform: ubuntu-22.04
            args: ''
          - platform: windows-latest
            args: ''
    runs-on: ${{ matrix.platform }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - uses: oven-sh/setup-bun@v1
      - uses: dtolnay/rust-toolchain@stable
        with:
          targets: ${{ matrix.platform == 'macos-latest' && 'aarch64-apple-darwin,x86_64-apple-darwin' || '' }}
      - name: Install dependencies (Ubuntu)
        if: matrix.platform == 'ubuntu-22.04'
        run: |
          sudo apt update
          sudo apt install -y libwebkit2gtk-4.1-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
      - run: bun install
      - name: Download sing-box
        run: |
          # Download the sing-box binary for this platform and place it in src-tauri/sing-box/
          # See the GitHub Actions workflow in the sing-box releases for the exact URLs
      - uses: tauri-apps/tauri-action@v0
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          # macOS signing:
          APPLE_CERTIFICATE_PATH: ${{ secrets.APPLE_CERTIFICATE_PATH }}
          APPLE_CERTIFICATE_PASSWORD: ${{ secrets.APPLE_CERTIFICATE_PASSWORD }}
          APPLE_SIGNING_IDENTITY: ${{ secrets.APPLE_SIGNING_IDENTITY }}
          APPLE_ID: ${{ secrets.APPLE_ID }}
          APPLE_PASSWORD: ${{ secrets.APPLE_PASSWORD }}
          APPLE_TEAM_ID: ${{ secrets.APPLE_TEAM_ID }}
          # Windows signing:
          TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}
        with:
          tagName: ${{ github.ref_name }}
          releaseName: 'Vision ${{ github.ref_name }}'
          releaseDraft: true
          prerelease: false
          args: ${{ matrix.args }}
```

This builds for all platforms automatically when you push a `v1.0.0` tag.

### Option C: App stores

- **Mac App Store**: Tauri supports MAS builds — see https://v2.tauri.app/distribute/macos-app-store/
- **Microsoft Store**: Package as `.msix` — see https://v2.tauri.app/distribute/windows-msi/
- **Snap / Flatpak** (Linux): Build `.snap` or `.flatpak` from the AppImage

### Option D: Your own website

Upload the installers to any static host (Netlify, Vercel, S3, GitHub Pages) and link to them. Use Tauri's **updater** plugin for auto-updates:

```bash
bun add @tauri-apps/plugin-updater
```

See https://v2.tauri.app/plugin/updater/ for setup.

---

## 10. Troubleshooting

### "sing-box binary not found"
Make sure the sing-box binary is in `src-tauri/sing-box/` under its Tauri sidecar name (`sing-box-<target-triple>[.exe]`, e.g. `sing-box-x86_64-pc-windows-msvc.exe`). Release builds bundle it via `bundle.externalBin`; CI downloads the pinned version automatically. For `tauri dev`, a plain `sing-box.exe`/`sing-box` in the same folder (or on your `PATH`) also works.

### "Permission denied" / "Operation not permitted" on connect
sing-box's TUN mode requires admin privileges. Either:
- Run the app as administrator/root
- Or configure Tauri to request elevation (macOS: add to `Info.plist`; Windows: use `tauri.conf.json` `windows` → `requireAdministrator`)

### macOS: "sing-box is damaged and can't be opened"
This is Gatekeeper quarantine. Run:
```bash
xattr -cr /Applications/Vision.app
# or for the raw binary:
xattr -cr src-tauri/sing-box/sing-box-aarch64-apple-darwin
```

### Windows: "Windows protected your PC"
This is SmartScreen for unsigned apps. Click "More info" → "Run anyway". To avoid this, code-sign the app (see [Code signing](#8-code-signing-macos--windows)).

### Linux: blank window / WebView2 issues
Make sure `libwebkit2gtk-4.1` is installed:
```bash
sudo apt install libwebkit2gtk-4.1-0
```

### Build errors with rusqlite
`rusqlite` with the `bundled` feature compiles SQLite from C source, which requires a C compiler. Make sure `gcc` (Linux), `clang` (macOS), or MSVC (Windows) is installed.

### The app connects but there's no internet
1. Check the sing-box logs (printed to stderr in dev)
2. Verify your VLESS server details are correct (UUID, address, port, SNI)
3. Try a different routing mode in Settings (Global vs Bypass LAN)
4. Make sure the server supports the flow you specified (`xtls-rprx-vision` requires TLS + Reality or XTLS)

### Next.js static export issues
The `output: 'export'` mode in `next.config.ts` disables server-side features. If you see errors about API routes during `build:static`, they're expected — the API routes are only used in browser-preview mode. In the Tauri desktop app, all data goes through Rust commands.

---

## Project structure

```
vision/
├── src/                          # Next.js frontend
│   ├── app/                      # App Router pages
│   ├── components/vision/        # Vision UI components
│   ├── lib/
│   │   ├── tauri-bridge.ts       # Frontend → Rust bridge (invoke + fallback)
│   │   ├── store.ts              # Zustand store
│   │   └── i18n.ts               # RU/EN translations
│   └── app/api/                  # HTTP API (browser-preview fallback only)
│
├── src-tauri/                    # Rust backend
│   ├── Cargo.toml                # Rust dependencies
│   ├── tauri.conf.json           # Tauri config (window, bundle, etc.)
│   ├── build.rs                  # Tauri build script
│   ├── capabilities/
│   │   └── default.json          # Tauri permissions
│   ├── sing-box/                 # sing-box binaries (you download these)
│   │   ├── sing-box              # Linux
│   │   ├── sing-box.exe          # Windows
│   │   └── sing-box-macos        # macOS
│   └── src/
│       ├── main.rs               # Entry point — registers Tauri commands
│       ├── vpn.rs                # sing-box process lifecycle
│       ├── config.rs             # VLESS → sing-box JSON config generator
│       └── storage.rs            # SQLite storage (servers, sessions)
│
├── package.json                  # npm scripts (dev, tauri:dev, tauri:build)
├── next.config.ts                # Next.js config (static export for Tauri)
└── BUILD.md                      # This file
```

---

## How it works (architecture)

```
┌─────────────────────────────────────────────────┐
│                  Tauri Window                     │
│  ┌─────────────────────────────────────────────┐ │
│  │         Next.js Frontend (WebView)          │ │
│  │  React UI · Dock · Connect · Servers · ...  │ │
│  │                    │                        │ │
│  │     tauri-bridge.ts (invoke / fetch)        │ │
│  └────────────────────┼────────────────────────┘ │
│                       │ IPC (Tauri invoke)        │
│  ┌────────────────────┼────────────────────────┐ │
│  │              Rust Backend                    │ │
│  │  main.rs → Tauri commands                    │ │
│  │     ├── vpn.rs     (spawn/kill sing-box)     │ │
│  │     ├── config.rs  (generate sing-box JSON)  │ │
│  │     └── storage.rs (SQLite: servers/sessions)│ │
│  └────────────────────┼────────────────────────┘ │
│                       │ child process             │
│  ┌────────────────────┼────────────────────────┐ │
│  │           sing-box binary                    │ │
│  │  TUN interface · VLESS protocol · DNS · route│ │
│  └─────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────┘
```

1. **Frontend** calls `vpnConnect(serverId)` from `tauri-bridge.ts`
2. **Bridge** detects Tauri → calls `invoke('vpn_connect', { serverId })`
3. **Rust** loads the server from SQLite, generates a sing-box JSON config, spawns `sing-box run -c config.json`
4. **sing-box** creates a TUN interface, establishes the VLESS tunnel, routes all traffic through the proxy
5. On disconnect, **Rust** kills the sing-box process, closing the tunnel

In **browser preview** mode (no Tauri), the bridge falls back to the HTTP API routes, which simulate the connection for demo purposes.

---

## Quick start (TL;DR)

```bash
# 1. Install deps
bun install

# 2. Download sing-box → put in src-tauri/sing-box/
#    (see section 2 above)

# 3. Run in dev
bun run tauri:dev

# 4. Build for production
bun run tauri:build

# 5. Find your installer in src-tauri/target/release/bundle/
```

---

## Building for Android (APK & Google Play AAB)

Vision uses Tauri v2 Mobile with a native Kotlin `VisionVpnService` (`VpnService` + `hev-socks5-tunnel.aar` + `libsingbox.so`) in `src-tauri/android-overlay/`.

### Prerequisites
- Java 17 (Temurin)
- Android SDK + NDK 27 (`ANDROID_HOME`, `NDK_HOME`)
- Rust Android targets: `rustup target add aarch64-linux-android armv7-linux-androideabi`

### Steps
```bash
# 1. Initialize Tauri Android scaffold and apply Vision's VpnService overlay (minSdk 29 / Android 10+, ProGuard keep rules)
bunx tauri android init --ci --skip-targets-install
node scripts/setup-android.mjs

# 2. Download hev-socks5-tunnel.aar (2.21.0) into:
#    src-tauri/gen/android/app/libs/hev-socks5-tunnel.aar
#    and sing-box 1.14.8 android binaries into:
#    src-tauri/gen/android/app/src/main/jniLibs/arm64-v8a/libsingbox.so
#    src-tauri/gen/android/app/src/main/jniLibs/armeabi-v7a/libsingbox.so

# 3. Build universal APK + Play Store AAB
bunx tauri android build --ci --apk --aab --target aarch64 --target armv7
```

To sign release builds in GitHub Actions with your own Google Play upload keystore, add these repository secrets in **Settings → Secrets and variables → Actions**:
- `ANDROID_KEYSTORE_BASE64` — base64-encoded `.jks` keystore file
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

---

Built with ❤️ by @shur1v
