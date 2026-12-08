// The package ships no node_modules (electron-builder.config.cjs, files): the
// renderer is one Vite bundle, and the main process must import nothing but
// Electron, Node and its own files. An import that broke that would work in
// dev, where node_modules is on disk, and fail only in the installed app.
//
// The one exception is @glance-apps/billing's main-process half (the Mac App
// Store build's purchases), which ships as those two paths and is held to the
// same rule itself. The other is the in-app updater's library, electron-updater
// and what it loads, in the direct-download builds only (the last part of this
// file, with the rest of what a release needs for installed apps to update:
// docs/desktop-auto-update.md).

import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { ALL_FEED_FILES, isGithubSafeName } from '../scripts/update-metadata-lib.mjs'
import { DEB_PACKAGE_NAME } from './appUpdaterDeb.js'

const root = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
// The config reads its environment when loaded, so a variant is a fresh load.
function loadConfig() {
  delete require.cache[require.resolve('../electron-builder.config.cjs')]
  return require('../electron-builder.config.cjs')
}
const config = loadConfig()
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf-8'))
const read = (rel) => readFileSync(path.join(root, rel), 'utf-8')

const shipped = readdirSync(path.join(root, 'electron')).filter((f) => (f.endsWith('.js') && !f.endsWith('.test.js')) || f.endsWith('.cjs'))
const BILLING_MAIN = '@glance-apps/billing/electron-main'
const importsOf = (file) => {
  const source = readFileSync(path.join(root, 'electron', file), 'utf-8')
  return [
    ...[...source.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]),
    ...[...source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]),
    ...[...source.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]),
  ]
}

describe('what the desktop package carries', () => {
  it('starts at the main process file, as an ES module', () => {
    expect(pkg.main).toBe('electron/main.js')
    expect(pkg.type).toBe('module')
    expect(existsSync(path.join(root, pkg.main))).toBe(true)
  })

  it('imports only Electron, Node, its own files, the billing package\'s main half and the updater\'s library in the main process', () => {
    const outside = shipped.flatMap((file) => importsOf(file)
      .filter((spec) => spec !== 'electron' && !spec.startsWith('node:') && !spec.startsWith('./'))
      .map((spec) => `${file}: ${spec}`))
    expect(outside.sort()).toEqual(['appUpdater.js: electron-updater', `main.js: ${BILLING_MAIN}`])
  })

  it('ships the billing package\'s main half, which imports only Electron and Node itself', () => {
    // What `@glance-apps/billing/electron-main` resolves to is what must ship:
    // the package.json that maps it, and the folder it maps to.
    const billingPkg = JSON.parse(readFileSync(path.join(root, 'node_modules/@glance-apps/billing/package.json'), 'utf-8'))
    expect(billingPkg.exports['./electron-main'].default).toBe('./dist/electron-main/index.js')
    expect(config.files.filter((f) => f.startsWith('node_modules/@glance-apps/'))).toEqual([
      'node_modules/@glance-apps/billing/package.json',
      'node_modules/@glance-apps/billing/dist/electron-main/**/*',
    ])
    // An exclusion after an inclusion would take it back out.
    expect(config.files.indexOf('!node_modules/**/*')).toBeLessThan(config.files.indexOf('node_modules/@glance-apps/billing/package.json'))
    const dir = path.join(root, 'node_modules/@glance-apps/billing/dist/electron-main')
    const sources = readdirSync(dir).filter((f) => f.endsWith('.js'))
    expect(sources).toContain('index.js')
    const imports = sources.flatMap((f) => [...readFileSync(path.join(dir, f), 'utf-8').matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]))
    expect(imports.length).toBeGreaterThan(0)
    expect(imports.filter((spec) => spec !== 'electron' && !spec.startsWith('node:'))).toEqual([])
  })

  it('takes a billing package that sends its results to the current window', () => {
    // main.js gives it a getter (billingConfig.test.js), which 0.2.3 is the
    // first version to accept: an older one would call isDestroyed() on the
    // function and throw on every purchase and restore result.
    //
    // This asserts that property, not a version string. It used to pin
    // exactly '0.2.3', which failed every later bump for a reason unrelated to
    // what it protects; the protection is the same: no older package (the
    // floor), the installed copy is the pinned one, and the installed
    // main-process code takes a getter.
    const atLeast = (version, floor) => {
      const parse = (v) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null)
      const [a, b] = [parse(version), parse(floor)]
      if (!a) return false // a range or tag is not an exact pin
      for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
      return true
    }
    const pinned = pkg.dependencies['@glance-apps/billing']
    expect(atLeast(pinned, '0.2.3'), `@glance-apps/billing ${pinned} must be an exact version, 0.2.3 or later`).toBe(true)
    const billingPkg = JSON.parse(readFileSync(path.join(root, 'node_modules/@glance-apps/billing/package.json'), 'utf-8'))
    expect(billingPkg.version).toBe(pinned)
    const main = readFileSync(path.join(root, 'node_modules/@glance-apps/billing/dist/electron-main/index.js'), 'utf-8')
    expect(main).toContain("typeof window === 'function'")
  })

  it('imports only files that ship', () => {
    const missing = shipped.flatMap((file) => importsOf(file)
      .filter((spec) => spec.startsWith('./'))
      .filter((spec) => !shipped.includes(spec.slice(2)))
      .map((spec) => `${file}: ${spec}`))
    expect(missing).toEqual([])
  })

  it('ships the bundle and the shell, and leaves out node_modules, tests and sourcemaps', () => {
    expect(config.files).toEqual(expect.arrayContaining(['dist/**/*', 'electron/*.js', 'electron/preload.cjs', '!electron/*.test.js', '!**/*.map', '!node_modules/**/*']))
    expect(config.npmRebuild).toBe(false)
  })

  it('keeps Electron and the build tools out of the runtime dependencies', () => {
    for (const name of ['electron', 'electron-builder', '@electron/notarize']) {
      expect(pkg.devDependencies[name], name).toBeTruthy()
      expect(pkg.dependencies[name], name).toBeUndefined()
    }
  })
})

