import React, { useState, useRef, useCallback, useEffect, useLayoutEffect } from 'react'
import { useTranslation } from 'react-i18next'
import Timeline          from './Timeline'
import { collectCssVariables, embeddedFontFaces } from './exportImageHelpers'
import { saveOrShareFile } from '../../native/saveFile'
import { shareToMilestoneDraft } from '../../native/shareDraft'
import StatsPanel        from '../stats/StatsPanel'
import AddMilestoneSheet from '../milestone/AddMilestoneSheet'
import MilestoneDetail   from '../milestone/MilestoneDetail'
import SettingsModal     from '../settings/SettingsModal'
import RestoreConfirm from '../settings/RestoreConfirm'
import HelpModal                from '../help/HelpModal'
import KeyboardShortcutsModal  from '../help/KeyboardShortcutsModal'
import SearchModal       from '../search/SearchModal'
import SummaryModal      from '../stats/SummaryModal'
import OnThisDayModal    from './OnThisDayModal'
import HiddenMilestonesModal from './HiddenMilestonesModal'
import IcsImportModal    from '../import/IcsImportModal'
import MinimapBar        from '../minimap/MinimapBar'
import TypewriterText    from '../ui/TypewriterText'
import { ZOOM_LEVELS, applyRecurFilter, halfSpanMs, pickWheelAxis, stepZoomLevel, wheelPanPx } from '../../utils/timeline'
import { getDefaultZoom, setDefaultZoom } from '../../utils/defaultZoom'
import { homeRangeOf } from '../../utils/homeRange'
import { expandAnnualDates } from '../../utils/recurrence'
import { loadCategories } from '../../utils/colors'
import { getMilestoneVisibility, precomputeEndpoints, filterChaptersByCategory } from '../../utils/visibility'
import { addMilestone, updateMilestone, deleteMilestone, uid } from '../../data/milestones'
import { buildBackup, readBackup, assertRestorable, restoreBackup, SharedFileRestoreError } from '../../data/backup'
import { MultipleLivesBlockedError } from '../../sync/lifeGate'
import * as undoHistory from '../../data/undoHistory'
import { createChapter, updateChapter, deleteChapter } from '../../data/chapters'
import { writeMilestoneTombstone } from '../../sync/tombstones'
import { getSyncEngine } from '../../sync/engine'
import { dirtyBirthday } from '../../sync/dirty'
import { readVaultConfig } from '../../sync/dbSync'
import { uploadMilestoneMedia, releaseMilestoneMedia, retainMilestoneMedia, isRealBlobHash, fetchThumbnailBytes } from '../../blobs/milestoneMedia.js'
import ChapterSheet from '../chapter/ChapterSheet'
import CloudSyncModal from '../sync/CloudSyncModal'
import SyncPassphraseModal from '../sync/SyncPassphraseModal'
import AutoBackupModal from '../sync/AutoBackupModal'
import { dbPutMedia, dbPutPhoto, dbDeletePhoto, dbGetPhoto, dbPut } from '../../data/db'
import { parseIcs }      from '../../utils/icsParser'
import * as audio from '../../utils/audio'
import { useIdleMode } from '../../hooks/useIdleMode.js'
import { enterFullscreen, exitFullscreen, isFullscreen } from '../../utils/fullscreen.js'
import { toggleTheme } from '../../utils/theme'
import { relativeLabel, ageAtDate, calendarYear } from '../../utils/dates'
import { onThisDayMilestones } from '../../utils/onThisDay'
import { useIntentPoller, localDay, lastglanceMilestoneId, inboundAlreadyHandled } from '../../hooks/useIntentPoller.js'
import { consumeWidgetLaunchTarget } from '../../native/widgetBridge.js'
import { emitCreateForMilestone, emitRescheduledNotify, emitStateNotify, isIntegrationEnabled } from '../../lib/intentsTransport.js'
import { isSyncing, SYNC_ERROR_I18N_KEYS } from '../../sync/status.js'
import { readNewerWriter } from '../../sync/writerStamp.js'
import { ME_LIFE_ID, newMilestoneLifeFields, newChapterLifeFields, lifeIdsOf, chapterLifeIds } from '../../data/lifeMembership'

// Compare Lives: the Lives this device has switched off there (Phase 6b).
const COMPARE_OFF_KEY = 'lifeglance-compare-off'

const sameLives = (a, b) => [...a].sort().join() === [...(b ?? a)].sort().join()
import { applyLivesChange, chapterLivesUpdate } from '../../data/lives'
import LifeSwitcher from '../lives/LifeSwitcher'
import LivesSheet from '../lives/LivesSheet'
import ImportSheet from '../lives/ImportSheet'
import ShareSheet from '../lives/ShareSheet'
import CompareView from '../compare/CompareView'
import { lifeName, lifeColor } from '../lives/lifeLabels'
import { appendActivityEntry } from '../../lib/intentsActivityLog.js'
import ActivityLogModal from '../dayglance/ActivityLogModal.jsx'
import { EVENTS } from '@glance-apps/intents'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { useWindowHeight } from '../../hooks/useWindowHeight'
import { SHORT_QUERY, NARROW_QUERY, textSizeFor } from '../../utils/viewport'

const YEAR_MS = 365.25 * 24 * 3600 * 1000

const TEXT_SIZES = {
  small:  '19px',
  normal: '22px',
  big:    '26px',
  bigger: '30px',
}

const ZOOM_ANIM_MS = 420

// Idle / "watch" mode: ambient auto-tour of the timeline.
const IDLE_DEFAULT_TIMEOUT_MS = 60000
const IDLE_TIMEOUT_OPTIONS = [
  { ms: 60000,  label: '1m'  },
  { ms: 120000, label: '2m'  },
  { ms: 300000, label: '5m'  },
  { ms: 600000, label: '10m' },
]

