// scripts/setup-android.mjs
// Applies Vision's Android VpnService Kotlin plugin, Vision launcher icons,
// dark Android 12+ splash screen (removing Tauri's default white splash & logo),
// Gradle packaging rules (minSdk >= 29 + R8 keep rules), and AndroidManifest
// permissions onto the generated `src-tauri/gen/android` project.
// Run immediately after `bunx tauri android init --ci`.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const androidDir = join(root, 'src-tauri', 'gen', 'android')
const appDir = join(androidDir, 'app')
const resDir = join(appDir, 'src', 'main', 'res')
const overlayDir = join(root, 'src-tauri', 'android-overlay')
const iconsSrcDir = join(root, 'src-tauri', 'icons', 'android')

if (!existsSync(appDir)) {
  console.error('[setup-android] src-tauri/gen/android/app does not exist. Run `tauri android init` first.')
  process.exit(1)
}

function copyTree(src, dst) {
  mkdirSync(dst, { recursive: true })
  for (const entry of readdirSync(src)) {
    const s = join(src, entry)
    const d = join(dst, entry)
    if (statSync(s).isDirectory()) {
      copyTree(s, d)
    } else {
      copyFileSync(s, d)
    }
  }
}

// 1. Copy Kotlin VPN plugin + VpnService into app package
const ktDest = join(appDir, 'src', 'main', 'java', 'com', 'vision', 'vpn')
mkdirSync(ktDest, { recursive: true })
for (const file of ['VisionVpnPlugin.kt', 'VisionVpnService.kt']) {
  copyFileSync(join(overlayDir, file), join(ktDest, file))
  console.log(`[setup-android] Copied ${file}`)
}

// 2. Replace ALL Tauri default Android icons with Vision icons (dark #0D0D0F + Vision eye)
if (existsSync(iconsSrcDir)) {
  // Remove any Tauri-generated default vector launcher icons that could override mipmaps
  for (const dirName of ['drawable', 'drawable-v24', 'drawable-anydpi-v24']) {
    for (const fileName of ['ic_launcher_foreground.xml', 'ic_launcher_background.xml']) {
      const target = join(resDir, dirName, fileName)
      if (existsSync(target)) {
        rmSync(target, { force: true })
        console.log(`[setup-android] Removed Tauri default ${dirName}/${fileName}`)
      }
    }
  }

  copyTree(iconsSrcDir, resDir)

  // Ensure both ic_launcher.xml and ic_launcher_round.xml exist for adaptive icons
  const adaptiveXml = join(resDir, 'mipmap-anydpi-v26', 'ic_launcher.xml')
  const adaptiveRoundXml = join(resDir, 'mipmap-anydpi-v26', 'ic_launcher_round.xml')
  if (existsSync(adaptiveXml)) {
    copyFileSync(adaptiveXml, adaptiveRoundXml)
  }

  // Ensure launcher background is Vision dark (#0D0D0F), never white
  const bgXml = join(resDir, 'values', 'ic_launcher_background.xml')
  mkdirSync(join(resDir, 'values'), { recursive: true })
  writeFileSync(
    bgXml,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <color name="ic_launcher_background">#0D0D0F</color>\n</resources>\n`,
    'utf8',
  )
  console.log('[setup-android] Synced Vision Android launcher icons (#0D0D0F)')
}

// 2b. Add crisp monochrome Vision eye vector for Android VPN foreground notification
const drawableDir = join(resDir, 'drawable')
mkdirSync(drawableDir, { recursive: true })
writeFileSync(
  join(drawableDir, 'ic_vpn_notification.xml'),
  `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="131.11"
    android:viewportHeight="78.83"
    android:tint="#FFFFFF">
    <path
        android:fillColor="#FFFFFF"
        android:fillType="evenOdd"
        android:pathData="M85.7,73.44c21.35,-9.27 45.41,-27.85 45.41,-34.03 0,-5.63 -23.58,-24.12 -44.76,-33.64 -5.98,-3.66 -13.02,-5.77 -20.55,-5.77h-0.5c-7.53,0 -14.56,2.11 -20.55,5.77C23.58,15.29 0,33.78 0,39.41c0,6.18 24.07,24.76 45.41,34.03 5.84,3.42 12.64,5.38 19.89,5.38h0.5c7.26,0 14.05,-1.96 19.89,-5.38zM65.55,19.06a20.35,20.35 0,1 1,0 40.7 20.35,20.35 0,1 1,0 -40.7z" />
</vector>
`,
  'utf8',
)
console.log('[setup-android] Created drawable/ic_vpn_notification.xml')

