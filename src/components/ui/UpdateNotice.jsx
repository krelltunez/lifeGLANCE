import { useTranslation } from 'react-i18next'

// A small card in the corner when a newer desktop version wants the user
// (hooks/useAppUpdates.js). Two sources:
//
//  - the release notice (source 'release', hooks/useUpdateNotice.js): Download
//    opens the release page in the browser; the shell hands every link to the
//    system (electron/externalLinks.js);
//  - the in-app updater (source 'updater', docs/desktop-auto-update.md): an
//    update on offer is downloaded, a downloaded one is installed by
//    restarting, and an install under way (a .deb's, behind the system's
//    password prompt) is only reported. Settings › Updates has the rest.
export default function UpdateNotice({ update, onDismiss, onDownload, onInstall }) {
  const { t } = useTranslation('desktop')
  if (!update) return null
  const { version, phase } = update
  const fromUpdater = update.source === 'updater'

  let text = t('update.available', { version })
  let action = null
  if (!fromUpdater) {
    action = { label: t('update.download'), run: () => { window.open(update.url, '_blank', 'noopener,noreferrer'); onDismiss() } }
  } else if (phase === 'available') {
    action = { label: t('update.downloadUpdate'), run: () => onDownload?.() }
  } else if (phase === 'ready') {
    text = t('update.readyCard', { version })
    action = { label: t('update.restart'), run: () => onInstall?.() }
  } else if (phase === 'installing') {
    text = t('update.installing', { version })
  }

  return (
    <div className="update-notice" role="status" data-update-source={update.source}>
      <span className="update-notice-text">{text}</span>
      {action && (
        <button type="button" className="btn btn-filled update-notice-btn" onClick={action.run}>
          {action.label}
        </button>
      )}
      <button type="button" className="update-notice-close" aria-label={t('update.dismiss')} title={t('update.dismiss')} onClick={onDismiss}>
        &#x2715;
      </button>
    </div>
  )
}
