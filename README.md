<div align="center">

<img src="public/logo/vision_logo.svg" alt="Vision VPN Logo" width="160">

# Vision VPN

**A fast, modern, multi-core VPN client for Windows, macOS, Linux, and Android — powered by sing-box, Xray-core, and Mihomo.**

[![Latest release](https://img.shields.io/github/v/release/shuriv/visionrust?label=release&color=ff6333)](https://github.com/shuriv/visionrust/releases/latest)
[![CI](https://github.com/shuriv/visionrust/actions/workflows/ci.yml/badge.svg)](https://github.com/shuriv/visionrust/actions/workflows/ci.yml)
[![Release builds](https://github.com/shuriv/visionrust/actions/workflows/release.yml/badge.svg)](https://github.com/shuriv/visionrust/actions/workflows/release.yml)
[![Downloads](https://img.shields.io/github/downloads/shuriv/visionrust/total?color=22c55e)](https://github.com/shuriv/visionrust/releases)
[![sing-box](https://img.shields.io/badge/sing--box-1.14.8-ff6333)](https://github.com/SagerNet/sing-box/releases/tag/v1.14.8)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

`Tauri v2 (Rust)` · `sing-box / Xray-core / Mihomo` · `React 19 + Next.js` · `SQLite` · `Android VpnService`

</div>

<p align="center">
  <img src="docs/screenshot.png" alt="Vision VPN — Connect screen" width="900">
</p>

---

## Downloads

| Platform | Package | Status |
| :--- | :--- | :--- |
| <img src="docs/icons/windows.svg" alt="Windows" width="18" align="absmiddle">&nbsp; **Windows (x64)** | `*_x64-setup.exe` (NSIS) · `*_x64_en-US.msi` | Ready on [Releases](https://github.com/shuriv/visionrust/releases/latest) |
| <img src="docs/icons/apple.svg" alt="macOS" width="18" align="absmiddle">&nbsp; **macOS (Apple Silicon & Intel)** | `*_aarch64.dmg` · `*_x64.dmg` | Ready on [Releases](https://github.com/shuriv/visionrust/releases/latest) |
| <img src="docs/icons/linux.svg" alt="Linux" width="18" align="absmiddle">&nbsp; **Linux (x64)** | `.deb` · `.AppImage` · `.rpm` | Ready on [Releases](https://github.com/shuriv/visionrust/releases/latest) |
| <img src="docs/icons/android.svg" alt="Android" width="18" align="absmiddle">&nbsp; **Android 10+ (arm64 / armv7)** | `Vision-*-android-universal.apk` · `.aab` (Play Store) | Ready on [Releases](https://github.com/shuriv/visionrust/releases/latest) |
| <img src="docs/icons/ios.svg" alt="iOS" width="18" align="absmiddle">&nbsp; **iOS** | Requires Apple Developer `NEPacketTunnelProvider` entitlement | See [iOS notes](#ios-status) |

> **First launch notes:**
> - **No admin needed by default:** Vision defaults to **System Proxy** mode (`127.0.0.1:2080`), which works immediately without Administrator/root rights. Switch to **TUN Mode** in Settings (or the Connect screen pill) for full-device UDP/game tunneling.
> - **Unsigned desktop builds:** Windows SmartScreen may show a warning (*More info → Run anyway*). On macOS, right-click `Vision.app` → *Open*, or run `xattr -cr /Applications/Vision.app`.

---

## Highlights & Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3><img src="docs/icons/shield.svg" width="20" align="absmiddle">&nbsp; 7 Modern Protocols</h3>
      Full native support for <strong>VLESS</strong> (TLS, REALITY, XTLS-Vision), <strong>VMess</strong>, <strong>Shadowsocks</strong> (incl. SIP002 plugins & SS2022), <strong>Trojan</strong>, <strong>Hysteria2</strong> (obfs & port-hopping), <strong>TUIC v5</strong>, and <strong>WireGuard</strong> endpoints.
    </td>
    <td width="50%" valign="top">
      <h3><img src="docs/icons/zap.svg" width="20" align="absmiddle">&nbsp; Auto-Switch Fastest Server</h3>
      Parallel latency testing across all nodes, one-click <strong>Fastest</strong> connect, and an optional background watchdog that automatically fails over or switches when a significantly faster node is found (with anti-flap hysteresis).
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3><img src="docs/icons/tray.svg" width="20" align="absmiddle">&nbsp; System Tray & Native Autostart</h3>
      Minimize to tray on window close, start minimized, launch at OS startup, single-instance focus restore, GPU shader auto-pause when hidden, and a rich tray menu to toggle VPN, switch servers, routing, or connection mode.
    </td>
    <td width="50%" valign="top">
      <h3><img src="docs/icons/route.svg" width="20" align="absmiddle">&nbsp; Smart Routing & Ad-Block</h3>
      <strong>Bypass LAN</strong>, <strong>Bypass RU</strong> (RU sites & IPs direct), <strong>Bypass CN</strong>, <strong>Global</strong>, one-click <strong>Ad & Tracker Blocking</strong> (<code>geosite-category-ads-all</code>), IPv6 leak toggle, DoH DNS presets, and custom bypass/proxy domain & CIDR rules.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3><img src="docs/icons/activity.svg" width="20" align="absmiddle">&nbsp; Real-Time Traffic & IP Check</h3>
      Wired directly to sing-box's <strong>Clash API</strong> for live download/upload speeds, real session byte accounting in SQLite, interactive traffic charts, live filterable sing-box logs, and one-click external Exit IP + country check.
    </td>
    <td width="50%" valign="top">
      <h3><img src="docs/icons/qr.svg" width="20" align="absmiddle">&nbsp; Subscriptions, Bulk Import & QR Share</h3>
      Unified smart import bar (single URI, multi-line paste, base64 lists, Xray JSON, or subscription URLs). Parses <code>subscription-userinfo</code> & <code>profile-title</code> headers for traffic quota bars & expiry dates, plus inline QR code sharing & sing-box JSON preview.
    </td>
  </tr>
</table>

---

## Protocol & Transport Matrix

| Protocol | TCP | WS | gRPC | HTTP/2 | HTTPUpgrade | Special Features |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **VLESS** | ✅ | ✅ | ✅ | ✅ | ✅ | TLS, REALITY (`pbk`/`sid`), `xtls-rprx-vision`, uTLS, ALPN |
| **VMess** | ✅ | ✅ | ✅ | ✅ | ✅ | AEAD / auto security, TLS, uTLS |
| **Trojan** | ✅ | ✅ | ✅ | ✅ | ✅ | TLS, uTLS, ALPN |
| **Shadowsocks** | ✅ | — | — | — | — | SIP002, plain, legacy base64, SS2022, `obfs-local`/`v2ray-plugin` |
| **Hysteria2** | QUIC | — | — | — | — | Salamander obfs, bandwidth caps, port-hopping ranges |
| **TUIC v5** | QUIC | — | — | — | — | BBR / Cubic / New Reno, native & QUIC UDP relay, ALPN `h3` |
| **WireGuard** | UDP | — | — | — | — | Native sing-box 1.12+ `endpoints`, PSK, Cloudflare WARP `reserved` bytes |

> Unsupported Xray-only transports (`xhttp`, `splithttp`, `kcp`) are explicitly rejected with a clear explanation instead of being silently mistranslated.

---

## Architecture

<p align="center">
  <img src="docs/architecture.svg" alt="Vision VPN v2.0 Architecture" width="960">
</p>

1. **Frontend (React 19 + Next.js static export)** communicates with the Rust core over Tauri v2 IPC commands & real-time events (`vpn-status-changed`, `vpn-traffic`, `vpn-auto-switched`, `singbox-log`).
2. **Rust Core (`src-tauri/src/`)** manages SQLite storage (`servers`, `subscriptions`, `configs`, `sessions`, `app_settings`), 7-protocol URI parsing/export, sing-box 1.14 config generation, parallel async latency testing, Auto-Switch watchdog, system tray, and native autostart.
3. **Desktop Runtime** validates generated JSON with `sing-box check`, spawns the bundled `sing-box` sidecar, confirms startup via the authenticated Clash API `/version` endpoint, streams real-time `/traffic` telemetry, and guarantees clean teardown + OS proxy restoration on disconnect, crash, or quit.
4. **Android Runtime** uses a native Kotlin `VisionVpnPlugin` + `VisionVpnService` foreground service (`VpnService.Builder` with `addDisallowedApplication` loop prevention), piping TUN packets through `hev-socks5-tunnel` into the bundled `libsingbox.so` (`arm64-v8a` & `armeabi-v7a`).

---

## Quick Start (Development)

Prerequisites: [Bun](https://bun.sh) (or Node 20+), [Rust](https://rustup.rs), and [Tauri v2 prerequisites](https://tauri.app/start/prerequisites/).

```bash
git clone https://github.com/shuriv/visionrust.git
cd visionrust
bun install
```

Download **sing-box 1.14.8** from [SagerNet/sing-box releases](https://github.com/SagerNet/sing-box/releases/tag/v1.14.8) and place the binary in `src-tauri/sing-box/`:

| Platform | Sidecar filename |
| :--- | :--- |
| <img src="docs/icons/windows.svg" width="14" align="absmiddle"> Windows x64 | `sing-box-x86_64-pc-windows-msvc.exe` |
| <img src="docs/icons/apple.svg" width="14" align="absmiddle"> macOS Apple Silicon | `sing-box-aarch64-apple-darwin` |
| <img src="docs/icons/apple.svg" width="14" align="absmiddle"> macOS Intel | `sing-box-x86_64-apple-darwin` |
| <img src="docs/icons/linux.svg" width="14" align="absmiddle"> Linux x64 | `sing-box-x86_64-unknown-linux-gnu` |

```bash
bun run tauri:dev      # Run desktop app with HMR
bun run tauri:build    # Build production installers for current OS
bun run dev            # Browser UI preview (Next.js + Prisma dev DB)
bun run typecheck      # TypeScript check
bun run lint           # ESLint check
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests
```

See [BUILD.md](BUILD.md) for detailed Android build & signing instructions.

---

## iOS Status

On iOS, system-wide VPN tunnels require Apple's **`NEPacketTunnelProvider`** Network Extension (`com.apple.developer.networking.networkextension` entitlement) signed with a paid **Apple Developer Program** account ($99/year) and `Libbox.xcframework`. Because unsigned `.ipa` builds cannot legally create a VPN interface on non-jailbroken iOS devices, Vision intentionally does not ship a non-functional unsigned `.ipa`. The Rust library (`vision_lib`) is structured for `#[cfg(target_os = "ios")]` so you can attach a Swift `NEPacketTunnelProvider` extension in Xcode once you have an Apple Developer Team ID.

---

## Security & Privacy

- Credentials stay local in SQLite (`vision.db`); generated sing-box configs are written with `0600` permissions on Unix and **deleted on disconnect, crash, or quit**.
- Clash API binds strictly to `127.0.0.1` on an ephemeral port with a **random per-session Bearer secret**.
- Minimal Tauri capability surface (`core:default`), strict WebView CSP, parameterized SQLite queries, and 10 MiB cap on subscription downloads.
- Zero telemetry, zero analytics, zero third-party SDKs.

---

## Credits & License

- [sing-box](https://github.com/SagerNet/sing-box) — universal proxy core
- [hev-socks5-tunnel](https://github.com/heiher/hev-socks5-tunnel) — fast Android TUN-to-SOCKS5 engine
- [Tauri v2](https://tauri.app) — cross-platform Rust runtime
- [Next.js](https://nextjs.org) / React — frontend UI

[MIT License](LICENSE) © [@shur1v](https://github.com/shuriv)
