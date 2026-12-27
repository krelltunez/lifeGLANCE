import React, { useState, useLayoutEffect } from 'react'
import { useTranslation } from 'react-i18next'

// The last step before "restore from file" replaces what is saved here. A list
// from another app can look like an old backup, so this names the file and puts
// both milestone counts side by side. Nothing is written until Restore.
export default function RestoreConfirm({ fileName, here, inFile, onCancel, onConfirm }) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const [busy, setBusy] = useState(false)

  // A layout effect, so Escape works from the moment the sheet is on screen.
  useLayoutEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  return (
    <div className="sheet-overlay" onClick={e => e.target === e.currentTarget && !busy && onCancel()}>
      <div className="sheet lives-sheet restore-confirm" role="alertdialog" aria-labelledby="restore-confirm-title">
        <div className="sheet-header">
          <span className="sheet-title" id="restore-confirm-title">{t('restoreConfirmTitle')}</span>
          <button type="button" className="sheet-close" disabled={busy} onClick={onCancel}>✕</button>
        </div>
        <p className="lives-intro" style={{ overflowWrap: 'anywhere' }}>{fileName}</p>
        <ul className="lives-impact">
          <li>{t('restoreConfirmHere', { count: here })}</li>
          <li>{t('restoreConfirmInFile', { count: inFile })}</li>
        </ul>
        <p className="lives-intro">{t('restoreConfirmBody')}</p>
        <div className="sheet-actions">
          <span />
          <div className="sheet-actions-right">
            <button type="button" className="btn" disabled={busy} onClick={onCancel}>{tc('cancel')}</button>
            <button type="button" className="btn btn-danger" disabled={busy}
              onClick={() => { setBusy(true); onConfirm() }}>{t('restoreConfirmButton')}</button>
          </div>
        </div>
      </div>
    </div>
  )
}
