import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

// What Settings › Updates and the corner card render for each updater state,
// as markup (the repo has no DOM renderer). Ported from dayGLANCE's
// DesktopUpdateSection.test.jsx to this app's `update.*` keys and markup.

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, vars) => (vars ? `${key}(${Object.values(vars).join(',')})` : key),
    i18n: { language: 'en', resolvedLanguage: 'en' },
  }),
}))

const { default: DesktopUpdateSection } = await import('./DesktopUpdateSection.jsx')
const { default: UpdateNotice } = await import('../ui/UpdateNotice.jsx')

const snapshot = (over = {}) => ({
  supported: true, phase: 'idle', version: null, percent: null, error: null, checkedAt: null, checkFailed: false,
  autoDownload: true, currentVersion: '5.3.0', releaseUrl: 'https://example.test/r', installsOnQuit: true, ...over,
})
const updater = (snap, over = {}) => ({
  supported: true, snapshot: snap, dismissedVersion: null,
  dismiss: vi.fn(), clearDismissed: vi.fn(), check: vi.fn(), download: vi.fn(), install: vi.fn(), setAutoDownload: vi.fn(),
  ...over,
})
const section = (snap, over) => renderToStaticMarkup(<DesktopUpdateSection updater={updater(snap, over)} />)

describe('DesktopUpdateSection', () => {
  it('renders nothing where the build does not update itself, or before the main process answers', () => {
    expect(section(snapshot(), { supported: false })).toBe('')
    expect(section(snapshot(), { supported: null })).toBe('')
    expect(section(null)).toBe('')
    expect(renderToStaticMarkup(<DesktopUpdateSection updater={null} />)).toBe('')
  })

  it('an update on offer: Download, the release notes, and a dismiss', () => {
    const html = section(snapshot({ phase: 'available', version: '5.4.0' }))
    expect(html).toContain('data-desktop-update-notice="available"')
    expect(html).toContain('update.availableVersion(5.4.0)')
    expect(html).toContain('update.currentVersion(5.3.0)')
    expect(html).toContain('data-desktop-update-download')
    expect(html).toContain('href="https://example.test/r"')
    expect(html).toContain('data-desktop-update-dismiss')
  })

  it('a download: its progress, and Check is disabled', () => {
    const html = section(snapshot({ phase: 'downloading', version: '5.4.0', percent: 40 }))
    expect(html).toContain('update.downloading(5.4.0,40)')
    expect(html).toContain('aria-valuenow="40"')
    expect(html).toContain('width:40%')
    expect(html).toMatch(/data-desktop-update-check="true"[^>]*disabled=""/)
    expect(html).not.toContain('data-desktop-update-dismiss')
  })

  it('ready: Restart, with the hint for how this build installs', () => {
    const appImage = section(snapshot({ phase: 'ready', version: '5.4.0' }))
    expect(appImage).toContain('data-desktop-update-restart')
    expect(appImage).toContain('update.readyHint<')
    const deb = section(snapshot({ phase: 'ready', version: '5.4.0', installsOnQuit: false }))
    expect(deb).toContain('update.readyHintPackage')
    expect(deb).toContain('update.autoDownloadHintPackage')
  })

  it('a failed install stays ready, and says why', () => {
    const html = section(snapshot({ phase: 'ready', version: '5.4.0', installsOnQuit: false, error: 'apt-get exited with 100' }))
    expect(html).toContain('data-desktop-update-install-failed')
    expect(html).toContain('update.installFailed<')
    expect(html).toContain('apt-get exited with 100')
    expect(html).toContain('data-desktop-update-restart')
    const mac = section(snapshot({ phase: 'ready', version: '5.4.0', error: 'stager failed' }))
    expect(mac).toContain('update.installFailedRestart')
  })

  it('an install under way: no button to start anything else', () => {
    const html = section(snapshot({ phase: 'installing', version: '5.4.0', installsOnQuit: false }))
    expect(html).toContain('update.installing(5.4.0)')
    expect(html).toContain('update.installingHint<')
    expect(html).not.toContain('data-desktop-update-restart')
    expect(html).toMatch(/data-desktop-update-check="true"[^>]*disabled=""/)
    expect(section(snapshot({ phase: 'installing', version: '5.4.0' }))).toContain('update.installingHintRestart')
  })

  it('a failure: Try again and the error', () => {
    const html = section(snapshot({ phase: 'error', version: '5.4.0', error: 'net::ERR_INTERNET_DISCONNECTED' }))
    expect(html).toContain('data-desktop-update-retry')
    expect(html).toContain('net::ERR_INTERNET_DISCONNECTED')
  })

  it('a dismissed update drops to the status line', () => {
    const html = section(snapshot({ phase: 'ready', version: '5.4.0' }), { dismissedVersion: '5.4.0' })
    expect(html).not.toContain('data-desktop-update-notice')
    expect(html).toContain('data-desktop-update-status="installsOnQuit"')
    expect(html).toContain('update.installsOnQuit(5.4.0)')
  })

  it('up to date: the status and when it last checked', () => {
    const html = section(snapshot({ phase: 'current', checkedAt: Date.UTC(2026, 11, 1, 9, 30) }))
    expect(html).toContain('update.upToDate')
    expect(html).toContain('update.lastChecked(')
  })

  it('the automatic-download switch shows the setting', () => {
    expect(section(snapshot({ autoDownload: true }))).toMatch(/data-desktop-update-auto-download="true"[^>]*checked=""/)
    expect(section(snapshot({ autoDownload: false }))).not.toMatch(/data-desktop-update-auto-download="true"[^>]*checked=""/)
  })
})

describe('UpdateNotice (the corner card)', () => {
  const card = (update) => renderToStaticMarkup(<UpdateNotice update={update} onDismiss={() => {}} />)

  it('nothing without an update', () => {
    expect(card(null)).toBe('')
  })
  it('the release notice links to the release page', () => {
    const html = card({ version: '5.4.0', url: 'u', source: 'release' })
    expect(html).toContain('data-update-source="release"')
    expect(html).toContain('update.available(5.4.0)')
    expect(html).toContain('update.download<')
  })
  it('the updater: Download, then Restart, then only the report of the install', () => {
    expect(card({ version: '5.4.0', source: 'updater', phase: 'available' })).toContain('update.downloadUpdate')
    const ready = card({ version: '5.4.0', source: 'updater', phase: 'ready' })
    expect(ready).toContain('update.readyCard(5.4.0)')
    expect(ready).toContain('update.restart')
    const installing = card({ version: '5.4.0', source: 'updater', phase: 'installing' })
    expect(installing).toContain('update.installing(5.4.0)')
    expect(installing).not.toContain('update-notice-btn')
  })
})