describe('identity', () => {
  it('is com.lifeglance.app, the Android id, on the app:// origin main serves', () => {
    expect(config.appId).toBe('com.lifeglance.app')
    expect(config.productName).toBe('lifeGLANCE')
    expect(readFileSync(path.join(root, 'electron/main.js'), 'utf-8')).toContain("app.setAppUserModelId('com.lifeglance.app')")
  })

  it('names every architecture it builds for Linux, and puts it in the AppImage name', () => {
    // The default is only the build host's arch, and an x64 AppImage otherwise
    // loses its suffix.
    for (const target of config.linux.target) expect(target.arch).toEqual(['x64', 'arm64'])
    expect(config.appImage.artifactName).toContain('${arch}')
    expect(config.linux.maintainer).toMatch(/<.+@.+>/)
  })

  it('declares the shipped languages to macOS, in Apple\'s spelling', () => {
    const locales = readdirSync(path.join(root, 'src/locales'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
    expect(config.mac.electronLanguages).toEqual(locales)
    const declared = config.mac.extendInfo.CFBundleLocalizations
    expect(declared).toContain('zh-Hans')
    expect(declared).toContain('zh-Hant')
    expect(declared).not.toContain('zh-CN')
    expect(new Set(declared).size).toBe(declared.length)
  })

  it('has the icons and entitlements it points at', () => {
    for (const file of [config.mac.icon, config.win.icon, config.linux.icon, config.mac.entitlements, config.mac.entitlementsInherit, config.mas.entitlements, config.mas.entitlementsInherit, config.afterPack, config.afterSign]) {
      expect(existsSync(path.join(root, file)), file).toBe(true)
    }
  })

  it('gives Linux its icon in sizes the icon theme has', () => {
    // electron-builder installs each PNG as it is under hicolor/<size>x<size>/apps.
    // A size the hicolor theme's index does not list is never looked in: the
    // one 1024px PNG shipped that way, and no Linux desktop showed an icon.
    const HICOLOR_APP_SIZES = [16, 22, 24, 32, 36, 48, 64, 72, 96, 128, 192, 256, 512]
    const dir = path.join(root, config.linux.icon)
    expect(statSync(dir).isDirectory(), 'linux.icon is a folder of NxN.png').toBe(true)
    const sizes = readdirSync(dir).map((name) => {
      const size = Number(/^(\d+)x\1\.png$/.exec(name)?.[1])
      expect(HICOLOR_APP_SIZES, name).toContain(size)
      // Width and height, from the PNG's IHDR: the file is installed under its name's size.
      const png = readFileSync(path.join(dir, name))
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], name).toEqual([size, size])
      return size
    })
    // A panel's small icon, a menu's, and one large enough for an app grid.
    for (const size of [16, 48, 256]) expect(sizes).toContain(size)
  })

  it('validates against electron-builder\'s own schema, as a direct build and as a MAS one', () => {
    const Ajv = require('ajv')
    const check = new Ajv({ allErrors: true, strict: false }).compile(require('app-builder-lib/scheme.json'))
    const detail = () => (check.errors ?? []).map((e) => `${e.instancePath ?? e.dataPath} ${e.message}`).join('\n')
    expect(check(config), detail()).toBe(true)
    process.env.LIFEGLANCE_APP_ID = 'com.lifeglance'
    try {
      expect(check(loadConfig()), detail()).toBe(true)
    } finally {
      delete process.env.LIFEGLANCE_APP_ID
    }
  })
})