// 2c. Patch Android launch theme & Android 12+ splash screen (dark #0D0D0F + Vision icon, no white flash)
const manifestPath = join(appDir, 'src', 'main', 'AndroidManifest.xml')
let manifest = readFileSync(manifestPath, 'utf8')

const themeMatch = manifest.match(/android:theme="@style\/([^"]+)"/)
const appThemeName = themeMatch ? themeMatch[1] : 'Theme.vision'
console.log(`[setup-android] Detected Android theme: ${appThemeName}`)

const patchThemeFile = (filePath) => {
  if (!existsSync(filePath)) return
  let xml = readFileSync(filePath, 'utf8')
  xml = xml.replace(
    /<item name="android:windowBackground">[^<]*<\/item>/g,
    '<item name="android:windowBackground">#0D0D0F</item>',
  )
  xml = xml.replace(
    /<item name="windowSplashScreenBackground">[^<]*<\/item>/g,
    '<item name="windowSplashScreenBackground">#0D0D0F</item>',
  )
  xml = xml.replace(
    /<item name="android:windowSplashScreenBackground">[^<]*<\/item>/g,
    '<item name="android:windowSplashScreenBackground">#0D0D0F</item>',
  )
  xml = xml.replace(/@drawable\/ic_launcher_foreground/g, '@mipmap/ic_launcher_foreground')
  if (!xml.includes('android:windowBackground')) {
    xml = xml.replace(
      /(<style[^>]*>)/g,
      '$1\n        <item name="android:windowBackground">#0D0D0F</item>',
    )
  }
  writeFileSync(filePath, xml, 'utf8')
  console.log(`[setup-android] Patched theme file ${filePath}`)
}

for (const rel of [
  join('values', 'themes.xml'),
  join('values-night', 'themes.xml'),
  join('values', 'styles.xml'),
  join('values-night', 'styles.xml'),
]) {
  patchThemeFile(join(resDir, rel))
}

// Create values-v31/themes.xml so Android 12+ system splash screen uses dark #0D0D0F + Vision icon
// Read exact parent theme from generated values/themes.xml so resource linking always succeeds.
const baseThemesPath = join(resDir, 'values', 'themes.xml')
let parentTheme = 'Theme.AppCompat.DayNight.NoActionBar'
if (existsSync(baseThemesPath)) {
  const baseXml = readFileSync(baseThemesPath, 'utf8')
  const parentMatch = baseXml.match(/<style[^>]*\bparent="([^"]+)"/)
  if (parentMatch) parentTheme = parentMatch[1]
}
const v31Dir = join(resDir, 'values-v31')
mkdirSync(v31Dir, { recursive: true })
writeFileSync(
  join(v31Dir, 'themes.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="${appThemeName}" parent="${parentTheme}">
        <item name="android:windowBackground">#0D0D0F</item>
        <item name="android:statusBarColor">#0D0D0F</item>
        <item name="android:navigationBarColor">#0D0D0F</item>
        <item name="android:windowSplashScreenBackground">#0D0D0F</item>
        <item name="android:windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>
        <item name="android:windowSplashScreenIconBackgroundColor">#0D0D0F</item>
    </style>
</resources>
`,
  'utf8',
)
console.log(`[setup-android] Created values-v31/themes.xml (theme=${appThemeName}, parent=${parentTheme})`)

// 3. Patch app/build.gradle.kts: minSdk >= 29 (required by hev-socks5-tunnel.aar),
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

// 3b. Ensure R8 / ProGuard never strips or renames VisionVpnPlugin or hev.htproxy JNI bindings.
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

// 4. Patch AndroidManifest.xml with VPN permissions and VisionVpnService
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

if (!manifest.includes('android:scheme="vision"')) {
  const schemes = [
    'vision',
    'happ',
    'v2rayng',
    'sub',
    'vless',
    'vmess',
    'trojan',
    'ss',
    'hysteria2',
    'hy2',
    'tuic',
    'wireguard',
  ]
  const dataLines = schemes
    .map((s) => `                <data android:scheme="${s}" />`)
    .join('\n')
  const deepLinkFilter = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
${dataLines}
            </intent-filter>
        </activity>`
  manifest = manifest.replace('</activity>', deepLinkFilter)
  console.log('[setup-android] Added URL scheme deep-link intent filters (vision://, happ://, vless://, ...)')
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
