<div align="center">

<img src="public/logo/vision_logo.svg" alt="Vision logo" width="180">

# Vision VPN

**A minimal, polished VLESS VPN client for Windows, macOS and Linux — powered by sing-box.**

[![Latest release](https://img.shields.io/github/v/release/shuriv/visionrust?label=release&color=blue)](https://github.com/shuriv/visionrust/releases/latest)
[![Release builds](https://github.com/shuriv/visionrust/actions/workflows/release.yml/badge.svg)](https://github.com/shuriv/visionrust/actions/workflows/release.yml)
[![Downloads](https://img.shields.io/github/downloads/shuriv/visionrust/total?color=brightgreen)](https://github.com/shuriv/visionrust/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![sing-box](https://img.shields.io/badge/sing--box-1.14.8-orange)](https://github.com/SagerNet/sing-box/releases/tag/v1.14.8)

Tauri (Rust) · sing-box sidecar · React + Next.js · SQLite

</div>

<p align="center">
  <img src="docs/screenshot.png" alt="Vision VPN — main screen" width="900">
</p>

## Features

- **Protocols:** VLESS, VMess, Shadowsocks, Trojan, Hysteria2 (incl. port-hopping ranges)
- **Transports & security:** TCP, WebSocket, gRPC, HTTP/2, HTTPUpgrade · TLS, REALITY, uTLS fingerprints, `allowInsecure`, ALPN
- **Import:** paste a single URI (`vless://`, `vmess://`, `ss://`, `trojan://`, `hy2://`) or import a whole subscription (base64 URI lists and Xray-core JSON). Re-importing a subscription *replaces* its previous servers instead of duplicating them, and keeps your active server selected.
- **Routing modes:** `Global`, `Bypass LAN` (default), `Bypass CN` (remote geoip/geosite rule-sets)
- **Honest connection state:** the config is validated with `sing-box check` and the bundled sing-box version is verified *before* connecting. If sing-box exits unexpectedly, Vision detects it, closes the session, deletes the credential-bearing config and tells you why — it never displays a fake "connected".
- **DNS done right:** OS DNS (port 53) is hijacked into sing-box's own resolver (`dns.final` over DoH through the proxy), so DNS doesn't leak around the tunnel.
- **Live sing-box log stream** in the UI, plus a persistent log file for diagnostics.
- **Session history** with durations and per-period statistics.
- **RU / EN** interface, light & dark themes.

## Downloads

| Platform | Installer |
| :-- | :-- |
| <img src="docs/icons/windows.svg" alt="Windows" width="18"> **Windows** | `*_x64-setup.exe` (NSIS) or `*_x64_en-US.msi` |
| <img src="docs/icons/apple.svg" alt="macOS" width="18"> **macOS** | `*_aarch64.dmg` (Apple Silicon) · `*_x64.dmg` (Intel) |
| <img src="docs/icons/linux.svg" alt="Linux" width="18"> **Linux** | `.deb` · `.AppImage` · `.rpm` |

Grab the latest build from [GitHub Releases](https://github.com/shuriv/visionrust/releases/latest).

> **Unsigned builds.** Vision is not code-signed yet, so first launch may warn:
> - **Windows SmartScreen:** *More info → Run anyway*
> - **macOS Gatekeeper:** right-click the app → *Open*, or run `xattr -cr /Applications/Vision.app`
>
> **Administrator rights for TUN.** Connecting creates a TUN interface, which requires Administrator on Windows and root on macOS/Linux. If you see an error in the log panel after pressing Connect, relaunch Vision elevated (`Run as administrator` / `sudo` where applicable).

## Quick start (development)

Prerequisites: [Bun](https://bun.sh) (or Node 20+), [Rust](https://rustup.rs), and a platform toolchain for Tauri (see the [Tauri prerequisites](https://tauri.app/start/prerequisites/)).

```bash
git clone https://github.com/shuriv/visionrust.git
cd visionrust
bun install
```

Download **sing-box 1.14.8** from [SagerNet/sing-box releases](https://github.com/SagerNet/sing-box/releases/tag/v1.14.8) and place the binary in `src-tauri/sing-box/` under the sidecar name for your platform:

| Platform | File name |
| :-- | :-- |
| Windows x64 | `sing-box-x86_64-pc-windows-msvc.exe` |
| macOS Apple Silicon | `sing-box-aarch64-apple-darwin` |
| macOS Intel | `sing-box-x86_64-apple-darwin` |
| Linux x64 | `sing-box-x86_64-unknown-linux-gnu` |

(In debug builds a plain `sing-box.exe` / `sing-box` in the same folder, or a `sing-box` on your `PATH`, also works. Release builds bundle the sidecar automatically — CI downloads it for you.)

```bash
bun run tauri:dev     # desktop app (Next.js dev server + Rust backend + window)
bun run dev           # browser preview with the simulated Prisma/SQLite backend
```

For the browser preview first run: `cp .env.example .env` (the desktop app doesn't use `.env` at all).

> **Windows tip:** if a tool misbehaves on a path containing non-ASCII characters (e.g. `Desktop\на сортировку\...`), move the checkout to an ASCII-only path. Vision's dev scripts already use webpack instead of Turbopack to dodge a known Turbopack panic on such paths.

## Architecture

<p align="center">
  <img src="docs/architecture.svg" alt="Vision architecture" width="900">
</p>

1. The UI calls Rust commands (`vpn_connect`, `list_servers`, …) over Tauri IPC; in a plain browser it falls back to Next.js API routes backed by Prisma/SQLite.
2. The generator turns a stored server into a sing-box JSON config (inbound TUN, DNS, routing rules, one proxy outbound) and **validates** it.
3. `vpn_connect` runs `sing-box version`, `sing-box check -c <config>`, spawns the bundled sidecar, and only then records a session.
4. A supervisor thread watches the process: unexpected exit → state cleanup, session close, config deletion, `vpn-status-changed` event to the UI. Closing the app window kills sing-box too — no orphaned TUN.

## Protocol & transport support

| | TCP | WS | gRPC | HTTP/2 | HTTPUpgrade |
| :--- | :---: | :---: | :---: | :---: | :---: |
| VLESS | ✅ | ✅ | ✅ | ✅ | ✅ |
| VMess | ✅ | ✅ | ✅ | ✅ | ✅ |
| Trojan | ✅ | ✅ | ✅ | ✅ | ✅ |
| Shadowsocks | ✅ (+ `obfs-local`/`v2ray-plugin`) | — | — | — | — |
| Hysteria2 | ✅ (obfs, bandwidth, port hopping) | | | | |

**Not supported (rejected with an explanation instead of silently mistranslated):**
Xray **XHTTP** / `splithttp` and **KCP/QUIC** transports — sing-box has no wire-compatible equivalent. Pick a server variant with TCP/WS/gRPC transport.

## Security notes

- Server credentials live in the app-data SQLite database (`vision.db`); the temporary sing-box config (also containing credentials) is written with `0600` permissions on Unix and **deleted on disconnect, on unexpected exit, and on app quit**.
- The webview runs under a strict CSP (`'self'` + IPC/localhost only) and the Tauri capability surface is minimal (`core:default` — no shell/fs/dialog access from JS). The sing-box process is spawned by trusted Rust code only.
- Subscription fetching warns on plain-HTTP URLs (credentials in transit), caps payloads at 10 MiB, and never logs payload contents.
- SQL is fully parameterized; schema evolves additively (new columns are added in place, old databases keep working).

Known limitations, by design or by upstream:

- **Kill-switch:** `strict_route` prevents direct fallback *while sing-box is alive*; if the process dies, Vision detects and reports it within a fraction of a second, but OS-level traffic blocking after a hard crash is not enforced.
- **Hysteria2 `pinSHA256`:** stored and parsed, but sing-box gained hex certificate pinning (`tls.certificate_sha256`) only in 1.15 — with the bundled 1.14.8 the pin cannot be enforced (Vision logs a warning). Prefer publicly trusted certificates.
- **Traffic counters:** sessions record real durations; per-session byte counters are not wired to the sing-box Clash API yet (shown as 0).
- Builds are **unsigned** (see Downloads).

## Troubleshooting

| Symptom | Fix |
| :--- | :--- |
| "failed to create TUN" / permission errors in logs | Launch Vision as Administrator (Windows) / root (macOS, Linux). |
| `sing-box binary not found` | Dev: place the binary as described in Quick start. Release builds bundle it — reinstall from Releases. |
| App says sing-box exited right after connecting | Open the log panel: usually unreachable server, wrong credentials/transport, or missing TUN privileges. |
| Browser preview: `500` on `/api/servers` | Copy `.env.example` to `.env` and make sure `db/custom.db` exists (`bunx prisma db push` creates it). |
| Where are logs / data? | DB & configs: `%APPDATA%\com.vision.vpn\` (Windows), `~/Library/Application Support/com.vision.vpn/` (macOS), `~/.config/com.vision.vpn/` (Linux). Log file `vision.log` is in the OS app-log dir reported by the in-app log panel. |

## Development

```bash
bun run dev          # browser preview (Next.js API + Prisma demo backend)
bun run tauri:dev    # desktop app in development
bun run build:static # static-export frontend build (out/)
bunx tauri build     # production installers for the current platform
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests (parsers, generator, Xray import)
```

The Rust test suite covers URI parsing for all five protocols (incl. SIP002 SS plugins, VMess base64 variants, Hy2 port ranges), config-generation validation, DNS tag uniqueness, `bypass-cn` rule-sets and Xray-JSON subscriptions. With `VISION_DUMP_CONFIGS=/tmp/cfgs` set, `cargo test dump_sample_configs` also writes sample generated configs that can be verified with `sing-box check`.

### Releases

Pushing a `v*` tag (e.g. `v1.0.0`) triggers [.github/workflows/release.yml](.github/workflows/release.yml): a four-job matrix (Windows x64, macOS arm64 + x64, Linux x64) downloads the pinned sing-box, bundles it as a Tauri `externalBin` sidecar, builds installers and publishes a GitHub Release. A manual *Run workflow* dispatch builds the same matrix and uploads raw artifacts without publishing — use it to smoke-test fixes before tagging. Bump `SING_BOX_VERSION` in the workflow (and the badge above) deliberately; Vision requires sing-box ≥ 1.12.

## Credits

- [sing-box](https://github.com/SagerNet/sing-box) — the VPN core (bundled sidecar, pinned per release)
- [Tauri](https://tauri.app) — desktop shell, Rust backend
- [Next.js](https://nextjs.org) / React — interface

## License

[MIT](LICENSE) © shuriv
