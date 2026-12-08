import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DEFAULT_DESKTOP_SETTINGS, DESKTOP_SETTINGS_FILE, loadDesktopSettings, parseDesktopSettings, saveDesktopSettings } from './desktopSettings.js'

const dirs = []
const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeglance-desktop-settings-'))
  dirs.push(d)
  return d
}
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

describe('desktop settings', () => {
  it('download updates on their own by default, with no file yet', () => {
    expect(DEFAULT_DESKTOP_SETTINGS).toEqual({ autoDownloadUpdates: true })
    expect(loadDesktopSettings(temp())).toEqual(DEFAULT_DESKTOP_SETTINGS)
  })

  it('round-trip', () => {
    const d = temp()
    saveDesktopSettings(d, { autoDownloadUpdates: false })
    expect(JSON.parse(fs.readFileSync(path.join(d, DESKTOP_SETTINGS_FILE), 'utf-8'))).toEqual({ autoDownloadUpdates: false })
    expect(loadDesktopSettings(d)).toEqual({ autoDownloadUpdates: false })
    saveDesktopSettings(d, { autoDownloadUpdates: true })
    expect(loadDesktopSettings(d)).toEqual({ autoDownloadUpdates: true })
  })

  it('fall back to the default for a malformed field or file, and keep nothing unknown', () => {
    expect(parseDesktopSettings({ autoDownloadUpdates: 'no' })).toEqual(DEFAULT_DESKTOP_SETTINGS)
    expect(parseDesktopSettings({ autoDownloadUpdates: false, other: 1 })).toEqual({ autoDownloadUpdates: false })
    expect(parseDesktopSettings(null)).toEqual(DEFAULT_DESKTOP_SETTINGS)
    const d = temp()
    fs.writeFileSync(path.join(d, DESKTOP_SETTINGS_FILE), '{not json')
    expect(loadDesktopSettings(d)).toEqual(DEFAULT_DESKTOP_SETTINGS)
  })

  it('a failed write does not throw', () => {
    expect(() => saveDesktopSettings(path.join(temp(), 'missing', 'dir'), { autoDownloadUpdates: false })).not.toThrow()
  })
})
