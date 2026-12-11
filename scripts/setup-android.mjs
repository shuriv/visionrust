// scripts/setup-android.mjs
// Applies Vision's Android VpnService Kotlin plugin, Gradle packaging rules,
// and AndroidManifest permissions onto the generated `src-tauri/gen/android` project.
// Run immediately after `bunx tauri android init --ci`.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const androidDir = join(root, 'src-tauri', 'gen', 'android')
const appDir = join(androidDir, 'app')
const overlayDir = join(root, 'src-tauri', 'android-overlay')

if (!existsSync(appDir)) {
  console.error('[setup-android] src-tauri/gen/android/app does not exist. Run `tauri android init` first.')
  process.exit(1)
}

// 1. Copy Kotlin VPN plugin + VpnService into app package
const ktDest = join(appDir, 'src', 'main', 'java', 'com', 'vision', 'vpn')
mkdirSync(ktDest, { recursive: true })
for (const file of ['VisionVpnPlugin.kt', 'VisionVpnService.kt']) {
  copyFileSync(join(overlayDir, file), join(ktDest, file))
  console.log(`[setup-android] Copied ${file}`)
}

// 2. Patch app/build.gradle.kts: minSdk >= 29 (required by hev-socks5-tunnel.aar),
//    depend on libs/hev-socks5-tunnel.aar, and extract jniLibs cleanly via Gradle packaging.
const gradlePath = join(appDir, 'build.gradle.kts')
let gradle = readFileSync(gradlePath, 'utf8')

gradle = gradle.replace(/minSdk\s*=\s*(\d+)/, (_, v) => `minSdk = ${Math.max(Number(v), 29)}`)

if (!gradle.includes('hev-socks5-tunnel.aar')) {
  gradle = gradle.replace(
    /dependencies\s*\{/,
    'dependencies {\n    implementation(files("libs/hev-socks5-tunnel.aar"))',
  )
}

if (!gradle.includes('useLegacyPackaging')) {
  if (/^\s*packaging\s*\{/m.test(gradle)) {
    gradle = gradle.replace(
      /^(\s*packaging\s*\{)/m,
      `$1\n        jniLibs {\n            useLegacyPackaging = true\n        }`,
    )
  } else {
    gradle = gradle.replace(
      /^android\s*\{/m,
      `android {
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }`,
    )
  }
}

writeFileSync(gradlePath, gradle, 'utf8')
console.log('[setup-android] Patched app/build.gradle.kts (minSdk >= 29, legacy jniLibs packaging)')

// 2b. Ensure R8 / ProGuard never strips or renames VisionVpnPlugin or hev.htproxy JNI bindings.
const proguardPath = join(appDir, 'proguard-rules.pro')
const existingProguard = existsSync(proguardPath) ? readFileSync(proguardPath, 'utf8') : ''
if (!existingProguard.includes('hev.htproxy')) {
  const keepRules = `
# Vision VPN plugin & hev-socks5-tunnel JNI bindings
-keep class com.vision.vpn.VisionVpnPlugin { *; }
-keep class com.vision.vpn.StartVpnArgs { *; }
-keep class com.vision.vpn.VisionVpnService { *; }
-keep class hev.htproxy.** { *; }
`
  writeFileSync(proguardPath, existingProguard + keepRules, 'utf8')
  console.log('[setup-android] Updated app/proguard-rules.pro')
}

// 3. Patch AndroidManifest.xml with VPN permissions and VisionVpnService
//    (note: jniLibs.useLegacyPackaging = true in Gradle sets extractNativeLibs automatically).
const manifestPath = join(appDir, 'src', 'main', 'AndroidManifest.xml')
let manifest = readFileSync(manifestPath, 'utf8')

const perms = [
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.POST_NOTIFICATIONS',
]
for (const perm of perms) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace(
      '<application',
      `    <uses-permission android:name="${perm}" />\n    <application`,
    )
  }
}

if (!manifest.includes('VisionVpnService')) {
  const serviceXml = `
        <service
            android:name=".VisionVpnService"
            android:permission="android.permission.BIND_VPN_SERVICE"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <intent-filter>
                <action android:name="android.net.VpnService" />
            </intent-filter>
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="vpn" />
        </service>
    </application>`
  manifest = manifest.replace('</application>', serviceXml)
}

writeFileSync(manifestPath, manifest, 'utf8')
console.log('[setup-android] Patched AndroidManifest.xml')