export default function TimelineView({ milestones, setMilestones, chapters, setChapters, allMilestones = milestones, allChapters = chapters, lives = [], currentLifeId = ME_LIFE_ID, onSwitchLife = () => {}, syncStatus, syncError, syncHalted, lastSynced, vaultSkipped, onOpenCloudSync, onOpenSubscription, licenseSource, desktopUpdater, demoLoaded, onClearDemo }) {
  const { t, i18n } = useTranslation('timeline')
  const { t: tdg } = useTranslation('dayglance')
  const { t: tc } = useTranslation('common')
  const { t: ts } = useTranslation('sync')
  const { t: tl } = useTranslation('lives')

  // Computed display labels (stable within a render, i18next t is referentially stable)
  const ZOOM_LABELS = {
    decades: t('zoomLabelDecades'),
    '30yr':  t('zoomLabel30yr'),
    years:   t('zoomLabelYears'),
    months:  t('zoomLabelMonths'),
    weeks:   t('zoomLabelWeeks'),
    custom:  t('zoomLabelCustom'),
    range:   t('zoomLabelRange'),
  }
  const RECUR_LABELS = {
    next:   t('recurLabelNext'),
    all:    t('recurLabelAll'),
    past:   t('recurLabelPast'),
    future: t('recurLabelFuture'),
  }

  // Opens at this device's default zoom (Settings; utils/defaultZoom.js).
  const [defaultZoom,   setDefaultZoomState] = useState(() => getDefaultZoom())
  const [zoom,          setZoom]          = useState(defaultZoom)
  const [zoomAnim,      setZoomAnim]      = useState('')
  const [filter,        setFilter]        = useState(new Set())
  const [addOpen,       setAddOpen]       = useState(false)
  const [shareDraft,    setShareDraft]    = useState(null)
  // Set when the Add sheet was seeded from a share, so closing it drains the next
  // queued share. The native side pops one share per consumeLaunchTarget() call
  // (it can only surface one at a time, since the app shows one Add sheet), so
  // without this the rest sit until the app is backgrounded and resumed again.
  const drainNextShareRef = useRef(false)
  // Lets closeSheet re-run the launch-target drain, which is defined inside the
  // mount-once effect below.
  const consumeNextTargetRef = useRef(null)
  const [editTarget,    setEditTarget]    = useState(null)
  const [detail,        setDetail]        = useState(null)
  // The user's own pick, or null while they have not made one: then the size
  // follows the window (utils/viewport.js), across a fold too.
  const [textSizeChoice, setTextSizeChoice] = useState(() => {
    const stored = localStorage.getItem('lifeglance-text-size')
    return stored in TEXT_SIZES ? stored : null
  })
  const [customYears,   setCustomYears]   = useState(15)
  const [pastIdx,       setPastIdx]       = useState(0)
  const [futureIdx,     setFutureIdx]     = useState(0)
  const [selectedId,    setSelectedId]    = useState(null)
  const [highlightsActive, setHighlightsActive] = useState(true)
  const [settingsOpen,  setSettingsOpen]  = useState(false)
  const [helpOpen,      setHelpOpen]      = useState(false)
  const [kbdOpen,       setKbdOpen]       = useState(false)
  const [searchOpen,    setSearchOpen]    = useState(false)
  const [viewMode,      setViewMode]      = useState('all')
  const [recurFilter,   setRecurFilter]   = useState('next')
  const [categories,    setCategories]    = useState(loadCategories)
  const [panMs,         setPanMs]         = useState(0)
  const compactHeader = useMediaQuery('(max-width: 1080px)')
  const [zoomOpen,      setZoomOpen]      = useState(false)
  const compactFilter = useMediaQuery('(max-width: 1200px)')
  const [filterOpen,    setFilterOpen]    = useState(false)
  const compactStats = useMediaQuery('(max-width: 768px), (max-height: 600px)')
  const ultraCompact = useMediaQuery(SHORT_QUERY)
  const narrow       = useMediaQuery(NARROW_QUERY)
  const textSize     = textSizeFor(textSizeChoice, useWindowHeight())
  const [idleAutoStart, setIdleAutoStart] = useState(
    () => localStorage.getItem('lifeglance-idle-autostart') !== 'off'
  )
  const [idleTimeoutMs, setIdleTimeoutMs] = useState(
    () => Number(localStorage.getItem('lifeglance-idle-timeout')) || IDLE_DEFAULT_TIMEOUT_MS
  )
  const [clustering,    setClustering]    = useState(
    () => localStorage.getItem('lifeglance-clustering') !== 'false'
  )
  const [chapterLanes,  setChapterLanes]  = useState(
    () => localStorage.getItem('lifeglance-chapter-lanes') === 'true'
  )
  const [swimlanes,     setSwimlanes]     = useState(
    () => localStorage.getItem('lifeglance-swimlanes') === 'true'
  )
  const [birthday,      setBirthday]      = useState(
    () => localStorage.getItem('lifeglance-birthday') || ''
  )

  // ── The Life on screen ───────────────────────────────────────────────────
  // `birthday` above is Me's (the Settings value). The timeline's ages use the
  // current Life's birth date, and stop at its death date. The switcher and the
  // Life-named breadcrumb appear only once there is a second Life, so someone
  // who never adds one sees the app exactly as before.
  const currentLife   = lives.find(l => l.id === currentLifeId) ?? { id: ME_LIFE_ID, name: 'Me' }
  const multiLife     = lives.length > 1
  // With a second Life the full header can be too wide for the switcher's
  // column (long zoom labels, e.g. German on a tablet). Then the header takes
  // its narrow layout until the window is wider than it was when that
  // happened, so the two layouts never flip back and forth.
  const [narrowBelow, setNarrowBelow] = useState(0)
  const [winW, setWinW] = useState(() => window.innerWidth)
  useEffect(() => {
    const on = () => setWinW(window.innerWidth)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  const narrowHeader = compactHeader || (multiLife && winW <= narrowBelow)
  const headerLeftRef = useRef(null)
  useEffect(() => {
    const el = headerLeftRef.current
    if (!el || narrowHeader || !multiLife) return
    const ro = new ResizeObserver(() => {
      // Room for the switcher at its smallest (avatar and ▾) and its padding.
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      if (el.clientWidth < rem * 3.8) setNarrowBelow(window.innerWidth)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [narrowHeader, multiLife])
  const lifeBirthday  = currentLifeId === ME_LIFE_ID ? birthday : (currentLife.birthDate || '')
  const lifeDeath     = currentLife.deathDate || ''
  // The Life's home range (utils/homeRange.js) is the zoom 'range', offered only
  // when the Life has one. Its place comes from its dates on every render, not
  // from panMs, which counts from now and would drift. What draws the timeline
  // gets it as a custom span; the first pan or zoom makes it one (handlePan).
  const homeRange     = React.useMemo(() => homeRangeOf(lives.find(l => l.id === currentLifeId)), [lives, currentLifeId])
  const onRange       = zoom === 'range' && !!homeRange
  const customHalfMs  = onRange ? homeRange.halfMs : customYears * YEAR_MS
  const viewPanMs     = onRange ? homeRange.centerMs - Date.now() : panMs
  const viewZoom      = zoom === 'range' ? 'custom' : zoom
  const zoomChoices   = homeRange ? [...ZOOM_LEVELS, 'custom', 'range'] : [...ZOOM_LEVELS, 'custom']
  const [livesSheet, setLivesSheet] = useState(null)   // null | 'list' | 'add' | 'restoreBlocked'
  const [restoring, setRestoring] = useState(null)     // { fileName, backup } waiting for the restore confirmation
  const [importing, setImporting] = useState(null)     // a backup read for Import and merge
  const [shareOpen, setShareOpen] = useState(false)
  // Compare Lives (Phase 6a): read-only rows of several Lives. This device
  // remembers which Lives were switched off (Phase 6b), so a Life added later
  // starts on; with fewer than two left on, every Life is shown.
  const [comparing, setComparing]   = useState(false)
  const [compareOff, setCompareOff] = useState(() => {
    try { const v = JSON.parse(localStorage.getItem(COMPARE_OFF_KEY) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
  })
  const [compareDetail, setCompareDetail] = useState(null)   // { m, life }
  const compareOn = lives.map(l => l.id).filter(id => !compareOff.includes(id))
  const compareSelected = compareOn.length >= 2 ? compareOn : lives.map(l => l.id)
  const birthDateOf = useCallback((l) => (l.id === ME_LIFE_ID ? birthday : l.birthDate), [birthday])
  // The main timeline's category and recurrence filters, over every Life.
  const compareMilestones = React.useMemo(
    () => applyRecurFilter(filter.size === 0 ? allMilestones : allMilestones.filter(m => filter.has(m.category)), recurFilter),
    [allMilestones, filter, recurFilter],
  )
  function toggleCompareLife(id) {
    const on = compareSelected.includes(id)
    if (on && compareSelected.length <= 2) return   // at least two stay on
    const off = on ? [...compareOff.filter(x => x !== id), id] : compareOff.filter(x => x !== id)
    setCompareOff(off)
    try { localStorage.setItem(COMPARE_OFF_KEY, JSON.stringify(off)) } catch { /* not remembered */ }
  }
  // Opening a chapter from compare (Phase 6b): it opens in that Life's own
  // timeline, drilled in; leaving the chapter returns to compare, with the Life
  // that was on screen before.
  const [drillFromCompare, setDrillFromCompare] = useState(null)   // { lifeId } | null
  const drillFromCompareRef = useRef(null)
  const compareSwitchRef = useRef(null)   // the Life a chapter from compare switched to
  function handleCompareChapter(chapter, life) {
    // CompareView hands back the display copy (an ongoing chapter given the
    // death date as its end): drill into the stored chapter.
    const stored = allChapters.find(c => c.id === chapter.id) ?? chapter
    const back = { lifeId: currentLifeId }
    drillFromCompareRef.current = back
    setDrillFromCompare(back)
    setComparing(false)
    if (life.id !== currentLifeId) {
      // This switch must not end the drill-in it is part of (see below).
      compareSwitchRef.current = life.id
      onSwitchLife(life.id)
    }
    handleChapterClick(stored)
  }
  // Compare needs a second Life: it is off whenever there is only one.
  const showCompare = comparing && lives.length > 1
  const [canUndo,       setCanUndo]       = useState(false)
  const [canRedo,       setCanRedo]       = useState(false)
  const [chapterSheetOpen, setChapterSheetOpen] = useState(false)
  const [editChapter,      setEditChapter]      = useState(null)
  const [drilledChapter,   setDrilledChapter]   = useState(null)
  const predrillRef        = useRef(null) // { zoom, customYears, panMs } — ref avoids stale-closure issues
  const [newlyAddedId,     setNewlyAddedId]     = useState(null)
  const [summaryOpen,      setSummaryOpen]      = useState(false)
  const [onThisDayOpen,    setOnThisDayOpen]    = useState(false)
  const [hiddenListOpen,   setHiddenListOpen]   = useState(false)
  const [activityLogOpen,  setActivityLogOpen]  = useState(false)
  const [icsImport,     setIcsImport]     = useState(null)  // { candidates, timedCount } | null
  const [toast,         setToast]         = useState(null)  // { message, type } | null
  const [mediaConfirm,  setMediaConfirm]  = useState(null)  // { data, existing, fileSize, remaining } | null
  const [cloudSyncOpen,   setCloudSyncOpen]   = useState(false)
  const [autoBackupOpen,  setAutoBackupOpen]  = useState(false)

  const timelineRef    = useRef(null)
  const zoomWrapRef    = useRef(null)
  const bodyRef        = useRef(null)
  const zoomRef        = useRef(zoom)
  const zoomLocked     = useRef(false)
  const customInputRef = useRef(null)
  // True while 'custom' zoom was entered via a pinch gesture (not a deliberate
  // tab/dropdown pick). Suppresses the custom-zoom input's autoFocus so a pinch
  // doesn't pop the mobile keyboard when it mounts that input.
  const pinchToCustomRef = useRef(false)
  const historyRef     = useRef(undoHistory.createHistory())   // see data/undoHistory.js
  const undoBusyRef    = useRef(false)  // one undo/redo step at a time
  const toastTimerRef  = useRef(null)
  const lastVaultSkipAtRef = useRef(null)

  // Per-row quarantine: when the sync engine skips undecryptable rows, surface a
  // transient toast. The durable count lives in the cloud sync settings panel.
  // Edge-triggered on the cycle timestamp so re-renders don't re-toast.
  useEffect(() => {
    if (!vaultSkipped?.at || vaultSkipped.at === lastVaultSkipAtRef.current) return
    lastVaultSkipAtRef.current = vaultSkipped.at
    showToast(ts('vaultSkippedToast', { count: vaultSkipped.count }), 'error')
  }, [vaultSkipped, ts])

  // Re-read categories/birthday after a GLANCEvault sync applied new bundle
  // values to storage. These live in component state (unlike milestones/chapters,
  // which the engine refreshes via setMilestones/setChapters), so without this
  // they'd stay stale until an app reload. Set only when changed so an idle sync
  // cycle doesn't trigger a needless re-render.
  useEffect(() => {
    const onSyncApplied = () => {
      setCategories(prev => {
        const next = loadCategories()
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next
      })
      setBirthday(prev => {
        const next = localStorage.getItem('lifeglance-birthday') || ''
        return prev === next ? prev : next
      })
    }
    window.addEventListener('lifeglance:sync-applied', onSyncApplied)
    return () => window.removeEventListener('lifeglance:sync-applied', onSyncApplied)
  }, [])

  // Another device synced with a newer lifeGLANCE (writerStamp.js). Say so once
  // per session: at startup if one was seen in the last 60 days, or as soon as
  // a sync first sees one. Until this device updates, it cannot show what the
  // newer version added (Lives), though it keeps that data intact.
  const newerWriterToldRef = useRef(false)
  useEffect(() => {
    const tell = () => {
      if (newerWriterToldRef.current) return
      newerWriterToldRef.current = true
      showToast(ts('newerVersionToast'), 'info')
    }
    if (readNewerWriter()) tell()
    window.addEventListener('lifeglance:newer-writer', tell)
    return () => window.removeEventListener('lifeglance:newer-writer', tell)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // First-restore confirmation: applyPayload fires 'lifeglance:restored' when a
  // previously-empty device receives milestones from the cloud. Surface a toast
  // so the user gets a definite "your timeline is here" signal instead of
  // watching the green dot and refreshing repeatedly to see if it worked (#253).
  useEffect(() => {
    const onRestored = (e) => {
      const count = e?.detail?.count
      if (count > 0) showToast(ts('restoredToast', { count }), 'success')
    }
    window.addEventListener('lifeglance:restored', onRestored)
    return () => window.removeEventListener('lifeglance:restored', onRestored)
  }, [ts])

  // Apply font size globally
  useEffect(() => {
    document.documentElement.style.fontSize = TEXT_SIZES[textSize]
  }, [textSize])
  function chooseTextSize(size) {
    setTextSizeChoice(size)
    localStorage.setItem('lifeglance-text-size', size)
  }

  useEffect(() => {
    if (!zoomOpen) return
    const close = () => setZoomOpen(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [zoomOpen])

  useEffect(() => {
    if (!filterOpen) return
    const close = () => setFilterOpen(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [filterOpen])

  // ── dayGLANCE intents integration (Phase 5) ───────────────────────────────────

  // Stable ref so poller callbacks always see current milestones without re-registering.
  const milestonesRef = useRef(milestones)
  useEffect(() => { milestonesRef.current = milestones }, [milestones])

  // Inbound: dayGLANCE pushed a new Goal → create a mirrored milestone here.
  const handleInboundCreate = useCallback(async (payload, event_id) => {
    if (!payload.title) return
    try {
      // Existing or deleted: a replayed create must not bring it back.
      if (inboundAlreadyHandled(event_id, milestonesRef.current)) return
      const m = await addMilestone({
        id:               event_id,
        title:            payload.title,
        date:             payload.due ? new Date(payload.due) : new Date(),
        date_precision:   'day',
        note:             payload.notes ?? '',
        dayglance_linked: true,
        // source_entity_id is the dayGLANCE task id for this goal
        dayglance_task_id: payload.source_entity_id ?? null,
      })
      setMilestones(prev => [...prev, m])
      recordHistory({ added: [m], removed: [], changed: [] })
      showToast(tdg('toastGoalAdded', { title: m.title }), 'success')
    } catch (err) {
      console.error('[intents] inbound create failed:', err)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Inbound: lastGLANCE People sent a contact as a timeline entry ("Sam
  // reached out", on the day it happened). A plain milestone, not linked to
  // dayGLANCE. The interaction id dedupes a re-delivery, as event_id would not
  // across two lastGLANCE devices.
  const handleInboundMilestone = useCallback(async (payload, event_id) => {
    if (!payload.title) return
    try {
      const id = lastglanceMilestoneId(payload, event_id)
      if (inboundAlreadyHandled(id, milestonesRef.current)) return
      const m = await addMilestone({
        id,
        title:          payload.title,
        date:           localDay(payload.due),
        date_precision: 'day',
        category:       'personal',
        note:           payload.notes ?? '',
      })
      setMilestones(prev => [...prev, m])
      recordHistory({ added: [m], removed: [], changed: [] })
    } catch (err) {
      console.error('[intents] inbound lastGLANCE milestone failed:', err)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Inbound: dayGLANCE notifying of a state change on one of our milestones.
  const handleInboundNotify = useCallback(async (payload) => {
    const { event, source_entity_id, due, completed_at, title } = payload
    const current = milestonesRef.current.find(m => m.id === source_entity_id)
    if (!current) return

    try {
      if (event === EVENTS.COMPLETED) {
        const updated = await updateMilestone(current.id, {
          dayglance_completed:    true,
          dayglance_completed_at: completed_at ?? new Date().toISOString(),
        }, current)
        setMilestones(prev => prev.map(m => m.id === current.id ? updated : m))
        showToast(tdg('toastGoalCompleted', { title: current.title }), 'success')

      } else if (event === EVENTS.RESCHEDULED && due) {
        const updated = await updateMilestone(current.id, { date: new Date(due) }, current)
        setMilestones(prev => prev.map(m => m.id === current.id ? updated : m))

      } else if (event === EVENTS.UPDATED && title && title !== current.title) {
        const updated = await updateMilestone(current.id, { title }, current)
        setMilestones(prev => prev.map(m => m.id === current.id ? updated : m))

      } else if (event === EVENTS.DELETED) {
        showToast(tdg('toastGoalDeleted', { title: current.title }), 'info')

      } else if (event === EVENTS.UNCOMPLETED) {
        const updated = await updateMilestone(current.id, {
          dayglance_completed:    false,
          dayglance_completed_at: null,
        }, current)
        setMilestones(prev => prev.map(m => m.id === current.id ? updated : m))
      }
    } catch (err) {
      console.error('[intents] inbound notify handler failed:', err)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const intentsConfig = isIntegrationEnabled()
    ? JSON.parse(localStorage.getItem('lifeglance-intents-config') || '{}')
    : null

  useIntentPoller({
    onInboundCreate:  handleInboundCreate,
    onInboundNotify:  handleInboundNotify,
    onInboundMilestone: handleInboundMilestone,
    onActivityEntry:  appendActivityEntry,
    intervalMin:      intentsConfig?.pollIntervalMin ?? 2,
  })

  // ── Zoom ─────────────────────────────────────────────────────────────────────
  // What is on screen as of the last commit, for timers and the pan callback.
  const viewStateRef = useRef(null)
  useLayoutEffect(() => {
    viewStateRef.current = { homeRange, halfMs: halfSpanMs(viewZoom, customHalfMs), panMs: viewPanMs }
  })
  // Set once the user (or a launch target) has moved the view, so Lives that
  // load late do not move it back to the home range.
  const viewMovedRef = useRef(false)

  // Every zoom change goes through here: zoomRef has to be right at once, since
  // a pan can arrive before the next render.
  const applyZoom = useCallback((z) => { zoomRef.current = z; setZoom(z) }, [])

  // Show the Life's home range. jumpToPan first: it ends a smooth pan still
  // running, whose next frame would leave the range again.
  const showHomeRange = useCallback((range) => {
    timelineRef.current?.jumpToPan(range.centerMs - Date.now())
    setViewMode('all')
    applyZoom('range')
  }, [applyZoom])

  // Picking another view on the home range goes to today, since the range may be
  // centered far from it. Zooming a step (keepPlace) stays on what is on screen.
  const handleZoom = useCallback((newZoom, { keepPlace = false } = {}) => {
    if (newZoom === zoomRef.current) return
    viewMovedRef.current = true
    pinchToCustomRef.current = false // deliberate zoom pick → the custom input may autofocus
    const target = newZoom === 'range' ? viewStateRef.current.homeRange?.halfMs : halfSpanMs(newZoom, customYears * YEAR_MS)
    setZoomAnim(target > viewStateRef.current.halfMs ? 'zooming-out' : 'zooming-in')
    setTimeout(() => {
      setZoomAnim('')
      const { homeRange: range, panMs: pan } = viewStateRef.current
      if (newZoom === 'range') {
        if (range) showHomeRange(range)
        return
      }
      if (zoomRef.current === 'range') setPanMs(keepPlace ? pan : 0)
      applyZoom(newZoom)
    }, ZOOM_ANIM_MS)
  }, [customYears, applyZoom, showHomeRange])

  const handleZoomRef = useRef(handleZoom)
  useEffect(() => { handleZoomRef.current = handleZoom }, [handleZoom])

  // One level in (1) or out (-1) from what is on screen. False at the end.
  const stepZoom = useCallback((dir) => {
    const next = stepZoomLevel(zoomRef.current, dir, viewStateRef.current.halfMs)
    if (next) handleZoomRef.current(next, { keepPlace: true })
    return !!next
  }, [])

  // Every pan from the timeline, the minimap and compare. On the home range it
  // becomes a custom zoom of the same span, except for a move too small to see
  // (a click on a card arrives as one).
  const handlePan = useCallback((newPanMs) => {
    if (zoomRef.current === 'range') {
      const { halfMs, panMs: shown } = viewStateRef.current
      if (Math.abs(newPanMs - shown) < halfMs * 0.004) return
      pinchToCustomRef.current = true
      setCustomYears(halfMs / YEAR_MS)
      applyZoom('custom')
    }
    viewMovedRef.current = true
    setPanMs(newPanMs)
  }, [applyZoom])

  // The range on screen was turned off or removed: stay where it was. (On a
  // switch to a Life without one, "Switching Lives" below picks the view.)
  const lastRangeRef = useRef(null)
  useLayoutEffect(() => {
    if (onRange) { lastRangeRef.current = { ...homeRange, lifeId: currentLifeId }; return }
    const last = lastRangeRef.current
    if (zoomRef.current !== 'range' || last?.lifeId !== currentLifeId) return
    pinchToCustomRef.current = true
    setCustomYears(last.halfMs / YEAR_MS)
    setPanMs(last.centerMs - Date.now())
    applyZoom('custom')
  }, [onRange, homeRange, currentLifeId, applyZoom])

  // Wheel: vertical scroll / trackpad pinch steps the zoom; a horizontal swipe,
  // tilt wheel or Shift+wheel pans continuously. The axis is picked per gesture
  // (pickWheelAxis) so one swipe never does both. Non-passive so preventDefault
  // also stops the browser's horizontal-swipe back/forward navigation.
  useEffect(() => {
    const el = zoomWrapRef.current
    if (!el) return
    let gesture = null
    const onWheel = (e) => {
      e.preventDefault()
      gesture = pickWheelAxis(e, gesture, performance.now())
      if (gesture.axis === 'pan') {
        timelineRef.current?.panByPx(wheelPanPx(e, el.clientWidth))
        return
      }
      if (gesture.axis !== 'zoom' || e.deltaY === 0) return
      if (zoomLocked.current) return
      if (!stepZoom(e.deltaY < 0 ? 1 : -1)) return
      zoomLocked.current = true
      setTimeout(() => { zoomLocked.current = false }, ZOOM_ANIM_MS + 60)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [stepZoom])

  // Pinch-to-zoom: the timeline reports an absolute half-span (ms) and pan
  // offset per gesture frame. Drive the continuous 'custom' zoom directly (no
  // stepped animation), the same path drill-to-chapter uses to enter custom.
  const handlePinch = useCallback((halfMs, newPanMs) => {
    pinchToCustomRef.current = true // entered custom via pinch → don't autofocus (no keyboard pop)
    viewMovedRef.current = true
    applyZoom('custom')
    setCustomYears(halfMs / YEAR_MS)
    setPanMs(newPanMs)
  }, [applyZoom])

  // ── Visibility precomputation ─────────────────────────────────────────────────
  // Precompute endpoint data once per chapters change. This is O(chapters × members)
  // and avoids re-scanning chapters for every milestone on every render.
  const visibilityPrecomputed = React.useMemo(() => precomputeEndpoints(chapters), [chapters])

  // ── Filter ───────────────────────────────────────────────────────────────────
  const presentCategories = categories.filter(cat =>
    milestones.some(m => m.category === cat.id) || chapters.some(c => c.category === cat.id)
  )
  const hasRecurring = milestones.some(m => m.recurrence_id)
  const categoryFiltered = filter.size === 0 ? milestones : milestones.filter(m => filter.has(m.category))

  function toggleCategoryFilter(catId) {
    setFilter(prev => {
      const next = new Set(prev)
      if (next.has(catId)) next.delete(catId)
      else next.add(catId)
      if (presentCategories.every(c => next.has(c.id))) return new Set()
      return next
    })
  }
  const recurFiltered = applyRecurFilter(categoryFiltered, recurFilter)
  // Apply cascade visibility — hidden milestones are excluded entirely from the
  // main timeline render (no layout space, not in the DOM, not hoverable).
  const filteredMilestones = recurFiltered.filter(m =>
    getMilestoneVisibility(m, chapters, visibilityPrecomputed, 'main').visible
  )

  function cycleRecurFilter() {
    setRecurFilter(f => ({ next: 'all', all: 'past', past: 'future', future: 'next' }[f]))
  }

  // Milestones explicitly hidden from the main timeline. They have no card to tap,
  // so the "N hidden" button + list is the way to reach them and un-hide (issue
  // #192). Independent of the category filter — it's a management view of all of
  // them. (Cascade-hidden milestones are reachable by drilling into their chapter.)
  const hiddenMilestones = milestones.filter(m => m.mainTimelineVisibility === 'hidden')

  // ── "On this day" — milestones that share today's month (and day if precision allows) ──
  const onThisDayItems = React.useMemo(() => onThisDayMilestones(milestones), [milestones])

  // ── Past / future for stat panel ─────────────────────────────────────────────
  const now    = new Date()
  const past   = [...filteredMilestones]
    .filter(m => new Date(m.date) < now)
    .sort((a, b) => new Date(b.date) - new Date(a.date))
  const future = [...filteredMilestones]
    .filter(m => new Date(m.date) >= now)
    .sort((a, b) => new Date(a.date) - new Date(b.date))

  // Clamp indices when lists shrink
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep the index inside the list when it shrinks
    setPastIdx(i => Math.min(i, Math.max(0, past.length - 1)))
  }, [past.length])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep the index inside the list when it shrinks
    setFutureIdx(i => Math.min(i, Math.max(0, future.length - 1)))
  }, [future.length])

  const highlightedIds = highlightsActive
    ? new Set([past[pastIdx]?.id, future[futureIdx]?.id].filter(Boolean))
    : new Set()

  // ── Stat panel navigation (shared by buttons, keyboard, and swipe) ───────────
  function handlePastNav(i) {
    const clamped = Math.max(0, Math.min(i, past.length - 1))
    setPastIdx(clamped)
    setSelectedId(null)
    setHighlightsActive(true)
    const m = past[clamped]
    if (m) timelineRef.current?.panToMs(new Date(m.date).getTime())
  }

  function handleFutureNav(i) {
    const clamped = Math.max(0, Math.min(i, future.length - 1))
    setFutureIdx(clamped)
    setSelectedId(null)
    setHighlightsActive(true)
    const m = future[clamped]
    if (m) timelineRef.current?.panToMs(new Date(m.date).getTime())
  }

  // ── Milestone click: first click selects + centers, second opens detail ───────
  function handleMilestoneClick(m) {
    if (highlightsActive && selectedId === m.id) {
      setDetail(m)
    } else {
      setSelectedId(m.id)
      setHighlightsActive(true)
      timelineRef.current?.panToMs(new Date(m.date).getTime())
      const pastI = past.findIndex(p => p.id === m.id)
      if (pastI !== -1) {
        setPastIdx(pastI)
      } else {
        const futureI = future.findIndex(f => f.id === m.id)
        if (futureI !== -1) setFutureIdx(futureI)
      }
    }
  }

  // ── Jump to today ─────────────────────────────────────────────────────────────
  function handleJumpToToday() {
    timelineRef.current?.resetPan()
    setPastIdx(0)
    setFutureIdx(0)
    setSelectedId(null)
    setHighlightsActive(true)
  }

  // ── Cluster click: zoom in one level and pan to cluster centre ───────────────
  function handleClusterClick(clusterCenterMs) {
    timelineRef.current?.panToMs(clusterCenterMs)
    stepZoom(1)
  }

  // ── Search select ────────────────────────────────────────────────────────────
  function handleSearchSelect(m) {
    setSearchOpen(false)
    setSelectedId(m.id)
    setHighlightsActive(true)
    timelineRef.current?.panToMs(new Date(m.date).getTime())
    // Open the detail sheet too, so a selected result — including a hidden
    // milestone with no card on the timeline — is directly viewable/editable.
    setDetail(m)
    const pastI = past.findIndex(p => p.id === m.id)
    if (pastI !== -1) {
      setPastIdx(pastI)
    } else {
      const futureI = future.findIndex(f => f.id === m.id)
      if (futureI !== -1) setFutureIdx(futureI)
    }
  }

  // Widgets and GLANCElauncher show Me, so a target from one is looked up in
  // every Life and opened in Me when the Life on screen doesn't hold it; the
  // switch comes first, and the effect below opens it once Me is on screen.
  // A ref for the mount-time listener, so it always runs this render's copy.
  const pendingTargetRef = useRef(null)
  const openTargetRef = useRef(null)
  openTargetRef.current = (target) => {
    const chapter = target.chapterId ? chapters.find(c => c.id === target.chapterId) : null
    const m = target.milestoneId ? milestones.find(x => x.id === target.milestoneId) : null
    if (!chapter && !m) {
      const known = target.chapterId
        ? allChapters.some(c => c.id === target.chapterId)
        : allMilestones.some(x => x.id === target.milestoneId)
      if (known && currentLifeId !== ME_LIFE_ID) {
        pendingTargetRef.current = target
        onSwitchLife(ME_LIFE_ID)
      }
      return
    }
    setComparing(false)
    // Watch mode left running when the app was last left would carry the view
    // on past the target. Ending it glides back to the view before it, which
    // would outlast a chapter's zoom, so go straight there.
    if (idle.active) {
      const before = preIdleRef.current
      idle.stop()
      if (before) timelineRef.current?.jumpToPan(before.panMs)
    }
    if (chapter) {
      setDetail(null)
      // A second tap on the chapter already open leaves it open.
      if (drilledChapter?.id === chapter.id) return
      if (drilledChapter) exitDrillIn(true)
      openChapterRef.current = chapter
      setOpenChapterTick(n => n + 1)
      return
    }
    setSelectedId(m.id)
    setHighlightsActive(true)
    timelineRef.current?.panToMs(new Date(m.date).getTime())
    setDetail(m)
  }
  // A chapter opens on the render after any chapter open before it has closed,
  // so the view saved for leaving it is the timeline's own.
  const openChapterRef = useRef(null)
  const [openChapterTick, setOpenChapterTick] = useState(0)
  useEffect(() => {
    const chapter = openChapterRef.current
    openChapterRef.current = null
    if (chapter) handleChapterClick(chapter)
  }, [openChapterTick]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Widget deep-link ──────────────────────────────────────────────────────────
  // A home-screen widget tap (or a tap in GLANCElauncher) launches the app with a
  // pending milestone or chapter target.
  // Consume it on mount and on every resume (the native side clears it once read),
  // then center and open that milestone's detail. (milestonesRef is declared above.)
  useEffect(() => {
    const handleTarget = async () => {
      const target = await consumeWidgetLaunchTarget()
      if (!target) return
      if (target.action === 'new') {   // quick-add widget / tile / app shortcut
        setEditTarget(null)
        setAddOpen(true)
        return
      }
      if (target.action === 'search') {   // "Search" app shortcut
        setSearchOpen(true)
        return
      }
      if (target.share) {                 // shared a link/text from another app
        const d = shareToMilestoneDraft(target.share)
        if (!d) return
        setEditTarget(null)
        setShareDraft(d)
        setAddOpen(true)
        // More may be queued behind this one; closeSheet drains the next.
        drainNextShareRef.current = true
        return
      }
      openTargetRef.current(target)
    }
    consumeNextTargetRef.current = handleTarget
    handleTarget()
    const onShow = () => { if (document.visibilityState === 'visible') handleTarget() }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [])

  // ── View mode ────────────────────────────────────────────────────────────────
  function handleViewMode(mode) {
    handlePan(0)   // also leaves the home range
    if (zoomRef.current === 'range') { applyZoom('custom'); setCustomYears(customHalfMs / YEAR_MS) }
    setViewMode(mode)
    setPanMs(0)
    if (timelineRef.current) timelineRef.current.resetPan()
  }

  // ── Undo / redo ───────────────────────────────────────────────────────────────
  // Delta-based (data/undoHistory.js): each entry holds only what one action
  // changed, and undo/redo replay that change through the normal data-layer
  // writes. Attachments are outside the history and are never touched.
  //
  // Only refs and state setters are used here, so the copies captured by the
  // useCallback([]) intent handlers stay correct.

  function recordHistory(entry) {
    const h = historyRef.current
    undoHistory.record(h, entry)
    setCanUndo(undoHistory.canUndo(h))
    setCanRedo(undoHistory.canRedo(h))
  }

  // prevMs is the timeline just before the action; it defaults to this render's
  // milestones, which is what every non-callback caller builds newMs from.
  function pushHistory(newMs, prevMs = milestones) {
    recordHistory(undoHistory.diffMilestones(prevMs, newMs))
  }

  async function stepHistory(step) {
    if (undoBusyRef.current) return
    undoBusyRef.current = true
    try {
      const h = historyRef.current
      const colorFor = (categoryId) => categories.find(c => c.id === categoryId)?.color
      const result = await step(h, { colorFor })
      if (!result) return
      setMilestones(prev => undoHistory.applyResult(prev, result))
      setCanUndo(undoHistory.canUndo(h))
      setCanRedo(undoHistory.canRedo(h))
      // Keep the vault's blob reference counts in step, as delete does.
      if (readVaultConfig()) {
        for (const m of result.removed) releaseMilestoneMedia(m).catch(() => {})
        for (const m of result.reinstated) retainMilestoneMedia(m).catch(() => {})
      }
      getSyncEngine()?.upload()
    } catch (err) {
      console.error('Undo/redo failed:', err)
    } finally {
      undoBusyRef.current = false
    }
  }

  const handleUndo = () => stepHistory(undoHistory.undo)
  const handleRedo = () => stepHistory(undoHistory.redo)

  // ── Switching Lives ───────────────────────────────────────────────────────
  // Undo history belongs to the Life it was made in, so it is cleared whenever
  // the Life on screen changes (a switch, or the current Life being deleted),
  // and a chapter drill-in from the previous Life is left.
  const shownLifeRef = useRef(currentLifeId)
  useEffect(() => {
    if (shownLifeRef.current === currentLifeId) return
    shownLifeRef.current = currentLifeId
    historyRef.current = undoHistory.createHistory()
    setCanUndo(false)
    setCanRedo(false)
    // Opening a chapter from compare switches to its Life and drills in at once.
    const fromCompare = compareSwitchRef.current === currentLifeId
    compareSwitchRef.current = null
    if (drilledChapter && !fromCompare) exitDrillIn(true)
    // The home range is the Life's own: go to the new Life's, or from the old
    // Life's back to the default view. Compare, and a chapter opened from it,
    // keep the view they have.
    if (fromCompare || showCompare || !homeShownRef.current) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the view follows the Life, once per switch
    if (homeRange) showHomeRange(homeRange)
    else if (zoomRef.current === 'range') {
      timelineRef.current?.jumpToPan(0)
      setPanMs(0)
      applyZoom(defaultZoom)
    }
  }, [currentLifeId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Open on the home range, once, when the Lives have loaded: they arrive after
  // the first render, and with them the Life this device last had on screen.
  const homeShownRef = useRef(false)
  useLayoutEffect(() => {
    if (homeShownRef.current || !lives.length) return
    homeShownRef.current = true
    if (homeRange && !viewMovedRef.current) showHomeRange(homeRange)
  }, [lives]) // eslint-disable-line react-hooks/exhaustive-deps

  // A launch target that needed a switch to Me: after the switch above, which
  // may have moved the view to Me's home range.
  useEffect(() => {
    const target = pendingTargetRef.current
    if (!target || currentLifeId !== ME_LIFE_ID) return
    pendingTargetRef.current = null
    openTargetRef.current(target)
  }, [currentLifeId])

  function handleSwitchLife(id) {
    if (id === currentLifeId) return
    onSwitchLife(id)
    const life = lives.find(l => l.id === id)
    if (life) showToast(tl('nowViewing', { name: lifeName(life, tl) }), 'info')
  }

  // ── Keyboard shortcuts ────────────────────────────────────────────────────────
  // Use a ref so the listener is registered once but always sees fresh state
  const keyStateRef = useRef(null)
  keyStateRef.current = {
    pastIdx, futureIdx, past, future, zoom,
    addOpen, detail, settingsOpen, helpOpen, kbdOpen, searchOpen, chapterSheetOpen, drilledChapter, activityLogOpen,
    handlePastNav, handleFutureNav, handleJumpToToday, handleViewMode, closeSheet,
    handleUndo, handleRedo, canUndo, canRedo,
    clustering, setClustering,
    exitDrillIn, openChapterCreate,
    comparing: showCompare, setComparing, multiLife, compareDetail, setCompareDetail, restoring,
  }

  useEffect(() => {
    function onKey(e) {
      // Allow Escape through even when an input is focused (to close modals)
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) && e.key !== 'Escape') return
      // Blur focused buttons so keyboard shortcuts work after clicking UI elements.
      // Exception: Space on a button should still activate it (handled per-case below).
      if (e.target.tagName === 'BUTTON' && e.key !== ' ' && e.key !== 'Enter') {
        e.target.blur()
      }
      audio.init()   // unlock AudioContext on first keystroke (idempotent)
      const s = keyStateRef.current
      const anyModal = s.addOpen || !!s.detail || !!s.compareDetail || s.settingsOpen || s.helpOpen || s.kbdOpen || s.searchOpen || s.chapterSheetOpen || !!s.restoring
      const anyDrillIn = !!s.drilledChapter

      switch (e.key) {
        case 'ArrowLeft': {
          if (anyModal) break
          e.preventDefault()
          if (s.past.length > 0) {
            audio.playNavTick(false)
            s.handlePastNav((s.pastIdx + 1) % s.past.length)
          }
          break
        }
        case 'ArrowRight': {
          if (anyModal) break
          e.preventDefault()
          if (s.future.length > 0) {
            audio.playNavTick(true)
            s.handleFutureNav((s.futureIdx + 1) % s.future.length)
          }
          break
        }
        case 'ArrowUp': {
          if (anyModal) break
          e.preventDefault()
          stepZoom(1)
          break
        }
        case 'ArrowDown': {
          if (anyModal) break
          e.preventDefault()
          stepZoom(-1)
          break
        }
        case 't': case 'T': {
          if (anyModal) break
          s.handleJumpToToday()
          break
        }
        case 'e': case 'E': {
          if (anyModal) break
          handleExportImage()
          break
        }
        case 'v': case 'V': {
          // Compare Lives, and back (Phase 6a).
          if (anyModal || anyDrillIn || !s.multiLife) break
          e.preventDefault()
          s.setComparing(c => !c)
          break
        }
        case 'n': {
          if (s.settingsOpen || !!s.detail || s.comparing) break   // compare is read-only
          if (!s.addOpen) { e.preventDefault(); setAddOpen(true) }
          break
        }
        case 'N': {
          if (anyModal || s.comparing) break
          e.preventDefault()
          s.openChapterCreate()
          break
        }
        case 's': case 'S': {
          if (s.addOpen || !!s.detail || s.helpOpen) break
          if (!s.settingsOpen) setSettingsOpen(true)
          break
        }
        case 'c': case 'C': {
          if (anyModal) break
          if (s.zoom === 'custom') {
            customInputRef.current?.focus()
          } else {
            handleZoomRef.current('custom')
            // autoFocus fires when the input mounts
          }
          break
        }
        case 'p': case 'P': {
          if (anyModal) break
          s.handleViewMode('past')
          break
        }
        case 'a': case 'A': {
          if (anyModal) break
          s.handleViewMode('all')
          break
        }
        case 'f': case 'F': {
          if (anyModal) break
          s.handleViewMode('future')
          break
        }
        case 'l':
        case 'L':
          if (s.addOpen || !!s.detail || s.settingsOpen || s.helpOpen || s.searchOpen) break
          if (isIntegrationEnabled()) setActivityLogOpen(v => !v)
          break
        case '/': {
          e.preventDefault() // prevent browser Quick Find (Firefox etc.) regardless
          if (s.addOpen || !!s.detail || s.settingsOpen || s.helpOpen) break
          if (!s.searchOpen) setSearchOpen(true)
          break
        }
        case '?': {
          if (s.addOpen || !!s.detail || s.settingsOpen || s.helpOpen || s.searchOpen) break
          if (!s.kbdOpen) setKbdOpen(true)
          break
        }
        case '1': case '2': case '3': case '4': case '5':
        case '6': case '7': case '8': case '9': {
          if (anyModal) break
          e.preventDefault()
          const num = parseInt(e.key, 10)
          setCustomYears(num)
          if (s.zoom === 'custom') {
            customInputRef.current?.focus()
          } else {
            handleZoomRef.current('custom')
            // autoFocus fires when the input mounts after the zoom animation
          }
          break
        }
        case ' ': {
          if (anyModal) break
          if (e.target.tagName === 'BUTTON') break  // let Space activate focused buttons normally
          e.preventDefault()
          const next = !s.clustering
          s.setClustering(next)
          localStorage.setItem('lifeglance-clustering', String(next))
          break
        }
        case 'm': case 'M': {
          if (anyModal) break
          audio.toggleMuted()
          break
        }
        case 'd': case 'D': {
          if (anyModal) break
          toggleTheme()
          break
        }
        case 'z': case 'Z': {
          if (anyModal) break
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault()
            if (e.shiftKey) { if (s.canRedo) s.handleRedo() }
            else            { if (s.canUndo) s.handleUndo() }
          }
          break
        }
        case 'y': case 'Y': {
          if (anyModal) break
          if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
            e.preventDefault()
            if (s.canRedo) s.handleRedo()
          }
          break
        }
        case 'Escape': {
          if (s.restoring) break   // RestoreConfirm closes itself
          if (customInputRef.current && document.activeElement === customInputRef.current) {
            customInputRef.current.blur()
            if (!anyDrillIn) break
            // If drilled in, fall through and exit drill-in after blurring the input.
          }
          if (s.detail)                { setDetail(null); break }
          if (s.compareDetail)         { s.setCompareDetail(null); break }
          if (s.addOpen)               { s.closeSheet(); break }
          if (s.chapterSheetOpen)      { setChapterSheetOpen(false); setEditChapter(null); break }
          if (s.settingsOpen)          { setSettingsOpen(false); break }
          if (s.helpOpen)              { setHelpOpen(false); break }
          if (s.kbdOpen)               { setKbdOpen(false); break }
          if (s.searchOpen)            { setSearchOpen(false); break }
          if (s.activityLogOpen)        { setActivityLogOpen(false); break }
          if (anyDrillIn)              { s.exitDrillIn(); break }
          if (s.comparing)             { s.setComparing(false); break }
          break
        }
        default: break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- stable: reads fresh values from keyStateRef

  // ── Helpers ──────────────────────────────────────────────────────────────────
  function fmtBytes(n) {
    if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`
    if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
    return `${(n / 1024 ** 3).toFixed(1)} GB`
  }

  // ── Toast ────────────────────────────────────────────────────────────────────
  function showToast(message, type = 'error') {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setToast({ message, type })
    toastTimerRef.current = setTimeout(() => setToast(null), 5000)
  }

  // Phase 8: when vault sync is on, upload a newly-attached file's bytes (+ a
  // thumbnail for image/video) to the GLANCEvault blob store and point the
  // milestone's reference slots at the REAL content hashes. BLOBS-BEFORE-
  // REFERENCE: the slots are written — via updateMilestone, which BUMPS updated_at
  // so the now-non-deterministic hashes propagate by LWW — only after both blobs
  // are confirmed stored. Clean-fail: on thumbnail-generation or upload failure
  // the milestone keeps its local media with placeholder slots (nothing
  // half-written); the vault reference just isn't established yet, and is
  // retriable. No-op when vault is off (local/WebDAV path unchanged).
  async function establishVaultMediaRefs(milestone, file, slot) {
    if (!file || !readVaultConfig()) return milestone
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      // Bound the upload so a stuck request surfaces as a retriable error instead
      // of hanging silently (the slot is never left half-written).
      const withTimeout = (p, ms) =>
        Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`upload timed out after ${Math.round(ms / 1000)}s`)), ms))])
      const { fullHash, thumbHash } = await withTimeout(uploadMilestoneMedia({ bytes, mimeType: file.type }), 120000)
      const updates = slot === 'photo' ? { photo_id: fullHash } : { media_id: fullHash }
      if (thumbHash) updates.thumbnail_id = thumbHash
      return await updateMilestone(milestone.id, updates, milestone)
    } catch (err) {
      // Kept local, retriable, slots left as placeholders. Surface the reason so a
      // release build isn't a silent no-op.
      console.error('[media] vault blob sync deferred (kept local, retriable):', err)
      const name = err?.name || 'Error'
      const message = err?.message || String(err)
      showToast(`Media sync deferred: ${name}: ${message}`, 'error')
      return milestone
    }
  }

  // Establish vault blob refs in the BACKGROUND after the milestone is already
  // shown locally (snappy UI), then refresh just that milestone in state with the
  // real-hash slots. Chains photo then media so the second write builds on the
  // first (no slot clobber). No-op when vault is off or no new file was attached.
  function backgroundEstablishMedia(milestone, photoFile, mediaFile) {
    if (!readVaultConfig() || (!photoFile && !mediaFile)) return
    ;(async () => {
      let m = milestone
      if (photoFile) m = await establishVaultMediaRefs(m, photoFile, 'photo')
      if (mediaFile) m = await establishVaultMediaRefs(m, mediaFile, 'media')
      if (m !== milestone) setMilestones(prev => prev.map(x => (x.id === m.id ? m : x)))
    })().catch(err => console.warn('[media] establish failed:', err))
  }

  // ── CRUD ─────────────────────────────────────────────────────────────────────
  async function executeSave(data, existing) {
    // photoFile / photoRemoved / mediaFile / mediaRemoved are transfer-only fields
    // from the form — strip them before passing to the data layer and handle blob
    // persistence here.
    const { mediaFile, mediaRemoved, photoFile, photoRemoved, chapterIds: chapterIdsIn, closeChapterIds,
            trackAsDayglanceGoal, applyToSeries, lifeIds, ...milestoneData } = data
    // Lives the milestone belongs to: the sheet's choice when it offers one,
    // else the Life on screen. Chapter suggestions are this Life's chapters, so
    // each applies only if the milestone shares a Life with that chapter (a
    // shared chapter may still take it after the Life on screen is unchecked).
    const newLives = lifeIds ?? [currentLifeId]
    const chapterIds = (chapterIdsIn ?? []).filter(id => {
      const ch = chapters.find(c => c.id === id)
      return ch && chapterLifeIds(ch).some(l => newLives.includes(l))
    })
    const newMediaType = mediaFile
      ? (mediaFile.type.startsWith('video/') ? 'video' : 'audio')
      : null

    try {
      if (existing) {
        const mediaType = mediaFile    ? newMediaType
                        : mediaRemoved ? null
                        : (existing.media_type ?? null)
        const hasPhoto  = photoFile    ? true
                        : photoRemoved ? false
                        : (existing.has_photo ?? false)
        const mediaId   = mediaFile    ? existing.id
                        : mediaRemoved ? null
                        : (existing.media_id ?? (existing.media_type ? existing.id : null))
        const photoId   = photoFile    ? `${existing.id}-photo`
                        : photoRemoved ? null
                        : (existing.photo_id ?? (existing.has_photo ? `${existing.id}-photo` : null))
        let updated = await updateMilestone(existing.id, { ...milestoneData, media_type: mediaType, has_photo: hasPhoto, media_id: mediaId, photo_id: photoId }, existing)
        // Lives changed in the sheet: one op per Life, adds before removes so
        // the milestone never passes through having none. Removing a Life also
        // takes it out of that Life's chapters, so reload the full lists then.
        const livesBefore = lifeIdsOf(existing)
        const livesChange = lifeIds
          ? { added: lifeIds.filter(id => !livesBefore.includes(id)), removed: livesBefore.filter(id => !lifeIds.includes(id)) }
          : { added: [], removed: [] }
        let livesRemoved = false
        if (livesChange.added.length || livesChange.removed.length) {
          const r = await applyLivesChange(updated, livesChange)
          updated = r.milestone
          livesRemoved = r.removedAny
        }
        if (mediaFile)    await dbPutMedia(updated.id, mediaFile, mediaFile.type)
        if (photoFile)    await dbPutPhoto(updated.id, photoFile, photoFile.type)
        if (photoRemoved) await dbDeletePhoto(updated.id)
        // "Apply to all yearly instances": propagate non-date, non-media scalar
        // fields to every sibling sharing this recurrence_id. Date and attached
        // media stay unique to the edited instance.
        let updatedById = null
        if (applyToSeries && existing.recurrence_id) {
          const siblings = milestones.filter(
            m => m.recurrence_id === existing.recurrence_id && m.id !== existing.id
          )
          if (siblings.length) {
            updatedById = {}
            for (const s of siblings) {
              let su = await updateMilestone(s.id, {
                title:                  updated.title,
                category:               updated.category,
                color:                  updated.color,
                note:                   updated.note,
                url:                    updated.url,
                mainTimelineVisibility: updated.mainTimelineVisibility,
              }, s)
              // The Lives added and removed on this instance (#394). Only the
              // change is applied, so a year with other Lives keeps them.
              if (livesChange.added.length || livesChange.removed.length) {
                const r = await applyLivesChange(su, livesChange)
                su = r.milestone
                livesRemoved ||= r.removedAny
              }
              updatedById[s.id] = su
            }
          }
        }
        if (livesRemoved) window.dispatchEvent(new Event('lifeglance:milestones-reload'))
        const newMs = milestones.map(m =>
          m.id === existing.id ? updated : (updatedById?.[m.id] ?? m)
        )
        pushHistory(newMs)
        setMilestones(newMs)
        backgroundEstablishMedia(updated, photoFile, mediaFile)
        audio.playEditSave()
        // Emit create if the user just enabled dayGLANCE tracking for the first time.
        if (updated.dayglance_linked && !existing.dayglance_linked) {
          emitCreateForMilestone(updated).then(() =>
            appendActivityEntry({ type: 'sent', action: 'create', payload: { title: updated.title } })
          ).catch(err => console.warn('[intents] create emit failed:', err))
        }
        // Emit rescheduled notify if this milestone is linked and the date changed.
        if (updated.dayglance_linked && existing.dayglance_linked && existing.date !== updated.date) {
          emitRescheduledNotify(updated, existing.date).catch(err =>
            console.warn('[intents] rescheduled emit failed:', err)
          )
        }
        // Emit updated notify if the title changed.
        if (updated.dayglance_linked && existing.dayglance_linked && existing.title !== updated.title) {
          emitStateNotify(updated, EVENTS.UPDATED).catch(err =>
            console.warn('[intents] updated emit failed:', err)
          )
        }
      } else if (milestoneData.recurrence === 'annual') {
        // Generate one instance per year from base year to chosen end year (max +99)
        const rid      = uid()
        const baseDate = new Date(milestoneData.date)
        const baseYear = calendarYear(baseDate)
        const reqEnd   = milestoneData.recurrenceEndYear ?? Math.max(baseYear, new Date().getFullYear()) + 3
        const dates    = expandAnnualDates(baseDate, reqEnd)
        // Which data repeats to every year (default: base-year only). note/link are
        // cheap text; photo/media are physically copied per instance — the
        // content-addressed vault dedupes identical bytes to a single remote blob,
        // so the cost is local storage, not sync bandwidth.
        const rep      = milestoneData.repeatData ?? { note: false, link: false, photo: false, media: false }
        const created  = []
        for (const d of dates) {
          const isBase    = calendarYear(d) === baseYear
          const wantPhoto = (isBase || rep.photo) && !!milestoneData.has_photo
          const wantMedia = (isBase || rep.media) && !!newMediaType
          const m = await addMilestone({
            ...milestoneData,
            ...newMilestoneLifeFields(newLives),
            date:          d,
            recurrence_id: rid,
            // Base year always keeps the full record; siblings keep whichever
            // fields the user opted to repeat.
            note:       (isBase || rep.note) ? milestoneData.note : '',
            url:        (isBase || rep.link) ? milestoneData.url  : '',
            photo_uri:  '',
            has_photo:  wantPhoto,
            media_type: wantMedia ? newMediaType : null,
          })
          // Give each carrying instance its own local blob copy so it plays
          // local-first; each uploads independently and dedupes remotely by hash.
          if (wantMedia && mediaFile) await dbPutMedia(m.id, mediaFile, mediaFile.type)
          if (wantPhoto && photoFile) await dbPutPhoto(m.id, photoFile, photoFile.type)
          if (wantMedia || wantPhoto) {
            backgroundEstablishMedia(m, wantPhoto ? photoFile : null, wantMedia ? mediaFile : null)
          }
          created.push(m)
        }
        const newMs = [...milestones, ...created]
        pushHistory(newMs)
        setMilestones(newMs)
        setNewlyAddedId(created[0].id)
        audio.playChime()
      } else {
        const dgLinked = !!trackAsDayglanceGoal
        const m = await addMilestone({
          ...milestoneData,
          ...newMilestoneLifeFields(newLives),
          media_type:       newMediaType,
          has_photo:        !!photoFile,
          dayglance_linked: dgLinked,
        })
        if (mediaFile) await dbPutMedia(m.id, mediaFile, mediaFile.type)
        if (photoFile) await dbPutPhoto(m.id, photoFile, photoFile.type)
        const newMs = [...milestones, m]
        pushHistory(newMs)
        setMilestones(newMs)
        backgroundEstablishMedia(m, photoFile, mediaFile)
        setNewlyAddedId(m.id)
        // Emit outbound create to dayGLANCE if the user checked "track as dayGLANCE Goal".
        if (dgLinked) {
          emitCreateForMilestone(m).then(() =>
            appendActivityEntry({ type: 'sent', action: 'create', payload: { title: m.title } })
          ).catch(err => console.warn('[intents] create emit failed:', err))
        }
        // Add to any chapters the user selected in the form, and close ongoing chapters if requested.
        if (chapterIds?.length || closeChapterIds?.length) {
          const updated = [...chapters]
          for (const chId of (chapterIds ?? [])) {
            const idx = updated.findIndex(c => c.id === chId)
            if (idx === -1 || updated[idx].milestoneIds.includes(m.id)) continue
            updated[idx] = await updateChapter(
              chId,
              { milestoneIds: [...updated[idx].milestoneIds, m.id] },
              updated[idx],
            )
          }
          for (const chId of (closeChapterIds ?? [])) {
            const idx = updated.findIndex(c => c.id === chId)
            if (idx === -1 || updated[idx].end !== null) continue
            updated[idx] = await updateChapter(
              chId,
              { end: m.date },
              updated[idx],
            )
          }
          setChapters(updated)
          // Sync drilledChapter if it was modified (new member or closed).
          if (drilledChapter) {
            const refreshed = updated.find(c => c.id === drilledChapter.id)
            if (refreshed) setDrilledChapter(refreshed)
          }
        }
        audio.playChime()
      }
    } catch (err) {
      console.error('Save failed:', err)
      const isQuota = err?.name === 'QuotaExceededError' || err?.code === 22
      showToast(isQuota
        ? 'Storage full — export a backup to free space, then try again.'
        : 'Failed to save milestone. Please try again.'
      )
    }
  }

  async function handleSave(data, existing) {
    audio.init()   // ensure AudioContext is running (form submit = user gesture)
    const { mediaFile, photoFile } = data
    const bigFile = mediaFile || (photoFile && photoFile.size > 50 * 1024 * 1024 ? photoFile : null)

    if (bigFile) {
      let remaining = null
      if (navigator.storage?.estimate) {
        try {
          const { quota, usage } = await navigator.storage.estimate()
          remaining = quota - usage
          if (remaining < bigFile.size) {
            showToast('Not enough storage space for this file. Free up space and try again.')
            return
          }
        } catch { /* estimate unavailable, proceed */ }
      }
      if (bigFile.size > 50 * 1024 * 1024) {
        setMediaConfirm({ data, existing, fileSize: bigFile.size, remaining })
        return
      }
    }

    await executeSave(data, existing)
  }

  async function handleDelete(id) {
    try {
      const target = milestones.find(m => m.id === id)
      await deleteMilestone(id)
      // Phase 8: drop the server ref counts for any real-hash blob slots so the
      // vault can eventually reclaim them. Best-effort; never blocks the delete.
      if (target && readVaultConfig()) releaseMilestoneMedia(target).catch(() => {})
      const newMs = milestones.filter(m => m.id !== id)
      pushHistory(newMs)
      setMilestones(newMs)
      getSyncEngine()?.upload()
      if (target?.dayglance_linked) {
        emitStateNotify(target, EVENTS.DELETED).catch(err =>
          console.warn('[intents] deleted emit failed:', err)
        )
      }
    } catch (err) {
      console.error('Delete failed:', err)
      showToast('Failed to delete milestone. Please try again.')
    }
  }

  async function handleDeleteSeries(recurrence_id) {
    try {
      const toDelete = milestones.filter(m => m.recurrence_id === recurrence_id)
      const vaultOn = !!readVaultConfig()
      for (const m of toDelete) {
        writeMilestoneTombstone(m.id)
        await deleteMilestone(m.id)
        if (vaultOn) releaseMilestoneMedia(m).catch(() => {})
      }
      const newMs = milestones.filter(m => m.recurrence_id !== recurrence_id)
      pushHistory(newMs)
      setMilestones(newMs)
      getSyncEngine()?.upload()
    } catch (err) {
      console.error('Delete series failed:', err)
      showToast('Failed to delete recurring series. Please try again.')
    }
  }

  function openEdit(m)  { setEditTarget(m); setAddOpen(true) }
  function closeSheet() {
    setAddOpen(false); setEditTarget(null); setShareDraft(null)
    // Saved or dismissed, both are a decision about that share — so advance the
    // queue either way. Reopens the sheet if another share is waiting; does
    // nothing if not, since consumeLaunchTarget() then returns null.
    if (drainNextShareRef.current) {
      drainNextShareRef.current = false
      consumeNextTargetRef.current?.()
    }
  }

  // ── Chapter CRUD ─────────────────────────────────────────────────────────────
  function openChapterCreate() { setEditChapter(null); setChapterSheetOpen(true) }
  function openChapterEdit(ch) { setEditChapter(ch);   setChapterSheetOpen(true) }
  function closeChapterSheet() { setChapterSheetOpen(false); setEditChapter(null) }

  async function handleChapterSave(data, existing) {
    const startIso = new Date(data.start).toISOString()
    const endIso   = data.end ? new Date(data.end).toISOString() : null

    if (existing) {
      const updated = await updateChapter(
        existing.id,
        {
          title:                  data.title,
          start:                  startIso,
          end:                    endIso,
          color:                  data.color,
          category:               data.category ?? null,
          description:            data.description,
          defaultMemberVisibility: data.defaultMemberVisibility,
          milestoneIds:           data.milestoneIds,
          // Which Lives it belongs to: written only when that changed, so a
          // chapter edited in Me alone keeps its pre-Lives shape.
          ...(sameLives(chapterLifeIds(existing), data.lifeIds)
            ? {}
            : { lifeOps: chapterLivesUpdate(existing, data.lifeIds, allMilestones).lifeOps }),
        },
        existing,
      )
      setChapters(prev => prev.map(c => c.id === existing.id ? updated : c))
      // Keep drilledChapter in sync so the drill view reflects edits immediately.
      if (drilledChapter?.id === existing.id) setDrilledChapter(updated)
    } else {
      const chapter = await createChapter({
        ...newChapterLifeFields(data.lifeIds ?? [currentLifeId]),
        title:                  data.title,
        start:                  data.start,
        end:                    data.end,   // null for ongoing
        color:                  data.color,
        category:               data.category ?? null,
        description:            data.description,
        defaultMemberVisibility: data.defaultMemberVisibility,
      })
      // Set member milestones if any were selected
      const final = data.milestoneIds.length > 0
        ? await updateChapter(chapter.id, { milestoneIds: data.milestoneIds }, chapter)
        : chapter
      setChapters(prev => [...prev, final])
    }
  }

  async function handleChapterDelete(id) {
    try {
      await deleteChapter(id)
    } catch (err) {
      console.error('Failed to delete chapter:', err)
      showToast('Failed to delete chapter. Please try again.')
      return
    }
    setChapters(prev => prev.filter(c => c.id !== id))
    if (drilledChapter?.id === id) exitDrillIn(true)
    getSyncEngine()?.upload()
  }

  // ── Drill-in (Phase 5) ───────────────────────────────────────────────────────
  function handleChapterClick(chapter) {
    audio.init()  // chapter clicks may be the first gesture after page load
    // Clicking the ribbon while drilled in acts as a toggle — drill back out.
    if (drilledChapter) { exitDrillIn(); return }

    // Save current view state in a ref so exitDrillIn always reads the latest value
    // regardless of which render's closure calls it.
    predrillRef.current = { zoom, customYears, panMs: viewPanMs }
    viewMovedRef.current = true

    // Set drilledChapter immediately (before the animation) so that keyStateRef
    // reflects the drilled state right away — this means ESC works during the
    // enter animation rather than requiring a second press after it completes.
    setDrilledChapter(chapter)
    audio.playDrillIn()

    // Compute zoom-to-fit: center on the chapter with 15% padding each side.
    // For ongoing chapters use today as the effective end.
    const startMs         = new Date(chapter.start).getTime()
    const endMs           = chapter.end ? new Date(chapter.end).getTime() : Date.now()
    const chapterCenterMs = (startMs + endMs) / 2
    const halfMs          = (endMs - startMs) / 2 * 1.15
    const halfYears       = halfMs / (365.25 * 24 * 3600 * 1000)

    setZoomAnim('zooming-in')
    setTimeout(() => {
      applyZoom('custom')
      setCustomYears(Math.max(0.1, halfYears))
      setPanMs(chapterCenterMs - Date.now())
      setZoomAnim('')
    }, ZOOM_ANIM_MS)
  }

  function exitDrillIn(immediate = false) {
    const restore = () => {
      const saved = predrillRef.current
      if (saved) {
        // jumpToPan before the zoom: a smooth pan still running would otherwise
        // move the view again, and take it off the home range.
        timelineRef.current?.jumpToPan(saved.panMs)
        applyZoom(saved.zoom)
        setCustomYears(saved.customYears)
        setPanMs(saved.panMs)
        predrillRef.current = null
      }
      setDrilledChapter(null)
      setZoomAnim('')
      // Opened from compare: go back there, with the Life on screen before.
      const back = drillFromCompareRef.current
      if (back) {
        drillFromCompareRef.current = null
        setDrillFromCompare(null)
        onSwitchLife(back.lifeId)
        setComparing(true)
      }
    }
    if (immediate) { restore(); return }
    audio.playDrillOut()
    setZoomAnim('zooming-out')
    setTimeout(restore, ZOOM_ANIM_MS)
  }

  // ── Export image ─────────────────────────────────────────────────────────────
  async function handleExportImage() {
    const svgEl = zoomWrapRef.current?.querySelector('svg')
    if (!svgEl) return
    try {
      const { width: w, height: h } = svgEl.getBoundingClientRect()
      const scale = 2
      // The today marker's drop-shadow glow bleeds above y=0. Shift the viewBox
      // up by topInset so that region is captured instead of clipped.
      const topInset = 20

      // Clone SVG, fix rem font-size (canvas defaults 1rem→16px, not the app's value),
      // expand height + viewBox to capture above-axis glow, and inject a dark bg rect.
      const clone = svgEl.cloneNode(true)
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
      clone.setAttribute('width', w)
      clone.setAttribute('height', h + topInset)
      clone.setAttribute('viewBox', `0 ${-topInset} ${w} ${h + topInset}`)
      clone.style.fontSize = getComputedStyle(svgEl).fontSize // e.g. "22px"

      // Inline the active theme's CSS design tokens. The timeline SVG colours its
      // cards/text/ticks with var(--token) references resolved against the host
      // document's :root. A serialized SVG rendered via <img> has its OWN root
      // with no access to those, so every var(--…) would resolve to nothing and
      // render transparent (cards/text/today-marker vanish). Copy the tokens onto
      // the clone's root so they cascade into the SVG; using the live computed
      // values means dark/light mode is respected automatically.
      const rootStyle = getComputedStyle(document.documentElement)
      for (const [name, value] of collectCssVariables(rootStyle)) {
        clone.style.setProperty(name, value)
      }

      const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
      bg.setAttribute('x', '0')
      bg.setAttribute('y', String(-topInset))
      bg.setAttribute('width', String(w))
      bg.setAttribute('height', String(h + topInset))
      bg.setAttribute('fill', 'var(--bg)')
      clone.insertBefore(bg, clone.firstChild)

      // Embed Courier Prime — fetch the Google Fonts CSS, then each woff2 file,
      // encode as base64, and inject a <style> block so the sandboxed SVG img
      // renders the correct font.
      try {
        const fontLink = document.querySelector('link[href*="googleapis.com"][href*="Courier"]')
        if (fontLink) {
          const css = await (await fetch(fontLink.href)).text()
          const blocks = css.match(/@font-face\s*\{[^}]+\}/g) ?? []
          const embedded = await Promise.all(blocks.map(async block => {
            const m = block.match(/url\((https:\/\/fonts\.gstatic\.com[^)]+)\)/)
            if (!m) return block
            try {
              const buf = await (await fetch(m[1])).arrayBuffer()
              const b64 = btoa([...new Uint8Array(buf)].map(b => String.fromCharCode(b)).join(''))
              return block.replace(m[0], `url('data:font/woff2;base64,${b64}')`)
            } catch { return null }
          }))
          const valid = embedded.filter(Boolean)
          if (valid.length) {
            const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
            style.textContent = valid.join('\n')
            clone.insertBefore(style, clone.firstChild)
          }
        } else {
          // The desktop app bundles the typeface instead of linking it
          // (vite.config.js, appFontsPlugin): embed those same faces, read
          // from the page's own stylesheets.
          const css = await embeddedFontFaces(document, 'Courier Prime')
          if (css) {
            const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
            style.textContent = css
            clone.insertBefore(style, clone.firstChild)
          }
        }
      } catch { /* fall back to system monospace */ }

      const svgStr = new XMLSerializer().serializeToString(clone)
      const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' })
      const svgUrl  = URL.createObjectURL(svgBlob)

      const canvas = document.createElement('canvas')
      canvas.width  = Math.round(w * scale)
      canvas.height = Math.round((h + topInset) * scale)
      const ctx = canvas.getContext('2d')
      ctx.scale(scale, scale)

      await new Promise((resolve, reject) => {
        const img = new Image()
        img.onload = () => { ctx.drawImage(img, 0, 0); URL.revokeObjectURL(svgUrl); resolve() }
        img.onerror = reject
        img.src = svgUrl
      })

      // Draw lifeGLANCE branding watermark in the top-left corner. (Top, not
      // bottom: in compact views the timeline axis sits at the bottom of the
      // frame, where a bottom-left wordmark overlapped it.) topInset is the glow
      // band above the axis; offset past it plus the cap height so the wordmark
      // clears the top edge with a comfortable margin.
      const brandPad = 20
      const brandY   = topInset + 70
      ctx.save()
      ctx.textBaseline = 'alphabetic'
      // Canvas fillStyle cannot resolve var(--…); use the live token values
      // (resolved above), falling back to the dark-theme literals.
      const tokenColor = (name, fallback) => rootStyle.getPropertyValue(name).trim() || fallback
      ctx.font = `400 70px 'Courier Prime', 'Courier New', monospace`
      const lifeW = ctx.measureText('life').width
      ctx.fillStyle = tokenColor('--text', '#E8E0D0')
      ctx.fillText('life', brandPad, brandY)
      ctx.font = `bold italic 75px 'Courier Prime', 'Courier New', monospace`
      ctx.fillStyle = tokenColor('--indigo', '#3D3580')
      ctx.fillText('GLANCE', brandPad + lifeW, brandY)
      ctx.restore()

      canvas.toBlob(async blob => {
        const d = new Date()
        const stamp = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
        try {
          await saveOrShareFile({ filename: `lifeglance-${stamp}.png`, blob })
        } catch (err) {
          console.error('Export failed:', err)
          showToast(t('exportFailed'), 'error')
        }
      }, 'image/png')
    } catch (err) {
      console.error('Export failed:', err)
      showToast(t('exportFailed'), 'error')
    }
  }

  // ── Backup ───────────────────────────────────────────────────────────────────
  // Every Life's data, read from the stores (src/data/backup.js), so a backup
  // made while another Life is on screen still holds everything.
  async function handleSaveBackup() {
    const json = JSON.stringify(await buildBackup(), null, 2)
    const blob = new Blob([json], { type: 'application/json' })
    const d    = new Date()
    const stamp = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
    try {
      await saveOrShareFile({ filename: `lifeglance-${stamp}.json`, blob })
    } catch (err) {
      console.error('Backup export failed:', err)
      showToast(t('exportFailed'), 'error')
    }
  }

  // ── Lives: share and import (Phase 5b) ───────────────────────────────────────
  async function handleShareLives(lifeIds) {
    const json = JSON.stringify(await buildBackup({ lifeIds }), null, 2)
    const blob = new Blob([json], { type: 'application/json' })
    const d    = new Date()
    const stamp = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
    try {
      await saveOrShareFile({ filename: `lifeglance-lives-${stamp}.json`, blob })
      setShareOpen(false)
    } catch (err) {
      console.error('Share Lives failed:', err)
      showToast(t('exportFailed'), 'error')
    }
  }

  async function handleImportLivesFile(file) {
    try {
      setImporting(readBackup(JSON.parse(await file.text())))
    } catch (err) {
      console.error('Import failed:', err)
      showToast(err.message || 'Import failed. The file may be invalid.')
    }
  }

  // Import and merge wrote to the stores: reload the full lists and the Lives,
  // and start the undo history over (an import cannot be undone).
  function handleImportDone(counts) {
    setImporting(null)
    window.dispatchEvent(new Event('lifeglance:milestones-reload'))
    window.dispatchEvent(new Event('lifeglance:lives-changed'))
    setCategories(loadCategories())
    historyRef.current = undoHistory.createHistory()
    setCanUndo(false)
    setCanRedo(false)
    showToast(tl('importDone', { count: counts.milestonesAdded + counts.milestonesMerged }), 'success')
    getSyncEngine()?.upload()
  }

  // Categories changed in Settings (add / rename / recolor / delete). The list
  // itself is already persisted by Settings; here we re-sync the colour cached on
  // each milestone so an in-place recolour shows on the timeline immediately and
  // survives reload. Milestone colour always tracks its category (no per-milestone
  // colour), so this is safe.
  async function handleCategoriesChange(updated) {
    setCategories(updated)
    const colorById = Object.fromEntries(updated.map(c => [c.id, c.color]))
    const now = new Date().toISOString()
    const changed = []
    const next = milestones.map(m => {
      const color = colorById[m.category]
      if (color && color !== m.color) {
        const nm = { ...m, color, updated_at: now }
        changed.push(nm)
        return nm
      }
      return m
    })
    if (changed.length === 0) return
    setMilestones(next)
    // No undo-history fix-up needed: undo never writes a stored colour back, it
    // derives the colour from the category at the time of the undo.
    for (const m of changed) await dbPut(m)
  }

  async function handleImportIcsFile(file) {
    try {
      const text = await file.text()
      const result = parseIcs(text)
      setIcsImport(result)
    } catch (err) {
      console.error('ICS parse failed:', err)
    }
  }

  async function handleIcsImport(selected) {
    const added = []
    let failed = 0
    for (const row of selected) {
      try {
        const m = await addMilestone({
          ...newMilestoneLifeFields(currentLifeId),
          title:          row.title,
          date:           row.date,
          date_precision: 'day',
          category:       row.category,
          note:           row.note,
          url:            row.url,
        })
        added.push(m)
      } catch (err) {
        console.error('ICS import item failed:', err)
        failed++
      }
    }
    const newMs = [...milestones, ...added]
    pushHistory(newMs)
    setMilestones(newMs)
    setIcsImport(null)
    if (failed > 0) {
      showToast(`${failed} event${failed > 1 ? 's' : ''} failed to import. ${added.length} imported successfully.`)
    }
  }

  function showRestoreError(err) {
    if (err instanceof MultipleLivesBlockedError) setLivesSheet('restoreBlocked')
    else if (err instanceof SharedFileRestoreError) showToast(tl('restoreSharedFile'))
    else {
      console.error('Restore failed:', err)
      showToast(err.message || 'Restore failed. The backup file may be invalid.')
    }
  }

  // Reads the file and asks; handleRestoreConfirm does the restore.
  async function handleRestoreFile(e) {
    const file = e.target.files[0]
    if (!file) return
    try {
      const backup = readBackup(JSON.parse(await file.text()))
      assertRestorable(backup)
      setToast(null)   // an earlier file's error would lie over the buttons
      setRestoring({ fileName: file.name, backup })
    } catch (err) {
      showRestoreError(err)
    }
    e.target.value = ''
  }

  async function handleRestoreConfirm() {
    const { backup } = restoring
    try {
      const restored = await restoreBackup(backup)
      if (backup.categories) setCategories(backup.categories)
      if (restored.birthday) {
        setBirthday(restored.birthday)
        window.dispatchEvent(new Event('lifeglance:widget-refresh'))
      }
      // Restore replaced the stores outright: reload the app's full lists,
      // Lives included.
      window.dispatchEvent(new Event('lifeglance:milestones-reload'))
      window.dispatchEvent(new Event('lifeglance:lives-changed'))
      historyRef.current = undoHistory.createHistory()
      setCanUndo(false)
      setCanRedo(false)
    } catch (err) {
      showRestoreError(err)
    }
    setRestoring(null)
  }

  // In drill-in mode: show only the drilled chapter's member milestones (hidden entirely,
  // not dimmed) and only the drilled chapter's ribbon. The stat-panel highlights still
  // apply among whichever members happen to be the next/prev highlighted milestone.
  const isEmpty = filteredMilestones.length === 0 && milestones.length === 0
  const drillMilestones = drilledChapter
    ? milestones.filter(m => drilledChapter.milestoneIds.includes(m.id))
    : filteredMilestones
  // Chapter bands on the main timeline honor the category filter (a drilled-in
  // chapter is shown as-is). Milestone visibility still uses the FULL chapters
  // list above, so hiding a chapter band never changes milestone cascade.
  // A Life with a death date: its ongoing chapters end there on screen. Display
  // only; the stored chapters stay ongoing, so editing one never saves the date.
  const endAtDeath = (cs) => (lifeDeath ? cs.map(c => (c.end ? c : { ...c, end: `${lifeDeath}T00:00:00.000Z` })) : cs)
  const drillChapters   = endAtDeath(drilledChapter ? [drilledChapter] : filterChaptersByCategory(chapters, filter))
  const drillHighlighted = highlightedIds

  function fmtChapterDate(iso) {
    return new Date(iso).toLocaleString(i18n.language, { month: 'short', year: 'numeric', timeZone: 'UTC' })
  }

  // ── Idle / "watch" mode ───────────────────────────────────────────────────────
  // Auto-tours the timeline at the 'weeks' zoom, hopping through the on-screen
  // milestones (respecting active filters) with the onboarding ambient playing.
  const viewRef    = useRef({ zoom, panMs: viewPanMs, clustering })
  viewRef.current  = { zoom, panMs: viewPanMs, clustering }
  const preIdleRef = useRef(null)

  // Watch-mode theme: 'all' (full timeline — also the auto-start default),
  // 'year', 'future', 'photos', or 'chapter:<id>'. The event list the tour walks
  // is derived from it. Reset to 'all' on exit so auto-start is always the full
  // timeline.
  const [watchTheme,    setWatchTheme]    = useState('all')
  const [watchMenuOpen, setWatchMenuOpen] = useState(false)
  const [watchStartToken, setWatchStartToken] = useState(0)

  const idleEvents = React.useMemo(() => {
    const sorted = [...filteredMilestones].sort((a, b) => new Date(a.date) - new Date(b.date))
    const now = Date.now()
    if (watchTheme === 'year') {
      const y = new Date().getFullYear()
      return sorted.filter(m => calendarYear(m.date) === y)
    }
    if (watchTheme === 'future') return sorted.filter(m => new Date(m.date).getTime() >= now)
    if (watchTheme === 'photos') return sorted.filter(m => m.has_photo)
    if (watchTheme.startsWith('chapter:')) {
      const ch = chapters.find(c => c.id === watchTheme.slice(8))
      return ch ? sorted.filter(m => ch.milestoneIds.includes(m.id)) : sorted
    }
    return sorted
  }, [filteredMilestones, watchTheme, chapters])

  // Theme options for the watch menu, with live counts (zero-count ones disabled).
  const watchThemeOptions = React.useMemo(() => {
    const now = Date.now()
    const y   = new Date().getFullYear()
    const opts = [
      { key: 'all',    label: t('watchThemeAll'),    count: filteredMilestones.length },
      { key: 'year',   label: t('watchThemeYear'),   count: filteredMilestones.filter(m => calendarYear(m.date) === y).length },
      { key: 'future', label: t('watchThemeFuture'), count: filteredMilestones.filter(m => new Date(m.date).getTime() >= now).length },
      { key: 'photos', label: t('watchThemePhotos'), count: filteredMilestones.filter(m => m.has_photo).length },
    ]
    chapters.forEach(c => {
      const count = filteredMilestones.filter(m => c.milestoneIds.includes(m.id)).length
      if (count > 0) opts.push({ key: 'chapter:' + c.id, label: c.title, count, color: c.color })
    })
    return opts
  }, [filteredMilestones, chapters, t])

  // True only while watch mode owns the fullscreen it requested, so we exit the
  // user's own fullscreen alone.
  const enteredFsRef = useRef(false)

  function startWatchTheme(key) {
    setWatchTheme(key)
    setWatchMenuOpen(false)
    setWatchStartToken(n => n + 1)   // fires the start effect even if the theme is unchanged
    // Request fullscreen here, inside the click gesture, so the browser grants it
    // (it won't from the deferred start effect or an idle auto-start).
    enterFullscreen().then(ok => { enteredFsRef.current = ok })
  }
  const anyModalOpen =
    addOpen || !!detail || settingsOpen || helpOpen || kbdOpen || searchOpen ||
    chapterSheetOpen || summaryOpen || onThisDayOpen || hiddenListOpen || activityLogOpen ||
    cloudSyncOpen || autoBackupOpen || !!icsImport || !!mediaConfirm || !!restoring ||
    !!editChapter || !!drilledChapter || zoomOpen || filterOpen

  const idle = useIdleMode({
    enabled: idleAutoStart,
    timeoutMs: idleTimeoutMs,
    events: idleEvents,
    blocked: anyModalOpen || isEmpty,
    onEnter: () => {
      preIdleRef.current = { ...viewRef.current }
      setSelectedId(null)
      setHighlightsActive(false)
      applyZoom('weeks')
      // Unclusters so every event is visited individually (clustered events would
      // otherwise be hidden behind a badge and skipped). Bare setter — does not
      // persist; the saved value is restored on exit.
      setClustering(false)
    },
    onHop: (ev) => {
      timelineRef.current?.panToMs(new Date(ev.date).getTime())
      // Shift the ambient melody's register by position in the tour: older events
      // play lower, recent ones higher. Octave steps keep it in tune.
      if (idleEvents.length > 1) {
        const ts = idleEvents.map(e => new Date(e.date).getTime())
        const lo = Math.min(...ts), hi = Math.max(...ts)
        const p  = hi > lo ? (new Date(ev.date).getTime() - lo) / (hi - lo) : 0.5
        audio.setMelodyTranspose(Math.pow(2, Math.round((p - 0.5) * 2)))
      } else {
        audio.setMelodyTranspose(1)
      }
    },
    // Linger longer on richer events (note and/or photo) so they can be read /
    // the photo's slow zoom can be appreciated.
    dwellFor: (ev) => 5000 + (ev.note ? 2500 : 0) + (ev.has_photo ? 3000 : 0),
    onExit: () => {
      const prev = preIdleRef.current
      preIdleRef.current = null
      if (prev) {
        // The home range is a place of its own, so go straight back to it.
        if (prev.zoom === 'range') timelineRef.current?.jumpToPan(prev.panMs)
        applyZoom(prev.zoom)
        setClustering(prev.clustering)
        // panToMs (not a bare setPanMs) cancels any in-flight hop animation so
        // it can't overwrite the restored position on the next frame.
        if (prev.zoom !== 'range') timelineRef.current?.panToMs(Date.now() + prev.panMs)
      }
      setWatchTheme('all')   // auto-start always tours the full timeline
    },
  })

  // Begin a themed tour after startWatchTheme bumps the token. By the time this
  // effect runs the render has applied the theme and the hook's events ref points
  // at the themed list, so idle.start() tours the right events (works even when
  // the chosen theme equals the current one).
  useEffect(() => {
    if (watchStartToken === 0) return
    idle.start(true)
  }, [watchStartToken]) // eslint-disable-line react-hooks/exhaustive-deps

  // When the tour ends, drop the fullscreen it requested.
  useEffect(() => {
    if (!idle.active && enteredFsRef.current) {
      exitFullscreen()
      enteredFsRef.current = false
    }
  }, [idle.active])

  // If the user leaves fullscreen during the tour (e.g. Esc), end the tour too.
  const { active: idleActive, stop: idleStop } = idle
  useEffect(() => {
    const onFsChange = () => {
      if (!isFullscreen() && enteredFsRef.current && idleActive) idleStop()
    }
    document.addEventListener('fullscreenchange', onFsChange)
    document.addEventListener('webkitfullscreenchange', onFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange)
      document.removeEventListener('webkitfullscreenchange', onFsChange)
    }
  }, [idleActive, idleStop])

  // Close the watch menu on any outside click.
  useEffect(() => {
    if (!watchMenuOpen) return
    const close = () => setWatchMenuOpen(false)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [watchMenuOpen])

  // Load the current event's photo (if any) for the watch-mode backdrop. A photo
  // synced from another device lives only as a vault blob (photo_id is a real blob
  // hash, no local copy), so fetch+decrypt it — mirroring MilestoneDetail — instead
  // of only reading the local store (which returned nothing, so no backdrop showed).
  // Thumbnail-first keeps a tour from pulling full-res on every hop.
  const [idlePhotoUrl, setIdlePhotoUrl] = useState(null)
  const idleEventId = idle.currentEvent?.id
  const idleHasPhoto = !!idle.currentEvent?.has_photo
  const idlePhotoId = idle.currentEvent?.photo_id
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- no photo at this stop: clear the last one
    if (!idle.active || !idleHasPhoto || !idleEventId) { setIdlePhotoUrl(null); return }
    let url, cancelled = false
    const show = (blob) => {
      if (cancelled || !blob) return
      url = URL.createObjectURL(blob)
      setIdlePhotoUrl(url)
    }
    if (isRealBlobHash(idlePhotoId)) {
      // Untyped image blob — <img> content-sniffs it (same as MilestoneDetail).
      fetchThumbnailBytes(idlePhotoId).then(b => show(b && new Blob([b]))).catch(() => {})
    } else {
      dbGetPhoto(idleEventId).then(res => show(res?.blob)).catch(() => {})
    }
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url) }
  }, [idle.active, idleEventId, idleHasPhoto, idlePhotoId])

  // While watching, spotlight the current event's card (built-in glow + scale).
  const timelineHighlighted = idle.active
    ? new Set([idle.currentEvent?.id].filter(Boolean))
    : drillHighlighted

  // Tour progress (oldest → newest) for the watch-mode progress bar.
  const idleIndex = idle.active && idle.currentEvent
    ? idleEvents.findIndex(e => e.id === idle.currentEvent.id)
    : -1
  const idleProgress = idleIndex >= 0 && idleEvents.length > 0
    ? (idleIndex + 1) / idleEvents.length
    : 0

  return (
    <div
      className={`timeline-view${idle.active ? ' idle-active' : ''}${multiLife ? ' life-tinted' : ''}`}
      style={multiLife ? { '--life-color': lifeColor(currentLife) } : undefined}
    >
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div
        className={`timeline-header${multiLife ? ' multi-life' : ''}`}
        style={drilledChapter ? { borderBottom: `1px solid ${drilledChapter.color}44` } : undefined}
      >
        {/* Left: logo / breadcrumb */}
        {drilledChapter ? (
          <div className="drill-breadcrumb" style={{ '--drill-color': drilledChapter.color }}>
            <div className="drill-breadcrumb-nav">
              {drillFromCompare ? (
                // Opened from compare: "Compare › Mom › Lisbon", back to compare.
                <>
                  <button className="drill-breadcrumb-life" onClick={() => exitDrillIn()}>
                    <span className="drill-breadcrumb-lifename">{tl('compareCrumb')}</span>
                  </button>
                  <span className="drill-breadcrumb-sep">›</span>
                  <span className="drill-breadcrumb-lifename">{lifeName(currentLife, tl)}</span>
                </>
              ) : (
                <button className="drill-breadcrumb-life" onClick={() => exitDrillIn()}>
                  {multiLife
                    ? <span className="drill-breadcrumb-lifename">{lifeName(currentLife, tl)}</span>
                    : <><span className="logo-life">life</span><span className="logo-glance">GLANCE</span></>}
                </button>
              )}
              <span className="drill-breadcrumb-sep">›</span>
              <TypewriterText
                key={drilledChapter.id}
                text={drilledChapter.title}
                options={{ delay: 42, jitter: 16 }}
                showCursor={false}
                hideCursorWhenDone
                className="drill-breadcrumb-chapter"
              />
              <button className="drill-breadcrumb-close" onClick={() => exitDrillIn()} title="exit chapter view">✕</button>
            </div>
            <div className="drill-breadcrumb-meta">
              <span>{fmtChapterDate(drilledChapter.start)} – {drilledChapter.end ? fmtChapterDate(drilledChapter.end) : lifeDeath ? fmtChapterDate(`${lifeDeath}T00:00:00.000Z`) : t('ongoing')}</span>
              <span className="drill-breadcrumb-dot">·</span>
              <span>{t('memberCount', { count: drilledChapter.milestoneIds.length })}</span>
              {drilledChapter.description && <>
                <span className="drill-breadcrumb-dot">·</span>
                <span className="drill-breadcrumb-desc">{drilledChapter.description}</span>
              </>}
            </div>
          </div>
        ) : (
          <div className="header-left" ref={headerLeftRef}>
            {/* On a narrow header the Life switcher takes the wordmark's place
                once there is a second Life (Lives v5.0, layout check). */}
            {!(multiLife && narrowHeader) && (
              <div className="logo logo-sm">
                <span className="logo-life">life</span>
                <span className="logo-glance">GLANCE</span>
              </div>
            )}
            {multiLife && (
              <LifeSwitcher
                lives={lives}
                currentLifeId={currentLifeId}
                onSwitch={handleSwitchLife}
                onAddLife={() => setLivesSheet('add')}
                onManage={() => setLivesSheet('list')}
                onCompare={() => setComparing(true)}
              />
            )}
          </div>
        )}

        {/* Center: zoom row + view picker */}
        <div className="header-center">
          {narrowHeader ? (
            /* Single row on narrow screens: zoom ▾  |  past ↺  |  rec: next */
            <div className="compact-controls-row">
              <div className="zoom-dropdown-wrap" onClick={e => e.stopPropagation()}>
                <button
                  className="zoom-tab active zoom-dropdown-btn"
                  onClick={() => setZoomOpen(o => !o)}>
                  {ZOOM_LABELS[zoom] ?? zoom} ▾
                </button>
                {zoomOpen && (
                  <div className="zoom-dropdown">
                    {zoomChoices.map(z => (
                      <button key={z}
                        className={`zoom-dropdown-item ${zoom === z ? 'active' : ''}`}
                        onClick={() => { handleZoom(z); setZoomOpen(false) }}>
                        {ZOOM_LABELS[z] ?? z}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {zoom === 'custom' && (
                <div className="custom-zoom-row">
                  <span>±</span>
                  <input ref={customInputRef} autoFocus={!drilledChapter && !pinchToCustomRef.current}
                    className="custom-zoom-input" type="number" min="1" max="200"
                    value={Math.round(customYears * 10) / 10}
                    onChange={e => {
                      const v = parseInt(e.target.value, 10)
                      if (!isNaN(v)) setCustomYears(Math.max(1, Math.min(200, v)))
                    }} />
                  <span>{t('zoomYrUnit')}</span>
                </div>
              )}
              <button
                className="zoom-tab active view-cycle-btn"
                onClick={() => handleViewMode(
                  viewMode === 'past' ? 'all' : viewMode === 'all' ? 'future' : 'past'
                )}>
                {RECUR_LABELS[viewMode] ?? viewMode} ↺
              </button>
              {hasRecurring && (
                <button
                  className={`recur-filter-btn${recurFilter !== 'next' ? ' active' : ''}`}
                  onClick={cycleRecurFilter}>
                  {t('recurCompact', { filter: RECUR_LABELS[recurFilter] ?? recurFilter })}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="zoom-row">
                <div className="zoom-tabs">
                  {zoomChoices.map(z => (
                    <button key={z}
                      className={`zoom-tab ${zoom === z ? 'active' : ''}`}
                      onClick={() => handleZoom(z)}>{ZOOM_LABELS[z] ?? z}</button>
                  ))}
                </div>
                <div className="zoom-indicator">
                  {zoom === 'custom' ? (
                    <div className="custom-zoom-row">
                      <span>±</span>
                      <input ref={customInputRef} autoFocus={!drilledChapter && !pinchToCustomRef.current}
                        className="custom-zoom-input" type="number" min="1" max="200"
                        value={Math.round(customYears * 10) / 10}
                        onChange={e => {
                          const v = parseInt(e.target.value, 10)
                          if (!isNaN(v)) setCustomYears(Math.max(1, Math.min(200, v)))
                        }} />
                      <span>{t('zoomYrUnit')}</span>
                    </div>
                  ) : (
                    <TypewriterText key={zoom} text={t('viewing', { zoom: ZOOM_LABELS[zoom] ?? zoom })}
                      options={{ delay: 38, jitter: 18 }} showCursor={false} hideCursorWhenDone />
                  )}
                </div>
              </div>
              <div className="view-tabs-row">
                <div className="view-tabs">
                  {[['past', t('viewPast')], ['all', t('viewAll')], ['future', t('viewFuture')]].map(([mode, label]) => (
                    <button key={mode}
                      className={`view-tab ${viewMode === mode ? 'active' : ''}`}
                      onClick={() => handleViewMode(mode)}>{label}</button>
                  ))}
                </div>
                {hasRecurring && (
                  <button
                    className={`recur-filter-btn${recurFilter !== 'next' ? ' active' : ''}`}
                    onClick={cycleRecurFilter}>
                    {t('recurFull', { filter: RECUR_LABELS[recurFilter] ?? recurFilter })}
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Right: stats + settings + help + sync indicator */}
        <div className="header-right">
          {filteredMilestones.length > 0 && (
            <>
              <div className="watch-menu-wrap" onClick={e => e.stopPropagation()}>
                <button className="action-link" onClick={() => setWatchMenuOpen(o => !o)}
                  title={t('watchTitle')}>{t('watchBtn')}</button>
                {watchMenuOpen && (
                  <div className="watch-menu">
                    {watchThemeOptions.map(opt => (
                      <button key={opt.key} className="watch-menu-item"
                        disabled={opt.count === 0}
                        onClick={() => startWatchTheme(opt.key)}>
                        {opt.color && <span className="watch-menu-dot" style={{ background: opt.color }} />}
                        <span className="watch-menu-label">{opt.label}</span>
                        <span className="watch-menu-count">{opt.count}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <span className="action-sep">|</span>
            </>
          )}
          <button className="action-link" onClick={() => setSummaryOpen(true)}>{t('statsBtn')}</button>
          <span className="action-sep">|</span>
          <button className="action-link" onClick={() => setSettingsOpen(true)}>{t('settingsBtn')}</button>
          <span className="action-sep">|</span>
          <button className="action-link" onClick={() => setHelpOpen(true)}>?</button>
          {onOpenCloudSync && (
            <>
              <span className="action-sep">|</span>
              <button
                className="action-link sync-status-btn"
                onClick={onOpenCloudSync}
                title={syncHalted ? t('syncErrorTitle') : isSyncing(syncStatus) ? t('syncingTitle') : syncError ? (SYNC_ERROR_I18N_KEYS[syncError.code] ? ts(SYNC_ERROR_I18N_KEYS[syncError.code]) : t('syncErrorSimple')) : lastSynced ? t('lastSyncedTitle', { time: new Date(lastSynced).toLocaleString(i18n.language) }) : t('cloudSyncTitle')}
              >
                <span
                  className="sync-dot"
                  style={{
                    display: 'inline-block',
                    width: '8px',
                    height: '8px',
                    borderRadius: '50%',
                    marginRight: '4px',
                    background: syncHalted || syncError ? 'var(--rose)' : isSyncing(syncStatus) ? 'var(--amber-bright)' : lastSynced ? 'var(--success)' : 'rgba(var(--text-rgb), 0.2)',
                  }}
                />
                {t('syncBtn')}
              </button>
            </>
          )}
        </div>
      </div>

      {/* ── Body ───────────────────────────────────────────────────────────── */}
      <div className="timeline-body" ref={bodyRef}>
        {showCompare && (
          <CompareView
            lives={lives}
            selectedIds={compareSelected}
            onToggleLife={toggleCompareLife}
            milestones={compareMilestones}
            chapters={allChapters}
            categoryFilter={filter}
            birthDateOf={birthDateOf}
            zoom={viewZoom}
            customHalfMs={customHalfMs}
            viewMode={viewMode}
            remPx={parseInt(TEXT_SIZES[textSize], 10)}
            panMs={viewPanMs}
            onPanMs={handlePan}
            onMilestoneClick={(m, life) => setCompareDetail({ m, life })}
            onChapterClick={handleCompareChapter}
            onClose={() => setComparing(false)}
          />
        )}
        {/* Watch-mode photo backdrop — sits behind the timeline (dimmed + Ken Burns) */}
        {idle.active && idlePhotoUrl && (
          <div className="idle-photo-layer" aria-hidden="true">
            <img key={idlePhotoUrl} className="idle-photo" src={idlePhotoUrl} alt="" />
            <div className="idle-photo-scrim" />
          </div>
        )}
        {!isEmpty && !showCompare && (
          <StatsPanel
            past={past} future={future}
            pastIdx={pastIdx} futureIdx={futureIdx}
            onPastChange={handlePastNav}
            onFutureChange={handleFutureNav}
            viewMode={viewMode}
            compact={compactStats}
          />
        )}

        <div
          ref={zoomWrapRef}
          className={`timeline-zoom-wrap ${zoomAnim}`}
          style={drilledChapter ? { '--drill-color': drilledChapter.color } : undefined}
        >
          <Timeline
            ref={timelineRef}
            milestones={drillMilestones}
            chapters={drillChapters}
            zoom={viewZoom}
            textSize={textSize}
            customHalfMs={customHalfMs}
            highlightedIds={timelineHighlighted}
            highlightScale={idle.active ? 1.22 : 1.06}
            onMilestoneClick={handleMilestoneClick}
            // Timeline hands back the display copy (an ongoing chapter given the
            // death date as its end); act on the stored chapter, so a drill-in
            // or an edit never saves that date.
            onChapterClick={c => handleChapterClick(chapters.find(x => x.id === c.id) ?? c)}
            onChapterDoubleClick={c => openChapterEdit(chapters.find(x => x.id === c.id) ?? c)}
            panMs={viewPanMs}
            onPanMs={handlePan}
            onPinch={handlePinch}
            viewMode={viewMode}
            onClusterClick={handleClusterClick}
            clustering={clustering}
            chapterLanes={chapterLanes}
            swimlanes={swimlanes}
            categories={categories}
            birthday={lifeBirthday}
            deathDate={lifeDeath}
            newlyAddedId={newlyAddedId}
          />
        </div>

        {isEmpty && (
          <div className="empty-state">
            <div className="empty-state-label">
              {t('emptyState').split('\n').map((line, i) => (
                <React.Fragment key={i}>{line}{i === 0 && <br />}</React.Fragment>
              ))}
            </div>
          </div>
        )}
        {!isEmpty && filteredMilestones.length === 0 && (
          <div className="empty-state">
            <div className="empty-state-label">{t('emptyFiltered', { count: filter.size })}</div>
          </div>
        )}
      </div>

      {/* ── Minimap ────────────────────────────────────────────────────────── */}
      {!isEmpty && (
        <MinimapBar
          milestones={filteredMilestones}
          chapters={endAtDeath(chapters)}
          panMs={viewPanMs}
          onPanDirect={handlePan}
          panToMs={(ms) => timelineRef.current?.panToMs(ms)}
          zoom={viewZoom}
          customHalfMs={customHalfMs}
          viewMode={viewMode}
        />
      )}

      {/* ── Bottom bar ─────────────────────────────────────────────────────── */}
      <div className="timeline-bottom">
        {/* Compare is read-only: no adding while it is on screen. */}
        {!showCompare && (
          <>
            <button className="add-milestone-btn" onClick={() => setAddOpen(true)}>
              {ultraCompact || narrow ? t('addMilestoneShort') : t('addMilestone')}
            </button>
            <button className="add-chapter-btn" onClick={openChapterCreate}>
              {ultraCompact || narrow ? t('addChapterShort') : t('addChapter')}
            </button>
          </>
        )}

        {presentCategories.length > 0 && (
          compactFilter ? (
            <div className="filter-compact" onClick={e => e.stopPropagation()}>
              {/* Narrow: "all" is the menu's first line, to save the bar's width. */}
              {!narrow && (
                <button className={`filter-chip ${filter.size === 0 ? 'active' : ''}`}
                  onClick={() => { setFilter(new Set()); setFilterOpen(false) }}>{t('filterAll')}</button>
              )}
              <div className="filter-dropdown-wrap">
                <button
                  className={`filter-chip filter-dropdown-btn ${filter.size > 0 ? 'active' : ''}`}
                  onClick={() => setFilterOpen(o => !o)}>
                  {filter.size === 1 ? (
                    <>
                      <span className="filter-dot"
                        style={{ background: presentCategories.find(c => filter.has(c.id))?.color }} />
                      {presentCategories.find(c => filter.has(c.id))?.label}
                    </>
                  ) : filter.size > 1 ? t('filterCategories', { count: filter.size }) : t('filterCategory')} ▾
                </button>
                {filterOpen && (
                  <div className="filter-dropdown">
                    {narrow && (
                      <button className={`filter-dropdown-item ${filter.size === 0 ? 'active' : ''}`}
                        onClick={() => { setFilter(new Set()); setFilterOpen(false) }}>{t('filterAll')}</button>
                    )}
                    {presentCategories.map(cat => (
                      <button key={cat.id}
                        className={`filter-dropdown-item ${filter.has(cat.id) ? 'active' : ''}`}
                        onClick={() => toggleCategoryFilter(cat.id)}>
                        <span className="filter-dot" style={{ background: cat.color }} />
                        {cat.label}
                        {filter.has(cat.id) && <span className="filter-check">✓</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="filter-chips-inline">
              <button className={`filter-chip ${filter.size === 0 ? 'active' : ''}`}
                onClick={() => setFilter(new Set())}>{t('filterAll')}</button>
              {presentCategories.map(cat => (
                <button key={cat.id}
                  className={`filter-chip ${filter.has(cat.id) ? 'active' : ''}`}
                  onClick={() => toggleCategoryFilter(cat.id)}>
                  <span className="filter-dot" style={{ background: cat.color }} />
                  {cat.label}
                </button>
              ))}
            </div>
          )
        )}

        {onThisDayItems.length > 0 && (
          <button className="today-btn otd-btn" onClick={() => setOnThisDayOpen(true)}>
            {t('onThisDay')}
          </button>
        )}
        {hiddenMilestones.length > 0 && !showCompare && (
          <button className="today-btn" onClick={() => setHiddenListOpen(true)}>
            {t('hiddenCount', { count: hiddenMilestones.length })}
          </button>
        )}
        <button className="today-btn" onClick={handleJumpToToday}>
          {narrow ? t('today') : t('jumpToToday')}
        </button>
      </div>

      {/* Sample-data pill (hosted-eval only). Floats over the timeline just below
          the header (logo + zoom picker) so it never crowds the top controls or
          the bottom toolbar. Hidden while the idle/watch overlay is active. The
          styles ride along in a gated <style> so the WHOLE block — markup and CSS
          — is stripped from every non-Vercel build by the VITE_DEMO literal. */}
      {import.meta.env.VITE_DEMO && demoLoaded && !idle.active && !showCompare && (
        <>
          <style>{`
            .demo-pill {
              position: fixed; z-index: 850;
              /* Phone: below the header + past/future row (root font ~22px). */
              top: calc(4.3rem + env(safe-area-inset-top, 0px));
              left: calc(0.6rem + env(safe-area-inset-left, 0px));
              display: inline-flex; align-items: center; gap: 0.5rem;
              padding: 0.32rem 0.85rem; border-radius: 999px;
              font-family: var(--font); font-size: 0.72rem; font-weight: 600;
              letter-spacing: 0.02em; white-space: nowrap; cursor: pointer;
              color: var(--amber-bright);
              background: rgba(var(--amber-rgb), 0.16);
              border: 1px solid rgba(var(--amber-rgb), 0.45);
              backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
              box-shadow: 0 2px 14px rgba(0, 0, 0, 0.3);
              transition: background 0.15s;
            }
            .demo-pill:hover { background: rgba(var(--amber-rgb), 0.28); }
            /* Out of the way while any sheet is open (layout check). */
            body:has(.sheet-overlay) .demo-pill, body:has(.drill-breadcrumb) .demo-pill { display: none; }
            .demo-pill-dot {
              width: 7px; height: 7px; border-radius: 50%;
              background: var(--amber-bright); flex-shrink: 0;
            }
            @media (min-width: 820px) and (min-height: 620px) {
              /* Desktop: under the taller two-row header, right of the "past"
                 panel so it clears both it and the centred today readout. */
              .demo-pill {
                top: calc(4.1rem + env(safe-area-inset-top, 0px));
                left: 7.4rem;
              }
            }
          `}</style>
          <button onClick={onClearDemo} className="demo-pill" title="Remove the sample data">
            <span className="demo-pill-dot" aria-hidden="true" />
            Clear sample data
          </button>
        </>
      )}

      {/* ── Idle / watch overlay (visual only — any input exits) ───────────── */}
      {idle.active && (
        <div className="idle-overlay" aria-hidden="true">
          {/* Top-left: brand + exit hint */}
          <div className="idle-brand">
            <div className="logo logo-sm">
              <span className="logo-life">life</span>
              <span className="logo-glance">GLANCE</span>
            </div>
            <div className="idle-hint">{t('idleExitHint')}</div>
          </div>

          {/* Top-right: chapter · note · age + relative (title/date stay on the card) */}
          {idle.currentEvent && (() => {
            const ev      = idle.currentEvent
            const chapter = chapters.find(c => c.milestoneIds?.includes(ev.id))
            const age     = lifeBirthday && !(lifeDeath && ev.date.slice(0, 10) > lifeDeath) ? ageAtDate(lifeBirthday, ev.date) : null
            const isPastEv = new Date(ev.date) < new Date()
            return (
              <div className="idle-caption" key={ev.id}>
                {chapter && (
                  <div className="idle-caption-chapter">
                    <span className="idle-caption-dot" style={{ background: chapter.color }} />
                    {chapter.title}
                  </div>
                )}
                <div className="idle-caption-meta">
                  {age != null && (
                    <span>{t(isPastEv ? 'idleAgeWas' : 'idleAgeWillBe', { age })}</span>
                  )}
                  {age != null && <span className="idle-meta-sep">·</span>}
                  <span>{relativeLabel(ev.date, ev.date_precision)}</span>
                </div>
                {ev.note && <div className="idle-caption-note">{ev.note}</div>}
              </div>
            )
          })()}

          {/* Bottom: tour progress (oldest → newest) */}
          {idleEvents.length > 1 && (
            <div className="idle-progress">
              <div className="idle-progress-fill" style={{ width: `${idleProgress * 100}%` }} />
            </div>
          )}
        </div>
      )}

      {/* ── Sheets ─────────────────────────────────────────────────────────── */}
      {addOpen && (
        <AddMilestoneSheet
          onSave={handleSave} onClose={closeSheet} existing={editTarget} draft={shareDraft}
          categories={categories}
          chapters={chapters}
          visibilityPrecomputed={visibilityPrecomputed}
          drilledChapter={drilledChapter}
          lives={lives}
          currentLifeId={currentLifeId}
        />
      )}
      {chapterSheetOpen && (
        <ChapterSheet
          onSave={handleChapterSave}
          onClose={closeChapterSheet}
          onDelete={handleChapterDelete}
          existing={editChapter}
          milestones={allMilestones}
          categories={categories}
          lives={lives}
          currentLifeId={currentLifeId}
        />
      )}
      {restoring && (
        <RestoreConfirm
          fileName={restoring.fileName}
          here={allMilestones.length}
          inFile={restoring.backup.milestones.length}
          onCancel={() => setRestoring(null)}
          onConfirm={handleRestoreConfirm}
        />
      )}
      {importing && (
        <ImportSheet
          backup={importing}
          lives={lives}
          onClose={() => setImporting(null)}
          onDone={handleImportDone}
        />
      )}
      {shareOpen && (
        <ShareSheet
          lives={lives}
          currentLifeId={currentLifeId}
          onClose={() => setShareOpen(false)}
          onShare={handleShareLives}
        />
      )}
      {livesSheet && (
        <LivesSheet
          lives={lives}
          milestones={allMilestones}
          chapters={allChapters}
          start={livesSheet}
          onClose={() => setLivesSheet(null)}
          onChanged={() => window.dispatchEvent(new Event('lifeglance:lives-changed'))}
          onDeleted={() => {
            // deleteLife changed milestones and chapters too: reload the full
            // lists (and the Lives). The app falls back to Me if this was the
            // Life on screen.
            window.dispatchEvent(new Event('lifeglance:milestones-reload'))
            getSyncEngine()?.upload()
          }}
        />
      )}
      {compareDetail && (
        <MilestoneDetail
          milestone={compareDetail.m}
          readOnly
          onClose={() => setCompareDetail(null)}
          onOpenInLife={() => { const id = compareDetail.life.id; setCompareDetail(null); setComparing(false); handleSwitchLife(id) }}
          openInLifeLabel={tl('openInLife', { name: lifeName(compareDetail.life, tl) })}
          birthday={birthDateOf(compareDetail.life) || ''}
          deathDate={compareDetail.life.deathDate || ''}
          lives={lives}
          categories={categories}
        />
      )}
      {detail && (
        <MilestoneDetail
          milestone={detail}
          onClose={() => setDetail(null)}
          onEdit={openEdit}
          onDelete={handleDelete}
          onDeleteSeries={handleDeleteSeries}
          birthday={lifeBirthday}
          deathDate={lifeDeath}
          lives={lives}
          categories={categories}
        />
      )}
      {searchOpen && (
        <SearchModal
          milestones={milestones}
          chapters={chapters}
          onSelect={handleSearchSelect}
          onClose={() => setSearchOpen(false)}
        />
      )}
      {helpOpen && (
        <HelpModal
          onClose={() => setHelpOpen(false)}
          onOpenShortcuts={() => setKbdOpen(true)}
        />
      )}
      {kbdOpen && (
        <KeyboardShortcutsModal onClose={() => setKbdOpen(false)} />
      )}
      {summaryOpen && (
        <SummaryModal
          milestones={milestones}
          onClose={() => setSummaryOpen(false)}
        />
      )}
      {hiddenListOpen && (
        <HiddenMilestonesModal
          items={hiddenMilestones}
          onClose={() => setHiddenListOpen(false)}
          onSelect={m => { setHiddenListOpen(false); setDetail(m) }}
        />
      )}
      {onThisDayOpen && (
        <OnThisDayModal
          items={onThisDayItems}
          onClose={() => setOnThisDayOpen(false)}
          onSelect={m => { setOnThisDayOpen(false); setDetail(m) }}
        />
      )}
      {settingsOpen && (
        <SettingsModal
          textSize={textSize}       onTextSizeChange={chooseTextSize}
          ultraCompact={ultraCompact}
          categories={categories}   onCategoriesChange={handleCategoriesChange}
          clustering={clustering}   onClusteringChange={v => {
            setClustering(v)
            localStorage.setItem('lifeglance-clustering', String(v))
          }}
          chapterLanes={chapterLanes} onChapterLanesChange={v => {
            setChapterLanes(v)
            localStorage.setItem('lifeglance-chapter-lanes', String(v))
          }}
          swimlanes={swimlanes} onSwimlanesChange={v => {
            setSwimlanes(v)
            localStorage.setItem('lifeglance-swimlanes', String(v))
          }}
          defaultZoom={defaultZoom} onDefaultZoomChange={v => setDefaultZoomState(setDefaultZoom(v))}
          zoomLabels={ZOOM_LABELS}
          idleAutoStart={idleAutoStart} onIdleAutoStartChange={v => {
            setIdleAutoStart(v)
            localStorage.setItem('lifeglance-idle-autostart', v ? 'on' : 'off')
          }}
          idleTimeoutMs={idleTimeoutMs} onIdleTimeoutChange={ms => {
            setIdleTimeoutMs(ms)
            localStorage.setItem('lifeglance-idle-timeout', String(ms))
          }}
          idleTimeoutOptions={IDLE_TIMEOUT_OPTIONS}
          birthday={birthday}       onBirthdayChange={v => {
            setBirthday(v)
            localStorage.setItem('lifeglance-birthday', v)
            localStorage.setItem('lifeglance-birthday-updated-at', new Date().toISOString())
            dirtyBirthday()
            // Birthday isn't part of milestones/chapters, so nudge the widget snapshot
            // to re-push (drives the Today widget's age line).
            window.dispatchEvent(new Event('lifeglance:widget-refresh'))
          }}
          milestones={milestones}
          onExportImage={handleExportImage}
          onSaveBackup={handleSaveBackup}
          onRestoreFile={handleRestoreFile}
          onImportIcsFile={handleImportIcsFile}
          onOpenCloudSync={onOpenCloudSync ? () => { setSettingsOpen(false); onOpenCloudSync() } : undefined}
          onOpenSubscription={onOpenSubscription ? () => { setSettingsOpen(false); onOpenSubscription() } : undefined}
          licenseSource={licenseSource}
          desktopUpdater={desktopUpdater}
          onOpenAutoBackup={() => { setSettingsOpen(false); setAutoBackupOpen(true) }}
          onOpenActivityLog={isIntegrationEnabled() ? () => { setSettingsOpen(false); setActivityLogOpen(true) } : undefined}
          onClose={() => setSettingsOpen(false)}
          onOpenLives={() => { setSettingsOpen(false); setLivesSheet('list') }}
          onShareLives={lives.length > 1 ? () => { setSettingsOpen(false); setShareOpen(true) } : undefined}
          onImportLivesFile={handleImportLivesFile}
        />
      )}
      {activityLogOpen && (
        <ActivityLogModal onClose={() => setActivityLogOpen(false)} />
      )}
      {icsImport && (
        <IcsImportModal
          candidates={icsImport.candidates}
          timedCount={icsImport.timedCount}
          categories={categories}
          onImport={handleIcsImport}
          onClose={() => setIcsImport(null)}
        />
      )}
      {mediaConfirm && (
        <div className="sheet-overlay" onClick={e => e.target === e.currentTarget && setMediaConfirm(null)}>
          <div className="media-confirm-modal">
            <p className="media-confirm-title">{t('mediaLargeFile')}</p>
            <p className="media-confirm-body">
              {t('mediaFileSize', { size: fmtBytes(mediaConfirm.fileSize) })}
              {mediaConfirm.remaining != null && (
                <> {t('mediaStorageRemaining', { size: fmtBytes(mediaConfirm.remaining) })}</>
              )}
            </p>
            <div className="media-confirm-actions">
              <button className="btn" onClick={() => setMediaConfirm(null)}>{tc('cancel')}</button>
              <button className="btn btn-filled" onClick={async () => {
                const { data, existing } = mediaConfirm
                setMediaConfirm(null)
                await executeSave(data, existing)
              }}>{t('mediaAttachAnyway')}</button>
            </div>
          </div>
        </div>
      )}
      {toast && (
        <div className={`toast toast-${toast.type}`} role="alert" onClick={() => setToast(null)}>
          {toast.message}
        </div>
      )}
      {cloudSyncOpen && (
        <CloudSyncModal
          syncStatus={syncStatus}
          syncError={syncError}
          syncHalted={syncHalted}
          lastSynced={lastSynced}
          vaultSkipped={vaultSkipped}
          onClose={() => setCloudSyncOpen(false)}
        />
      )}
      {autoBackupOpen && (
        <AutoBackupModal
          onClose={() => setAutoBackupOpen(false)}
        />
      )}
    </div>
  )
}