describe('the Mac App Store build', () => {
  const plistStrings = (source, key) => {
    const at = source.indexOf(`<key>${key}</key>`)
    if (at === -1) return null
    const rest = source.slice(at)
    return [...rest.slice(0, rest.indexOf('</array>')).matchAll(/<string>([^<]+)<\/string>/g)].map((m) => m[1])
  }
  const plistKeys = (source) => [...source.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1])
  const masEntitlements = readFileSync(path.join(root, 'electron/entitlements.mas.plist'), 'utf-8')

  it('a direct build is not one: ad-hoc or Developer ID, and no build number of its own', () => {
    expect(config.mac.identity).toBeNull()
    expect(config.buildVersion).toBeUndefined()
  })

  it('takes the iOS bundle id, a rising build number, and a keychain identity', () => {
    process.env.LIFEGLANCE_APP_ID = 'com.lifeglance'
    try {
      const mas = loadConfig()
      // The iOS app's id, which is what makes the purchases Universal.
      expect(mas.appId).toBe('com.lifeglance')
      expect(readFileSync(path.join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf-8')).toContain(`PRODUCT_BUNDLE_IDENTIFIER = ${mas.appId};`)
      // Not null: null is "do not sign", which a MAS build must never inherit.
      expect(mas.mac.identity).toBeUndefined()
      expect(mas.buildVersion).toMatch(/^\d{8}\.\d{4}$/)
      expect(mas.mas.type).toBe('distribution')
      expect(mas.mas.hardenedRuntime).toBe(false)
      expect(mas.mas.provisioningProfile).toBe('electron/lifeglance.mas.provisionprofile')
    } finally {
      delete process.env.LIFEGLANCE_APP_ID
    }
  })

  it('answers the export compliance question in the bundle, as the iOS app does', () => {
    // Left out, each upload sits in App Store Connect until the question is
    // answered by hand.
    expect(config.mac.extendInfo.ITSAppUsesNonExemptEncryption).toBe(false)
    expect(readFileSync(path.join(root, 'ios/App/App/Info.plist'), 'utf-8')).toMatch(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/)
    // The MAS build's Info.plist is mac's extendInfo with mas's laid over it
    // (seen in a mas build's Info.plist, electron-builder 26.18): the flag
    // arrives from mac unless a mas entry says otherwise.
    process.env.LIFEGLANCE_APP_ID = 'com.lifeglance'
    try {
      const mas = loadConfig()
      const info = { ...mas.mac.extendInfo, ...(mas.mas.extendInfo ?? {}) }
      expect(info.ITSAppUsesNonExemptEncryption).toBe(false)
    } finally {
      delete process.env.LIFEGLANCE_APP_ID
    }
  })

  it('takes its build number and its profile from the environment when given', () => {
    Object.assign(process.env, { LIFEGLANCE_APP_ID: 'com.lifeglance', BUILD_NUMBER: '42', MAC_PROVISIONING_PROFILE: '/tmp/x.provisionprofile' })
    try {
      const mas = loadConfig()
      expect(mas.buildVersion).toBe('42')
      expect(mas.mas.provisioningProfile).toBe('/tmp/x.provisionprofile')
    } finally {
      for (const name of ['LIFEGLANCE_APP_ID', 'BUILD_NUMBER', 'MAC_PROVISIONING_PROFILE']) delete process.env[name]
    }
  })

  it('is built by a script that sets what the config keys on', () => {
    const script = pkg.scripts['build:electron:mas']
    expect(script).toContain('LIFEGLANCE_APP_ID=com.lifeglance electron-builder')
    expect(script).toContain('--mac mas --universal')
    expect(script).toContain('--publish never')
    // No other script may produce a build under the iOS bundle id.
    const others = Object.entries(pkg.scripts).filter(([name, body]) => name !== 'build:electron:mas' && body.includes('LIFEGLANCE_APP_ID'))
    expect(others).toEqual([])
  })

  it('keeps the provisioning profile out of the repository', () => {
    expect(readFileSync(path.join(root, '.gitignore'), 'utf-8')).toContain('electron/*.provisionprofile')
  })

  it('is sandboxed, with the iOS app\'s iCloud containers and nothing it does not use', () => {
    expect(plistKeys(masEntitlements).sort()).toEqual([
      'com.apple.developer.icloud-container-identifiers',
      'com.apple.developer.icloud-services',
      'com.apple.security.app-sandbox',
      'com.apple.security.cs.allow-jit',
      'com.apple.security.files.bookmarks.app-scope',
      'com.apple.security.files.user-selected.read-write',
      'com.apple.security.network.client',
    ])
    const ios = readFileSync(path.join(root, 'ios/App/App/App.entitlements'), 'utf-8')
    for (const key of ['com.apple.developer.icloud-container-identifiers', 'com.apple.developer.icloud-services']) {
      expect(plistStrings(masEntitlements, key), key).toEqual(plistStrings(ios, key))
    }
    expect(plistStrings(masEntitlements, 'com.apple.developer.icloud-container-identifiers')).toEqual(['iCloud.com.lifeglance', 'iCloud.com.dayglance'])
  })

  it('gives the Electron helpers the sandbox and inheritance, and nothing else', () => {
    const inherit = readFileSync(path.join(root, 'electron/entitlements.mas.inherit.plist'), 'utf-8')
    expect(plistKeys(inherit).sort()).toEqual(['com.apple.security.app-sandbox', 'com.apple.security.inherit'])
  })

  it('is skipped by the Developer ID hooks: no ad-hoc signature over the store\'s, no notarization', () => {
    expect(readFileSync(path.join(root, 'scripts/codesign-ad-hoc.cjs'), 'utf-8')).toContain("electronPlatformName === 'mas'")
    expect(readFileSync(path.join(root, 'scripts/notarize.cjs'), 'utf-8')).toContain("electronPlatformName === 'mas'")
  })
})

// The packaging half of in-app updates (docs/desktop-auto-update.md). Nothing
// in the pull-request path builds an installer, so what the release has to
// get right is pinned here: the feed the app is built with, the library it
// ships, the names the feed and the release assets must share, what the Mac
// App Store build must not contain, and the workflow steps that carry the
// feed to the release. dayGLANCE's electron/updatePackaging.test.ts.
describe('the in-app updater', () => {
  const masConfig = () => {
    process.env.LIFEGLANCE_APP_ID = 'com.lifeglance'
    try {
      return loadConfig()
    } finally {
      delete process.env.LIFEGLANCE_APP_ID
    }
  }
  const expand = (pattern, vars) => pattern.replace(/\$\{(\w+)\}/g, (_m, key) => vars[key] ?? `\${${key}}`)

  describe('the feed the direct builds are built with', () => {
    it('is this repository\'s GitHub releases', () => {
      expect(config.publish).toEqual({ provider: 'github', owner: 'krelltunez', repo: 'lifeGLANCE' })
      expect(read('electron/appUpdaterController.js')).toContain("RELEASES_URL = 'https://github.com/krelltunez/lifeGLANCE/releases'")
    })

    it('ships the library that reads it: a dependency, not a dev dependency, at a fixed version', () => {
      // electron-builder packs `dependencies` only. In devDependencies the app
      // would build, install, and fail to load its updater.
      expect(pkg.dependencies['electron-updater']).toMatch(/^\d+\.\d+\.\d+$/)
      expect(pkg.devDependencies['electron-updater']).toBeUndefined()
      const installed = JSON.parse(read('node_modules/electron-updater/package.json'))
      expect(installed.version).toBe(pkg.dependencies['electron-updater'])
    })

    it('lets every package electron-updater loads back into the package, after node_modules is left out', () => {
      // Every package reachable from electron-updater's dependencies, wherever
      // npm put it. electron-builder lays them out afresh at the top of the
      // app's node_modules, so each is let in by name.
      const names = new Set()
      const walk = (dir) => {
        const own = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf-8'))
        if (names.has(own.name)) return
        names.add(own.name)
        for (const dep of Object.keys(own.dependencies ?? {})) {
          // Node's lookup: the package's own node_modules, then each one above.
          let at = dir
          while (!existsSync(path.join(at, 'node_modules', dep, 'package.json'))) {
            expect(at, `${own.name} needs ${dep}, which is not installed`).not.toBe(root)
            at = path.dirname(at)
          }
          walk(path.join(at, 'node_modules', dep))
        }
      }
      walk(path.join(root, 'node_modules/electron-updater'))
      expect(names.size).toBeGreaterThan(5)
      const included = config.files.filter((f) => f.startsWith('node_modules/') && !f.startsWith('node_modules/@glance-apps/'))
      expect(included.sort()).toEqual([...names].map((n) => `node_modules/${n}/**/*`).sort())
      // After the exclusion, or the exclusion would take them back out.
      for (const f of included) expect(config.files.indexOf(f)).toBeGreaterThan(config.files.indexOf('!node_modules/**/*'))
    })
  })

  describe('names the feed and the release assets share', () => {
    const vars = { productName: config.productName, version: '5.3.0', ext: 'exe', arch: 'x86_64' }

    it('the Windows installer has no space for GitHub to rewrite, and keeps the name its assets have always had', () => {
      // electron-builder's default is "${productName} Setup ${version}.${ext}".
      // GitHub publishes that as lifeGLANCE.Setup.5.3.0.exe (the v5.3.0
      // release's asset) while latest.yml, written before the upload, says
      // lifeGLANCE-Setup-5.3.0.exe.
      const name = expand(config.nsis.artifactName, vars)
      expect(name).toBe('lifeGLANCE.Setup.5.3.0.exe')
      expect(isGithubSafeName(name)).toBe(true)
    })

    it('the AppImage name is one GitHub keeps too', () => {
      expect(expand(config.appImage.artifactName, { ...vars, ext: 'AppImage' })).toBe('lifeGLANCE-5.3.0-x86_64.AppImage')
      expect(isGithubSafeName(expand(config.appImage.artifactName, { ...vars, ext: 'AppImage' }))).toBe(true)
    })

    it('the product name itself is safe, since every default artifact name starts with it', () => {
      expect(isGithubSafeName(config.productName)).toBe(true)
    })
  })

  describe('the targets the updater can install', () => {
    const targets = (platform) => config[platform].target

    it('Windows builds the NSIS installer', () => {
      expect(targets('win').map((t) => t.target)).toContain('nsis')
    })

    it('macOS builds a zip for both architectures: the updater installs from the zip, never the dmg', () => {
      const zip = targets('mac').find((t) => t.target === 'zip')
      expect(zip?.arch).toEqual(expect.arrayContaining(['x64', 'arm64']))
    })

    it('Linux builds the AppImage for both architectures', () => {
      const appImage = targets('linux').find((t) => t.target === 'AppImage')
      expect(appImage?.arch).toEqual(expect.arrayContaining(['x64', 'arm64']))
    })

    it('Linux builds the .deb for both architectures, under the package name the updater looks for', () => {
      const deb = targets('linux').find((t) => t.target === 'deb')
      expect(deb?.arch).toEqual(expect.arrayContaining(['x64', 'arm64']))
      // The app decides it is the installed .deb by asking dpkg which package
      // owns its executable, and electron-builder names the package after
      // package.json. A rename of either without the other turns the .deb's
      // updater off without a word.
      expect(pkg.name).toBe(DEB_PACKAGE_NAME)
      expect(config.deb?.packageName ?? config.linux?.packageName ?? pkg.name).toBe(DEB_PACKAGE_NAME)
    })
  })

  describe('the Mac App Store build carries no updater', () => {
    it('has no feed written into it', () => {
      expect(masConfig().publish).toBeNull()
    })

    it('excludes the updater modules and the library from the package', () => {
      const mas = masConfig().files
      expect(mas).toEqual(expect.arrayContaining(['!electron/appUpdater*', '!**/node_modules/electron-updater/**']))
      // After the inclusion of electron/*.js they take back.
      expect(mas.indexOf('!electron/appUpdater*')).toBeGreaterThan(mas.indexOf('electron/*.js'))
      expect(mas.filter((f) => f.startsWith('node_modules/') && !f.startsWith('node_modules/@glance-apps/'))).toEqual([])
      expect(config.files.join('\n')).not.toContain('appUpdater')
      expect(config.files.filter((f) => f.startsWith('!')).join('\n')).not.toContain('electron-updater')
    })

    // The exclusion is by file name, so it only holds while everything that
    // touches the updater is named appUpdater*, and nothing outside those files
    // needs them in order to load. A static import from main.js would pass
    // every direct-build test and crash the store build at startup.
    const sources = readdirSync(path.join(root, 'electron')).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))
    const staticImports = (source) =>
      [...source.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1])

    it('every module that imports electron-updater is one the store build excludes', () => {
      const users = sources.filter((f) => /['"]electron-updater['"]/.test(read(`electron/${f}`)))
      expect(users).toEqual(['appUpdater.js'])
    })

    it('nothing outside the excluded modules imports them statically', () => {
      for (const file of [...sources.filter((f) => !f.startsWith('appUpdater')), 'preload.cjs']) {
        const source = read(`electron/${file}`)
        const offending = [
          ...staticImports(source),
          ...[...source.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]),
        ].filter((spec) => /(^|\/)appUpdater/.test(spec))
        expect(offending, `${file} imports ${offending.join(', ')} statically`).toEqual([])
      }
    })

    it('main.js loads the updater dynamically, and treats its absence as the design', () => {
      const main = read('electron/main.js')
      expect(main).toMatch(/import\('\.\/appUpdater\.js'\)/)
      expect(main).toMatch(/err\?\.code === 'ERR_MODULE_NOT_FOUND'/)
    })

    it('the updater is exactly the appUpdater* modules the pattern excludes', () => {
      expect(sources.filter((f) => f.startsWith('appUpdater')).sort()).toEqual(['appUpdater.js', 'appUpdaterController.js', 'appUpdaterDeb.js'])
    })
  })

  describe('the release workflow carries the feed to the release', () => {
    const workflow = read('.github/workflows/release-desktop.yml')

    it('never lets electron-builder upload: with a feed configured, a tag build would try to', () => {
      const builds = workflow.split('\n').filter((line) => /run:.*build:electron/.test(line))
      expect(builds.length).toBeGreaterThan(0)
      for (const line of builds) expect(line, line.trim()).toMatch(/build:electron:release|--publish never/)
      expect(pkg.scripts['build:electron:release']).toContain('--publish never')
    })

    it('uploads the feed files and the blockmaps with the installers', () => {
      expect(workflow).toContain('dist-app/latest*.yml')
      expect(workflow).toContain('dist-app/*.exe.blockmap')
      expect(workflow).toContain('dist-app/*-mac.zip.blockmap')
      for (const feed of ALL_FEED_FILES) expect(feed).toMatch(/^latest.*\.yml$/)
    })

    it('checks the feed on each build host, and the assembled set before anything reaches a release', () => {
      const build = workflow.indexOf('verify-update-metadata.mjs --build')
      const upload = workflow.indexOf('actions/upload-artifact')
      const release = workflow.indexOf('verify-update-metadata.mjs --release artifacts')
      const attach = workflow.indexOf('gh release view')
      expect(build).toBeGreaterThan(-1)
      expect(build).toBeLessThan(upload)
      expect(release).toBeGreaterThan(upload)
      expect(release).toBeLessThan(attach)
    })

    it('still creates a draft: the feed goes live only when a person publishes the release', () => {
      expect(workflow).toMatch(/gh release create [^\n]*--draft/)
    })
  })
})
