// electron-builder config for the lifeGLANCE desktop app (docs/desktop-app.md,
// "Packaging"). After lastGLANCE's electron-builder.config.cjs, itself
// dayGLANCE's, whose lessons are kept in the comments below.
//
// Signing is driven by the environment:
//
//   Developer ID (release-desktop.yml, or locally with these set):
//     CSC_LINK, CSC_KEY_PASSWORD      the Developer ID Application .p12
//     APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID  for notarization
//   With no CSC_LINK, macOS builds are ad-hoc signed by the afterPack hook (an
//   "unidentified developer" prompt instead of a hard "damaged" block).
//
//   Mac App Store (npm run build:electron:mas, built on a Mac and uploaded with
//   Transporter; docs/desktop-app.md, "The Mac App Store build"): the "Apple
//   Distribution" (or "3rd Party Mac Developer Application") and "Mac Installer
//   Distribution" certificates in the login keychain, and the provisioning
//   profile at electron/lifeglance.mas.provisionprofile (git-ignored) or
//   wherever MAC_PROVISIONING_PROFILE points.

const { existsSync, readdirSync, readFileSync } = require('node:fs')
const path = require('node:path')

// The shipped languages, read from where i18n loads them, so a new locale
// reaches the macOS bundle with nothing else to remember.
const SHIPPED_LANGUAGES = readdirSync(path.join(__dirname, 'src', 'locales'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort()

// Apple's spelling where it differs from ours (CFBundleLocalizations only), as
// the iOS project's knownRegions has them.
const APPLE_LANGUAGE_IDS = { 'zh-CN': 'zh-Hans', 'zh-TW': 'zh-Hant' }

const hasCert = Boolean(process.env.CSC_LINK)
// The MAS script is the only thing that sets LIFEGLANCE_APP_ID, so it marks a
// MAS build. Such a build signs from the keychain (no CSC_LINK) and must never
// inherit the ad-hoc `identity: null` below, which would skip signing.
const isMasBuild = process.env.LIFEGLANCE_APP_ID === 'com.lifeglance'

// The in-app updater's library and everything it loads, by package name:
// electron-updater, then each of its dependencies, found the way Node's
// require finds them (its own node_modules first, then the ones above). The
// package ships no node_modules otherwise (see files), so each of these is
// let back in by name; a dependency a later version gains is picked up here
// rather than missing from the installed app.
//
// By name, under node_modules/, and not by the folder npm installed it in:
// electron-builder lays the production dependencies out afresh, and a copy
// npm nested under electron-updater (its own semver, sax and
// builder-util-runtime) lands at the top of the app's node_modules when
// nothing else there claims the name (seen in a Linux package, 26.18). One
// still nested in the output is inside electron-updater's own folder, which
// is let in whole. builderConfig.test.js holds this to what the updater
// loads.
function updaterPackages(root = __dirname) {
  const found = new Set()
  const names = new Set()
  const resolve = (from, name) => {
    for (let dir = from; ; dir = path.dirname(dir)) {
      const candidate = path.join(dir, 'node_modules', name)
      if (existsSync(path.join(candidate, 'package.json'))) return candidate
      if (dir === root || path.dirname(dir) === dir) return null
    }
  }
  const walk = (dir) => {
    if (found.has(dir)) return
    found.add(dir)
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf-8'))
    names.add(pkg.name)
    for (const name of Object.keys(pkg.dependencies || {})) {
      const dep = resolve(dir, name)
      if (!dep) throw new Error(`electron-updater needs ${name}, which is not installed: run npm ci`)
      walk(dep)
    }
  }
  const start = resolve(root, 'electron-updater')
  if (!start) throw new Error('electron-updater is not installed: run npm ci')
  walk(start)
  return [...names].sort()
}

// CFBundleVersion for App Store uploads, which must strictly increase:
// YYYYMMDD.HHMM from the build time (BUILD_NUMBER overrides). The marketing
// version stays package.json's. Set on MAS builds only.
function masBuildVersion() {
  if (process.env.BUILD_NUMBER) return process.env.BUILD_NUMBER
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}.${p(d.getHours())}${p(d.getMinutes())}`
}

/** @type {import('electron-builder').Configuration} */
module.exports = {
  // com.lifeglance.app matches Android. The MAS build switches to
  // com.lifeglance, the iOS bundle id, for Universal Purchase. appId is global
  // (there is no per-target override), hence the environment switch.
  appId: process.env.LIFEGLANCE_APP_ID || 'com.lifeglance.app',
  ...(isMasBuild ? { buildVersion: masBuildVersion() } : {}),
  productName: 'lifeGLANCE',
  copyright: 'Copyright © 2026 GLANCE Apps',
  afterPack: './scripts/codesign-ad-hoc.cjs',
  // Notarizes a Developer ID build; a no-op without CSC_LINK and for MAS.
  afterSign: './scripts/notarize.cjs',
  // No native runtime dependency ships (see files), so there is nothing for
  // @electron/rebuild to compile.
  npmRebuild: false,
  directories: {
    buildResources: 'electron/resources',
    output: 'dist-app',
  },
  // The renderer is one Vite bundle, so its dependencies are already inside
  // dist/, and the main process imports only Electron and Node: node_modules
  // is left out. Tests and sourcemaps stay out of the package.
  //
  // The one exception is @glance-apps/billing's main-process half (billing on
  // the Mac App Store build, electron/billingConfig.js), which itself imports
  // only electron and node builtins. Every build carries it, since main
  // imports it on every build. builderConfig.test.js holds all of this.
  //
  // The other is the in-app updater (electron/appUpdater*.js,
  // docs/desktop-auto-update.md) and the electron-updater package it drives,
  // in the direct-download builds only. The Mac App Store delivers its own
  // updates and rejects an app that carries another mechanism, so that build
  // has none of it: the modules are excluded by name, the library is never
  // let back in, and main.js loads appUpdater.js with a dynamic import whose
  // "module not found" is the design there. The exclusions are in this one
  // array, after the inclusions they take back: a per-target files array is
  // a separate matcher whose negations cannot exclude what this one includes.
  files: [
    'dist/**/*',
    'electron/*.js',
    'electron/preload.cjs',
    '!electron/*.test.js',
    '!**/*.map',
    '!node_modules/**/*',
    'node_modules/@glance-apps/billing/package.json',
    'node_modules/@glance-apps/billing/dist/electron-main/**/*',
    ...(isMasBuild
      ? ['!electron/appUpdater*', '!**/node_modules/electron-updater/**']
      : updaterPackages().map((name) => `node_modules/${name}/**/*`)),
  ],
  // Where the in-app updater looks for a newer version: this repository's
  // GitHub releases. Declaring it does two things at build time, and neither
  // is an upload (every build script passes --publish never; the release job
  // attaches the files). It writes resources/app-update.yml into the app,
  // which is how the packaged updater knows its feed, and it writes the update
  // metadata beside the installers: latest.yml (Windows), latest-mac.yml,
  // latest-linux.yml and latest-linux-arm64.yml. Those name each installer
  // with its size and sha512, and the release must carry them or installed
  // apps cannot update (docs/desktop-app.md, "Releasing").
  //
  // null for the Mac App Store build: no feed is written into that bundle.
  publish: isMasBuild ? null : { provider: 'github', owner: 'krelltunez', repo: 'lifeGLANCE' },
  mac: {
    // null: ad-hoc (no certificate); undefined: electron-builder picks the
    // Developer ID identity when CSC_LINK is set, or the distribution identity
    // from the keychain on a MAS build.
    identity: hasCert || isMasBuild ? undefined : null,
    hardenedRuntime: hasCert,
    // Notarization is the afterSign hook's job (scripts/notarize.cjs).
    notarize: false,
    entitlements: 'electron/entitlements.mac.plist',
    entitlementsInherit: 'electron/entitlements.mac.plist',
    category: 'public.app-category.lifestyle',
    icon: 'electron/resources/icon-mac.png',
    // Only the shipped languages' .lproj folders survive; Apple reads the
    // folders as the app's languages (dayGLANCE's listing once claimed 50+).
    electronLanguages: SHIPPED_LANGUAGES,
    extendInfo: {
      CFBundleLocalizations: [...new Set(SHIPPED_LANGUAGES.map((l) => APPLE_LANGUAGE_IDS[l] || l))],
      // Export compliance, as the iOS app declares it (ios/App/App/Info.plist).
      // Without it every Mac App Store upload waits in App Store Connect for
      // the encryption question to be answered by hand. The MAS build's
      // Info.plist takes these keys too: electron-builder lays mas's options
      // over mac's, so an extendInfo under mas would add to this one, and win
      // on a key they share (seen in a mas build's Info.plist, 26.18).
      ITSAppUsesNonExemptEncryption: false,
    },
    target: [
      { target: 'dmg', arch: ['x64', 'arm64'] },
      { target: 'zip', arch: ['x64', 'arm64'] },
    ],
  },
  // The Mac App Store build: sandboxed, so no Hardened Runtime; a universal
  // .pkg (the script passes --mac mas --universal). Its options merge over
  // mac's.
  mas: {
    type: 'distribution',
    hardenedRuntime: false,
    entitlements: 'electron/entitlements.mas.plist',
    entitlementsInherit: 'electron/entitlements.mas.inherit.plist',
    provisioningProfile: process.env.MAC_PROVISIONING_PROFILE || 'electron/lifeglance.mas.provisionprofile',
    category: 'public.app-category.lifestyle',
  },
  win: {
    icon: 'electron/resources/icon.png',
    target: [{ target: 'nsis' }],
  },
  nsis: {
    // No spaces in the installer's name, and that is load-bearing for updates.
    // The default is "lifeGLANCE Setup 5.3.0.exe". GitHub renames an uploaded
    // asset with spaces (to lifeGLANCE.Setup.5.3.0.exe), while latest.yml,
    // written at build time, would name it lifeGLANCE-Setup-5.3.0.exe: the
    // updater would then ask for a file the release does not have. This
    // pattern is the name the release assets have always ended up with, so the
    // file, latest.yml and the published asset agree, and existing download
    // links keep working.
    artifactName: '${productName}.Setup.${version}.${ext}',
  },
  // The AppImage's own options: forces the arch into every AppImage name (x64
  // otherwise loses its suffix and gets downloaded onto ARM), without renaming
  // the deb, which keeps Debian's name_version_arch.deb.
  appImage: {
    artifactName: '${productName}-${version}-${arch}.${ext}',
  },
  linux: {
    // category is REQUIRED (no mapping exists for the mac category; the app
    // would land in "Other"), icon avoids the generic Electron icon, and the
    // description becomes the launcher tooltip.
    category: 'Office',
    description: 'Your life, at a glance. A zoomable timeline for life\'s milestones, past and future.',
    // A folder of NxN.png, not one PNG: electron-builder installs each file as
    // it is under hicolor/<its size>/apps and resizes nothing. The 1024px
    // icon.png landed in hicolor/1024x1024, a folder the theme's index does not
    // list, so a desktop found no icon for the menu entry, the dock or the
    // window (dayGLANCE's 512px icon was found). scripts/gen-desktop-icons.mjs
    // writes the folder.
    icon: 'electron/resources/icons',
    // Names the installed .desktop file for desktopName (package.json,
    // lifeglance.desktop) and writes the same name as StartupWMClass, which is what
    // Electron gives the running window as its X11 class and Wayland app_id.
    // Without it StartupWMClass was the productName, which differs in case, so
    // a desktop could not tie the window to its menu entry.
    syncDesktopName: true,
    desktop: {
      entry: {
        Keywords: 'timeline;life;milestones;journal;history;biography;',
      },
    },
    // Required by the deb target, which fails the build without it. The
    // project's public contact: it ships inside every package.
    maintainer: 'GLANCE Apps <support@glance-apps.com>',
    // The arch list is explicit: the default is only the build host's arch.
    // Cross-packaging arm64 on x64 is sound while no runtime dependency is
    // native (none ship; see files above).
    target: [
      { target: 'AppImage', arch: ['x64', 'arm64'] },
      { target: 'deb', arch: ['x64', 'arm64'] },
    ],
  },
}
