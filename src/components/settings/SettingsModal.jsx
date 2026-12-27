import React, { useRef, useState, useEffect } from 'react'
import { useTranslation, Trans } from 'react-i18next'
import { saveCategories, COLOR_PALETTE } from '../../utils/colors'
import { moveItem } from '../../utils/categoryOrder'
import { isMuted, setMuted } from '../../utils/audio'
import { THEMES, getTheme, setTheme } from '../../utils/theme'
import { ZOOM_LEVELS } from '../../utils/timeline'
import IntegrationSettings from '../dayglance/IntegrationSettings'
import LanguagePicker from './LanguagePicker'
import BirthdayPicker from './BirthdayPicker'
import DesktopUpdateSection from './DesktopUpdateSection'

const TEXT_SIZES_ALL = ['small', 'normal', 'big', 'bigger']
const TEXT_SIZE_LABELS = {
  small: 'textSizeSmall', normal: 'textSizeNormal', big: 'textSizeBig', bigger: 'textSizeBigger',
}


function slugify(str) {
  return str.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

export default function SettingsModal({
  textSize, onTextSizeChange,
  categories, onCategoriesChange,
  clustering, onClusteringChange,
  chapterLanes, onChapterLanesChange,
  swimlanes, onSwimlanesChange,
  defaultZoom, onDefaultZoomChange, zoomLabels = {},
  idleAutoStart, onIdleAutoStartChange,
  idleTimeoutMs, onIdleTimeoutChange, idleTimeoutOptions = [],
  birthday, onBirthdayChange,
  onOpenLives, onImportLivesFile, onShareLives,
  milestones,
  onExportImage, onSaveBackup, onRestoreFile, onImportIcsFile,
  onOpenCloudSync,
  onOpenAutoBackup,
  onOpenSubscription,
  licenseSource,
  desktopUpdater,
  onOpenActivityLog,
  onClose,
  ultraCompact = false,
}) {
  const { t, i18n } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const { t: tb } = useTranslation('billing')
  const { t: tl } = useTranslation('lives')
  const [newLabel,   setNewLabel]   = useState('')
  const [newColor,   setNewColor]   = useState(COLOR_PALETTE[0])
  const [editingId,  setEditingId]  = useState(null)
  const [editLabel,  setEditLabel]  = useState('')
  const [editColor,  setEditColor]  = useState(COLOR_PALETTE[0])
  const [soundOn,    setSoundOn]    = useState(() => !isMuted())
  const [theme,      setThemeState] = useState(getTheme)
  const [persisted,  setPersisted]  = useState(null)
  const fileRef    = useRef(null)
  const icsFileRef = useRef(null)
  const importLivesRef = useRef(null)

  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  useEffect(() => {
    navigator.storage?.persisted?.()
      .then(p => setPersisted(p))
      .catch(() => {})
  }, [])

  async function handleRequestPersist() {
    const granted = await navigator.storage?.persist?.()
    setPersisted(!!granted)
  }

  const usedIds = new Set(milestones.map(m => m.category))

  function handleAdd() {
    const label = newLabel.trim()
    if (!label) return
    const id  = slugify(label) + '-' + Math.random().toString(36).slice(2, 6)
    const cat = { id, label: label.toLowerCase(), color: newColor }
    const updated = [...categories, cat]
    saveCategories(updated)
    onCategoriesChange(updated)
    setNewLabel('')
  }

  function handleMove(index, delta) {
    const updated = moveItem(categories, index, delta)
    if (updated === categories) return
    saveCategories(updated)
    onCategoriesChange(updated)
  }

  function handleDelete(id) {
    const updated = categories.filter(c => c.id !== id)
    saveCategories(updated)
    onCategoriesChange(updated)
  }

  function startEdit(cat) {
    setEditingId(cat.id)
    setEditLabel(cat.label)
    setEditColor(cat.color)
  }

  function saveEdit() {
    const label = editLabel.trim()
    if (!label) return
    // Categories are referenced by id, so renaming/recoloring updates every
    // milestone automatically — no need to re-categorize.
    const updated = categories.map(c =>
      c.id === editingId ? { ...c, label: label.toLowerCase(), color: editColor } : c
    )
    saveCategories(updated)
    onCategoriesChange(updated)
    setEditingId(null)
  }

  async function handleImportLivesChange(e) {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    onClose()
    await onImportLivesFile(file)
  }

  async function handleFileChange(e) {
    // Closed first: still open under the restore question, this sheet's Escape
    // handler could take the key meant for it.
    onClose()
    await onRestoreFile(e)
  }

  async function handleIcsFileChange(e) {
    const file = e.target.files[0]
    if (!file) return
    e.target.value = ''
    await onImportIcsFile(file)
    onClose()
  }

  return (
    <div className="sheet-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="sheet settings-sheet">
        <div className="sheet-header">
          <span className="sheet-title">{t('title')}</span>
          <button className="sheet-close" onClick={onClose}>✕</button>
        </div>

        {/* ── Text size ─────────────────────────────────────────────────── */}
        <div className="settings-section">
          <div className="settings-label">{t('textSizeLabel')}</div>
          {ultraCompact ? (
            <div className="settings-note">{t('textSizeUnavailable')}</div>
          ) : (
            <div className="zoom-tabs">
              {TEXT_SIZES_ALL.map(s => (
                <button key={s}
                  className={`zoom-tab ${textSize === s ? 'active' : ''}`}
                  onClick={() => onTextSizeChange(s)}>{t(TEXT_SIZE_LABELS[s])}</button>
              ))}
            </div>
          )}
        </div>

        {/* ── Display ───────────────────────────────────────────────────── */}
        <div className="settings-section">
          <div className="settings-label">{t('displayLabel')}</div>
          <div className="settings-idle-timeout">
            <span className="settings-toggle-label">
              <label htmlFor="settings-language">{t('language')}</label>
            </span>
            <LanguagePicker id="settings-language" className="settings-select" />
          </div>
          <div className="settings-idle-timeout">
            <span className="settings-toggle-label">{t('themeLabel')}</span>
            <div className="zoom-tabs">
              {THEMES.map(m => (
                <button key={m}
                  className={`zoom-tab ${theme === m ? 'active' : ''}`}
                  onClick={() => setThemeState(setTheme(m))}>{t(`theme_${m}`)}</button>
              ))}
            </div>
          </div>
          {/* The zoom the timeline opens at on this device (utils/defaultZoom.js). */}
          {onDefaultZoomChange && (
            <div className="settings-idle-timeout">
              <span className="settings-toggle-label">
                <label htmlFor="settings-default-zoom">{t('defaultZoom')}</label>
              </span>
              <select id="settings-default-zoom" className="settings-select"
                value={defaultZoom}
                onChange={e => onDefaultZoomChange(e.target.value)}>
                {ZOOM_LEVELS.map(z => (
                  <option key={z} value={z}>{zoomLabels[z] ?? z}</option>
                ))}
              </select>
            </div>
          )}
          <label className="settings-toggle-row">
            <span className="settings-toggle-label">{t('clustering')}</span>
            <input type="checkbox" className="settings-toggle"
              checked={clustering}
              onChange={e => onClusteringChange(e.target.checked)} />
          </label>
          <label className="settings-toggle-row">
            <span className="settings-toggle-label">{t('chapterLanes')}</span>
            <input type="checkbox" className="settings-toggle"
              checked={chapterLanes}
              onChange={e => onChapterLanesChange(e.target.checked)} />
          </label>
          {chapterLanes && (
            <label className="settings-toggle-row">
              <span className="settings-toggle-label">{t('swimlanes')}</span>
              <input type="checkbox" className="settings-toggle"
                checked={swimlanes}
                onChange={e => onSwimlanesChange(e.target.checked)} />
            </label>
          )}
          <label className="settings-toggle-row">
            <span className="settings-toggle-label">{t('soundEffects')}</span>
            <input type="checkbox" className="settings-toggle"
              checked={soundOn}
              onChange={e => { setSoundOn(e.target.checked); setMuted(!e.target.checked) }} />
          </label>
          {onIdleAutoStartChange && (
            <>
              <label className="settings-toggle-row">
                <span className="settings-toggle-label">{t('idleAutoStart')}</span>
                <input type="checkbox" className="settings-toggle"
                  checked={idleAutoStart}
                  onChange={e => onIdleAutoStartChange(e.target.checked)} />
              </label>
              {idleAutoStart && idleTimeoutOptions.length > 0 && (
                <div className="settings-idle-timeout">
                  <span className="settings-toggle-label">{t('idleTimeout')}</span>
                  <div className="zoom-tabs">
                    {idleTimeoutOptions.map(opt => (
                      <button key={opt.ms}
                        className={`zoom-tab ${idleTimeoutMs === opt.ms ? 'active' : ''}`}
                        onClick={() => onIdleTimeoutChange(opt.ms)}>{tc('minutesShort', { m: opt.ms / 60000 })}</button>
                    ))}
                  </div>
                </div>
              )}
              <p className="settings-note" style={{ marginTop: '0.4rem' }}>{t('idleNote')}</p>
            </>
          )}
        </div>

        {/* ── Categories ────────────────────────────────────────────────── */}
        <div className="settings-section">
          <div className="settings-label">{t('categoriesLabel')}</div>

          <div className="settings-cat-list">
            {categories.map((cat, index) => {
              const inUse = usedIds.has(cat.id)
              if (editingId === cat.id) {
                return (
                  <div key={cat.id} className="settings-cat-add settings-cat-edit-block">
                    <div className="settings-cat-add-row">
                      <input
                        className="input input-sm"
                        value={editLabel}
                        onChange={e => setEditLabel(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') saveEdit() }}
                        maxLength={30}
                        autoFocus
                        style={{ flex: 1, minWidth: 0 }}
                      />
                      <button
                        className="btn btn-filled"
                        style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem', flexShrink: 0 }}
                        disabled={!editLabel.trim()}
                        onClick={saveEdit}
                      >{tc('save')}</button>
                      <button
                        className="btn"
                        style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem', flexShrink: 0 }}
                        onClick={() => setEditingId(null)}
                      >{tc('cancel')}</button>
                    </div>
                    <div className="settings-palette">
                      {COLOR_PALETTE.map(c => (
                        <button
                          key={c}
                          className={`settings-swatch ${editColor === c ? 'selected' : ''}`}
                          style={{ background: c }}
                          onClick={() => setEditColor(c)}
                        />
                      ))}
                    </div>
                  </div>
                )
              }
              return (
                <div key={cat.id} className="settings-cat-row">
                  <div className="settings-cat-dot" style={{ background: cat.color }} />
                  <span className="settings-cat-name">{cat.label}</span>
                  {inUse && <span className="settings-cat-inuse">{t('categoryInUse')}</span>}
                  <button
                    className="settings-cat-move"
                    disabled={index === 0}
                    title={t('categoryMoveUp')}
                    aria-label={`${t('categoryMoveUp')}: ${cat.label}`}
                    onClick={() => handleMove(index, -1)}
                  >↑</button>
                  <button
                    className="settings-cat-move"
                    disabled={index === categories.length - 1}
                    title={t('categoryMoveDown')}
                    aria-label={`${t('categoryMoveDown')}: ${cat.label}`}
                    onClick={() => handleMove(index, 1)}
                  >↓</button>
                  <button
                    className="settings-cat-edit"
                    title={tc('edit')}
                    onClick={() => startEdit(cat)}
                  >✎</button>
                  <button
                    className="settings-cat-del"
                    disabled={inUse}
                    title={inUse ? t('categoryCannotDelete') : t('categoryDelete')}
                    onClick={() => handleDelete(cat.id)}
                  >✕</button>
                </div>
              )
            })}
          </div>

          <div className="settings-cat-add">
            <div className="settings-cat-add-row">
              <input
                className="input input-sm"
                placeholder={t('categoryNewPlaceholder')}
                value={newLabel}
                onChange={e => setNewLabel(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAdd()}
                maxLength={30}
                style={{ flex: 1, minWidth: 0 }}
              />
              <button
                className="btn btn-filled"
                style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem', flexShrink: 0 }}
                disabled={!newLabel.trim()}
                onClick={handleAdd}
              >{tc('add')}</button>
            </div>
            <div className="settings-palette">
              {COLOR_PALETTE.map(c => (
                <button
                  key={c}
                  className={`settings-swatch ${newColor === c ? 'selected' : ''}`}
                  style={{ background: c }}
                  onClick={() => setNewColor(c)}
                />
              ))}
            </div>
          </div>
        </div>

        {/* ── You ───────────────────────────────────────────────────────── */}
        <div className="settings-section">
          <div className="settings-label">{t('youLabel')}</div>
          <div className="settings-you-row">
            <span className="settings-you-label">{t('birthday')}</span>
            <BirthdayPicker
              value={birthday}
              onChange={onBirthdayChange}
              language={i18n.language}
              tc={tc}
            />
          </div>
        </div>

        {/* ── Lives ─────────────────────────────────────────────────────── */}
        {onOpenLives && (
          <div className="settings-section">
            <div className="settings-label">{tl('settingsLabel')}</div>
            <div className="settings-note">{tl('settingsNote')}</div>
            <div className="settings-backup-row">
              <button className="btn"
                style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
                onClick={onOpenLives}>{tl('manageLives')}</button>
              {onShareLives && (
                <button className="btn"
                  style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
                  onClick={onShareLives}>{tl('shareLives')}</button>
              )}
              {onImportLivesFile && (
                <button className="btn"
                  style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
                  onClick={() => importLivesRef.current?.click()}>{tl('importMerge')}</button>
              )}
              <input ref={importLivesRef} type="file" accept=".json"
                style={{ display: 'none' }} onChange={handleImportLivesChange} />
            </div>
          </div>
        )}

        {/* ── Cloud sync ────────────────────────────────────────────────── */}
        {(onOpenCloudSync || onOpenAutoBackup) && (
          <div className="settings-section">
            <div className="settings-label">{t('cloudLabel')}</div>
            <div className="settings-backup-row">
              {onOpenCloudSync && (
                <button className="btn"
                  style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
                  onClick={() => { onClose(); onOpenCloudSync() }}>{t('cloudSync')}</button>
              )}
              {onOpenAutoBackup && (
                <button className="btn"
                  style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
                  onClick={() => { onClose(); onOpenAutoBackup() }}>{t('autoBackup')}</button>
              )}
            </div>
          </div>
        )}

        {/* ── Data / backup ─────────────────────────────────────────────── */}
        <div className="settings-section">
          <div className="settings-label">{t('dataLabel')}</div>
          <div className="settings-backup-row">
            <button className="btn"
              style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
              onClick={onExportImage}>{t('exportImage')}</button>
            <button className="btn"
              style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
              onClick={onSaveBackup}>{t('saveBackup')}</button>
            <button className="btn"
              style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
              onClick={() => fileRef.current?.click()}>{t('restoreFromFile')}</button>
            <button className="btn"
              style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
              onClick={() => icsFileRef.current?.click()}>{t('importIcs')}</button>
            <input ref={fileRef} type="file" accept=".json"
              style={{ display: 'none' }} onChange={handleFileChange} />
            <input ref={icsFileRef} type="file" accept=".ics"
              style={{ display: 'none' }} onChange={handleIcsFileChange} />
          </div>
          {persisted === false && (
            <div className="settings-persist-notice">
              <span className="settings-note" style={{ marginTop: 0 }}>
                {t('persistNotice')}
              </span>
              <button
                className="btn"
                style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem', flexShrink: 0 }}
                onClick={handleRequestPersist}
              >{t('persistButton')}</button>
            </div>
          )}
          <p className="settings-note" style={{ marginTop: '0.5rem' }}>
            {t('icsNote')}
          </p>
        </div>

        <IntegrationSettings />

        {onOpenActivityLog && (
          <div className="settings-section">
            <button className="btn" style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
              onClick={() => { onClose(); onOpenActivityLog() }}>
              {t('activityLog')}
            </button>
            <p className="settings-note" style={{ marginTop: '0.4rem' }}>
              <Trans ns="settings" i18nKey="activityLogNote" components={{ kbd: <kbd /> }} />
            </p>
          </div>
        )}

        {/* ── Updates: the desktop builds that update themselves only
            (DesktopUpdateSection renders nothing anywhere else). */}
        <DesktopUpdateSection updater={desktopUpdater} />

        {/* ── Subscription — kept last so the license state is always at the
            bottom of the sheet. Shown on EVERY channel: on an ungated build
            (web/PWA, GitHub sideload APK, dev) licenseSource is 'channel' and
            the line reads "This build is fully unlocked." Without it a sideload
            user has no way to tell their build from the gated Play one — same
            applicationId, name, icon and version — which is exactly how a
            "the GitHub APK is showing me the paywall" report starts. The
            manage/purchase button stays gated: ungated builds have no IAPs. */}
        {licenseSource && (
          <div className="settings-section">
            <div className="settings-label">{tb('title')}</div>
            <div className="settings-license-line">
              {tb({
                lifetime:     'statusLifetime',
                subscription: 'statusSubscription',
                reviewer:     'statusReviewer',
                channel:      'statusChannel',
                none:         'statusNone',
              }[licenseSource] ?? 'statusNone')}
            </div>
            {onOpenSubscription && (
              <div className="settings-backup-row">
                <button className="btn"
                  style={{ fontSize: '0.75rem', padding: '0.4rem 0.85rem' }}
                  onClick={() => { onClose(); onOpenSubscription() }}>{tb('manage')}</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
