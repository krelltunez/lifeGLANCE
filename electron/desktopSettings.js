// The desktop app's own settings, the ones the main process needs before or
// without the page: today only whether a newer version downloads on its own
// (appUpdaterController.js, docs/desktop-auto-update.md). dayGLANCE keeps the
// same flag in its desktop-settings.json (electron/backgroundMode.ts); this
// app has no background mode, so the file holds just this.
//
// Best-effort throughout, like windowState.js: a missing or corrupt file
// means the defaults, and a failed write leaves this session following the
// value it was given. Not named appUpdater*: main.js imports it statically on
// every build, the Mac App Store one included, where nothing reads the flag.

import fs from 'node:fs'
import path from 'node:path'
import { writeFileAtomicSync } from './atomicWrite.js'

export const DESKTOP_SETTINGS_FILE = 'desktop-settings.json'

/**
 * @typedef {object} DesktopSettings
 * @property {boolean} autoDownloadUpdates  Download a newer version when a
 *   check finds one. Off still checks and offers it; nothing is fetched until
 *   the user asks.
 */

/** @type {Readonly<DesktopSettings>} */
export const DEFAULT_DESKTOP_SETTINGS = Object.freeze({ autoDownloadUpdates: true })

/** @returns {DesktopSettings} */
export function parseDesktopSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const bool = (key) => (typeof s[key] === 'boolean' ? s[key] : DEFAULT_DESKTOP_SETTINGS[key])
  return { autoDownloadUpdates: bool('autoDownloadUpdates') }
}

/** @returns {DesktopSettings} */
export function loadDesktopSettings(userData) {
  try {
    return parseDesktopSettings(JSON.parse(fs.readFileSync(path.join(userData, DESKTOP_SETTINGS_FILE), 'utf-8')))
  } catch {
    return { ...DEFAULT_DESKTOP_SETTINGS }
  }
}

/** @param {DesktopSettings} settings */
export function saveDesktopSettings(userData, settings) {
  try {
    writeFileAtomicSync(path.join(userData, DESKTOP_SETTINGS_FILE), JSON.stringify(settings))
  } catch { /* best-effort: this session still follows it */ }
}
