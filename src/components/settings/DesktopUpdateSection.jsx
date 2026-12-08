import { useTranslation } from 'react-i18next'
import { updateSectionView } from './desktopUpdateView.js'

// Settings › Updates, in the desktop builds that update themselves (Windows,
// macOS, the Linux AppImage and .deb): what the updater is doing, the button
// that finishes it, a manual check, and whether new versions download on
// their own. The main process owns all of it (electron/appUpdater.js); this
// shows the snapshot useAppUpdates mirrors and sends the user's four requests.
// dayGLANCE's src/components/DesktopUpdateSection.jsx, in this app's settings
// styles. docs/desktop-auto-update.md is the design.

const BUTTON_STYLE = { fontSize: '0.75rem', padding: '0.4rem 0.85rem' }

/** @param {{ updater: ReturnType<typeof import('../../hooks/useAppUpdates.js').useAppUpdates> | null | undefined }} props */
export default function DesktopUpdateSection({ updater }) {
  const { t, i18n } = useTranslation('desktop')
  const snapshot = updater?.snapshot
  if (updater?.supported !== true || !snapshot) return null

  const view = updateSectionView(snapshot, updater.dismissedVersion)
  const { version, percent } = snapshot
  // A .deb: the system installs it and asks for a password, so it goes in
  // when the user restarts to update and never on quit.
  const viaPackageManager = snapshot.installsOnQuit === false

  // A check the user asks for shows what it finds, a dismissed version included.
  const checkNow = () => {
    updater.clearDismissed()
    updater.check()
  }
  const retry = () => (version ? updater.download() : checkNow())

  const releaseLink = (
    <a className="settings-update-link" href={snapshot.releaseUrl} target="_blank" rel="noopener noreferrer">
      {t('update.releaseNotes')}
    </a>
  )

  let checkedAt = null
  if (snapshot.checkedAt) {
    try {
      checkedAt = new Date(snapshot.checkedAt).toLocaleString(i18n.resolvedLanguage || i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
    } catch {
      checkedAt = new Date(snapshot.checkedAt).toLocaleString()
    }
  }
  const statusText = {
    checking: t('update.checking'),
    current: t('update.upToDate'),
    installsOnQuit: t('update.installsOnQuit', { version }),
    ready: t('update.ready', { version }),
    available: t('update.availableVersion', { version }),
  }[view.status] || null

  return (
    <div className="settings-section" data-desktop-update={snapshot.phase}>
      <div className="settings-label">{t('update.title')}</div>
      {view.notice && (
        <div className="settings-update-notice" data-desktop-update-notice={view.notice}>
          <div className="settings-update-body">
            {view.notice === 'available' && (
              <>
                <div className="settings-update-title">{t('update.availableVersion', { version })}</div>
                <div className="settings-note">{t('update.currentVersion', { version: snapshot.currentVersion })}</div>
                <div className="settings-backup-row settings-update-actions">
                  <button type="button" className="btn btn-filled" style={BUTTON_STYLE} data-desktop-update-download onClick={() => updater.download()}>
                    {t('update.downloadUpdate')}
                  </button>
                  {releaseLink}
                </div>
              </>
            )}
            {view.notice === 'downloading' && (
              <>
                <div className="settings-update-title" aria-live="polite">
                  {t('update.downloading', { version, percent: percent ?? 0 })}
                </div>
                <div className="settings-update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? 0}>
                  <div className="settings-update-progress-bar" style={{ width: `${percent ?? 0}%` }} />
                </div>
              </>
            )}
            {view.notice === 'ready' && (
              <>
                <div className="settings-update-title">{t('update.ready', { version })}</div>
                <div className="settings-note">{t(viaPackageManager ? 'update.readyHintPackage' : 'update.readyHint')}</div>
                {snapshot.error && (
                  <>
                    <div className="settings-note" data-desktop-update-install-failed>{t(viaPackageManager ? 'update.installFailed' : 'update.installFailedRestart')}</div>
                    <div className="settings-update-error" data-desktop-update-error>{snapshot.error}</div>
                  </>
                )}
                <div className="settings-backup-row settings-update-actions">
                  <button type="button" className="btn btn-filled" style={BUTTON_STYLE} data-desktop-update-restart onClick={() => updater.install()}>
                    {t('update.restart')}
                  </button>
                  {releaseLink}
                </div>
              </>
            )}
            {view.notice === 'installing' && (
              <>
                <div className="settings-update-title" aria-live="polite">{t('update.installing', { version })}</div>
                <div className="settings-note">{t(viaPackageManager ? 'update.installingHint' : 'update.installingHintRestart')}</div>
              </>
            )}
            {view.notice === 'error' && (
              <>
                <div className="settings-update-title">{t('update.failed')}</div>
                <div className="settings-note">{t('update.failedHint')}</div>
                {snapshot.error && <div className="settings-update-error" data-desktop-update-error>{snapshot.error}</div>}
                <div className="settings-backup-row settings-update-actions">
                  <button type="button" className="btn btn-filled" style={BUTTON_STYLE} data-desktop-update-retry onClick={retry}>
                    {t('update.retry')}
                  </button>
                  {releaseLink}
                </div>
              </>
            )}
          </div>
          {view.dismissible && (
            <button
              type="button"
              className="update-notice-close"
              data-desktop-update-dismiss
              onClick={() => updater.dismiss(version)}
              title={t('update.dismiss')}
              aria-label={t('update.dismiss')}
            >
              &#x2715;
            </button>
          )}
        </div>
      )}
      <div className="settings-update-check">
        <button type="button" className="btn" style={BUTTON_STYLE} data-desktop-update-check onClick={checkNow} disabled={view.busy}>
          {t('update.check')}
        </button>
        <div className="settings-note settings-update-status" data-desktop-update-status={view.status || ''} aria-live="polite">
          {statusText && <div>{statusText}</div>}
          {checkedAt && view.status !== 'checking' && <div>{t('update.lastChecked', { time: checkedAt })}</div>}
        </div>
      </div>
      <label className="settings-toggle-row">
        <span className="settings-toggle-label">{t('update.autoDownload')}</span>
        <input type="checkbox" className="settings-toggle" data-desktop-update-auto-download
          checked={snapshot.autoDownload}
          onChange={(e) => updater.setAutoDownload(e.target.checked)} />
      </label>
      <p className="settings-note">{t(viaPackageManager ? 'update.autoDownloadHintPackage' : 'update.autoDownloadHint')}</p>
    </div>
  )
}
