// In-app updates: electron-updater bound to the controller and to IPC.
// dayGLANCE's electron/appUpdater.ts.
//
// main.js loads this module dynamically, because the Mac App Store build does
// not contain it (electron-builder.config.cjs excludes appUpdater* and the
// electron-updater package). Its absence there is the design, and the page
// never calls these channels in that build.
//
// The decisions are in appUpdaterController.js; docs/desktop-auto-update.md
// describes the whole path, the release side included.

import { app, autoUpdater as nativeAutoUpdater, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { FIRST_CHECK_DELAY_MS, createUpdateController, devFeedUrl, errorLine, nextCheckDelay, updateMode } from './appUpdaterController.js'
import { createDebInstaller, isDebInstall } from './appUpdaterDeb.js'

/** @typedef {import('./appUpdaterController.js').UpdateMode} UpdateMode */
/** @typedef {import('./appUpdaterController.js').UpdaterLike} UpdaterLike */

/**
 * @typedef {object} AppUpdaterDeps
 * @property {() => Electron.WebContents | null} mainWebContents  The main
 *   window's webContents, or null while there is none. The only page that may
 *   drive updates.
 * @property {() => boolean} getAutoDownload
 * @property {(value: boolean) => void} setAutoDownload
 * @property {() => void} prepareToQuit  A quit for an update is starting.
 * @property {(message: string) => void} log
 */

/**
 * @typedef {object} AppUpdaterHandle
 * @property {() => string | null} readyVersion  The version waiting to install, or null.
 * @property {() => boolean} install
 */

/**
 * @param {UpdateMode} mode
 * @param {string | null} feed
 * @param {(message: string) => void} log
 * @returns {Promise<UpdaterLike>}
 */
async function loadUpdater(mode, feed, log) {
  // electron-updater is CommonJS; from this ES module its named exports are
  // on the default export (its autoUpdater, a getter, only there).
  const mod = await import('electron-updater')
  const lib = mod.default ?? mod
  // On Linux the library's own autoUpdater picks its class from
  // resources/package-type, a file the deb target writes into the directory
  // the AppImage is built from too, so which one an AppImage carries depends
  // on the order the targets were built in. updateMode has already decided
  // which this is (from APPIMAGE, and from dpkg), so the class is named
  // instead of read from that file. The .deb class is used for its check and
  // its download; the install is appUpdaterDeb.js's.
  const autoUpdater = mode === 'deb'
    ? new lib.DebUpdater()
    : process.platform === 'linux' ? new lib.AppImageUpdater() : lib.autoUpdater
  // Its own milestones (found a version, where it downloads from, what was
  // verified) go to the startup log, which is what a user can send. Errors
  // are logged once, by the controller.
  autoUpdater.logger = {
    info: (message) => log(`updater: ${errorLine(message)}`),
    warn: (message) => log(`updater warning: ${errorLine(message)}`),
    error: () => {},
  }
  if (feed) {
    // A packaged app reads its feed from resources/app-update.yml, which the
    // build writes. A development run has no such file, so one is written for
    // the test feed: the library reads it for the download cache's name too,
    // which setFeedURL alone does not supply.
    const configPath = path.join(app.getPath('userData'), 'dev-app-update.yml')
    fs.writeFileSync(configPath, `provider: generic\nurl: ${JSON.stringify(feed)}\nupdaterCacheDirName: lifeglance-updater-dev\n`)
    autoUpdater.updateConfigPath = configPath
    autoUpdater.forceDevUpdateConfig = true
    log(`updater: development run against the test feed ${feed}`)
  }
  return autoUpdater
}

/**
 * Starts the updater where this build has one, and registers the channels the
 * Settings page uses either way: a build that does not update itself answers
 * `supported: false`, and the page keeps its release notice.
 *
 * @param {AppUpdaterDeps} deps
 * @returns {Promise<AppUpdaterHandle>}
 */
export async function registerAppUpdater(deps) {
  // The channels are registered before anything below is awaited (on Linux a
  // dpkg query, then loading the library). The page asks for the snapshot as
  // soon as it loads; a channel with no handler yet refuses it, and the page
  // would show the release notice until the first state change. A handler
  // that is there answers as soon as the controller exists.
  /** @type {(controller: import('./appUpdaterController.js').UpdateController) => void} */
  let controllerReady = () => {}
  /** @type {Promise<import('./appUpdaterController.js').UpdateController>} */
  const ready = new Promise((resolve) => { controllerReady = resolve })
  // Main window only, like the other desktop settings: a restart must not be
  // reachable from anywhere else.
  /** @param {Electron.IpcMainInvokeEvent} event */
  const fromMain = (event) => event.sender === deps.mainWebContents()
  ipcMain.handle('updater:get', async (event) => (fromMain(event) ? (await ready).snapshot() : null))
  ipcMain.handle('updater:check', async (event) => (fromMain(event) ? (await ready).check() : null))
  ipcMain.handle('updater:download', async (event) => (fromMain(event) ? (await ready).download() : null))
  ipcMain.handle('updater:install', async (event) => (fromMain(event) ? (await ready).install() : false))
  ipcMain.handle('updater:set-auto-download', async (event, value) => {
    if (!fromMain(event)) return null
    const controller = await ready
    return typeof value === 'boolean' ? controller.setAutoDownload(value) : controller.snapshot()
  })

  const feed = devFeedUrl(app.isPackaged, process.env)
  const isAppImage = Boolean(process.env.APPIMAGE)
  const mode = updateMode({
    platform: process.platform,
    isPackaged: app.isPackaged,
    isMas: process.mas === true,
    isWindowsStore: process.windowsStore === true,
    isAppImage,
    // Only asked where it can matter: one short dpkg query at startup.
    isDebInstall: process.platform === 'linux' && app.isPackaged && !isAppImage && await isDebInstall(process.execPath),
    devFeed: feed != null,
  })

  /** @type {UpdaterLike | null} */
  let updater = null
  if (mode !== 'none') {
    try {
      updater = await loadUpdater(mode, feed, deps.log)
    } catch (err) {
      // A build with no feed written into it (app-update.yml) lands here.
      deps.log(`updater: could not start, this build will not update itself: ${errorLine(err)}`)
    }
  }

  const installer = mode === 'deb'
    ? createDebInstaller({ isRoot: process.getuid?.() === 0, log: deps.log })
    : null

  const controller = createUpdateController({
    updater,
    installer,
    // After apt has installed the new version over this one: the files on
    // disk are the new app, so reopening it is the update.
    relaunch: () => {
      deps.prepareToQuit()
      app.relaunch()
      app.quit()
    },
    // On macOS electron-updater hands the download to Squirrel.Mac (Electron's
    // own autoUpdater), which has to stage it before a restart can install
    // it. The controller waits for it, and shows its failure.
    stager: process.platform === 'darwin' && updater ? nativeAutoUpdater : null,
    currentVersion: app.getVersion(),
    getAutoDownload: deps.getAutoDownload,
    setAutoDownload: deps.setAutoDownload,
    onChange: (snapshot) => {
      const webContents = deps.mainWebContents()
      if (webContents && !webContents.isDestroyed()) webContents.send('updater:state', snapshot)
    },
    log: deps.log,
    now: () => Date.now(),
  })

  controllerReady(controller)

  if (updater) {
    // Emitted when a quit for an update really starts: by Electron on macOS,
    // and by electron-updater on Windows and Linux. On macOS the windows are
    // closed BEFORE before-quit fires, so this is the one place that knows
    // the quit is real before they go.
    nativeAutoUpdater.on('before-quit-for-update', () => deps.prepareToQuit())

    // One timer, re-armed after each check: every six hours, sooner after a
    // check that got no answer. Unref'd, so it never holds the app open.
    const schedule = (delay) => {
      setTimeout(() => {
        void controller.backgroundCheck().finally(() => schedule(nextCheckDelay(controller.snapshot())))
      }, delay).unref?.()
    }
    schedule(FIRST_CHECK_DELAY_MS)
    deps.log(`updater: on${mode === 'deb' ? ' (.deb: downloads here, installs through apt when asked)' : ''}, first check shortly`)
  } else {
    deps.log(`updater: off for this build (${mode === 'none' ? 'not a self-updating package' : 'failed to load'})`)
  }

  return {
    readyVersion: () => controller.readyVersion(),
    install: () => controller.install(),
  }
}
