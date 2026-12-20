import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import Onboarding   from './components/onboarding/Onboarding'
import TimelineView from './components/timeline/TimelineView'
import CloudSyncModal from './components/sync/CloudSyncModal'
import SyncPassphraseModal from './components/sync/SyncPassphraseModal'
import { initDB, dbGetAll, dbGetAllChapters } from './data/db'
import { backfillMediaIds } from './data/milestones'
import { ME_LIFE_ID, milestonesForLife, chaptersForLife, isInLife, isChapterInLife, applyScopedUpdate } from './data/lifeMembership'
import { loadLives } from './data/lives'
import { initSyncEngine, getSyncEngine } from './sync/engine'
import { useDirectAccessSync } from './hooks/useDirectAccessSync'
import { useSnapshotFileSync } from './hooks/useSnapshotFileSync'
import { icloudTransport } from './sync/icloud'
import ICloudFirstRunModal from './components/sync/ICloudFirstRunModal'
import { initDbSyncEngine, getDbSyncEngine } from './sync/dbSync'
import { FILE_CRYPTO_CONFIG } from './sync/cryptoConfig.js'
import { initSessionKey } from '@glance-apps/sync'
import { combineTierErrors } from './sync/status'
import { useVaultEventStream } from './hooks/useVaultEventStream'
import { drainIntentsNow } from './hooks/useIntentPoller'
import { buildWidgetSnapshot } from './utils/widgetSnapshot'
import { pushWidgetSnapshot } from './native/widgetBridge'
import { useLauncherBridge } from './hooks/useLauncherBridge'
import { buildSpotlightIndex } from './utils/spotlightIndex'
import { maybePushSpotlightIndex } from './native/spotlightBridge'
import { useSubscription } from './billing/billing'
import PaywallModal from './components/billing/PaywallModal'
import ReviewerBanner from './components/billing/ReviewerBanner'
import UpdateNotice from './components/ui/UpdateNotice'
import { useAppUpdates } from './hooks/useAppUpdates'

// Which Life is on screen, per device.
const CURRENT_LIFE_KEY = 'lifeglance-current-life'

export default function App() {
  const { t } = useTranslation('common')
  const [screen,      setScreen]      = useState('loading')  // loading | onboarding | timeline
  const [milestones,  setMilestones]  = useState([])
  const [chapters,    setChapters]    = useState([])
  const [syncStatus,  setSyncStatus]  = useState('idle')
  const [syncError,   setSyncError]   = useState(null)
  const [syncHalted,  setSyncHalted]  = useState(false)
  // Vault (DB-tier) error, kept SEPARATE from the WebDAV tier's syncError so
  // the two engines' cycles can't clobber each other's state; the display
  // combines them with precedence (combineTierErrors). Shape:
  // { message, code, hard } | null. hard=true is the sync 1.10 credential
  // halt, which the engine re-surfaces on every attempted cycle — so
  // clear-on-null is safe (nulls never arrive while halted).
  const [vaultError,  setVaultError]  = useState(null)
  const [lastSynced,  setLastSynced]  = useState(null)
  // Per-row quarantine signal from the sync engine: { count, entityIds, at } | null.
  // Drives a transient toast (TimelineView) and a durable amber note (CloudSyncModal).
  const [vaultSkipped, setVaultSkipped] = useState(null)
  const [showPassphraseModal, setShowPassphraseModal] = useState(false)
  // True once the sync engine exists: the Direct Access cycle builds and
  // applies through it (engine.js buildEnginePayload / applyEnginePayload).
  const [syncEngineReady, setSyncEngineReady] = useState(false)
  const [cloudSyncOpen, setCloudSyncOpen] = useState(false)

  // Demo-data state (hosted-eval only). Presence of the persisted demo-state key
  // means sample data is loaded and drives the persistent banner. The whole
  // feature is gated on the VITE_DEMO literal so it tree-shakes out of every
  // build except the Vercel one.
  // No setter: seed and clear both reload the page, so this is re-read on mount.
  const [demoLoaded] = useState(
    () => import.meta.env.VITE_DEMO && !!localStorage.getItem('lifeglance-demo-state')
  )

  async function handleClearDemo() {
    if (!import.meta.env.VITE_DEMO) return
    if (!window.confirm('Remove the sample data? Anything you created yourself will be kept.')) return
    const { clearDemo } = await import('./demo/demo')
    await clearDemo()
    // Reload WITHOUT the ?demo=1 param, or the deep-link auto-seed would just
    // re-seed on the now-empty timeline and Clear would appear to do nothing.
    const url = new URL(location.href)
    url.searchParams.delete('demo')
    location.replace(url.pathname + url.search + url.hash)
  }

  // Entitlement engine — inert (ungated, 'channel' source) everywhere except
  // the store builds (Play on Android, the iOS app, the Mac App Store desktop
  // build), the only ones that get an adapter (src/billing/billing.js).
  const billing = useSubscription()
  const [subscriptionOpen, setSubscriptionOpen] = useState(false)

  // A reviewer code unlocks the app but leaves no way back to the paywall — the
  // only surface that shows the in-app purchases. The billing engine exposes no
  // revoke, so clear the reviewer-unlock key directly and reload; with no
  // entitlement the gate (and the IAPs) returns.
  const exitReviewerMode = () => {
    try { localStorage.removeItem('glance-billing.reviewer-unlock') } catch { /* storage unavailable */ }
    location.reload()
  }

  // Dev-only: force the paywall on the web build so the gate + reviewer flow can
  // be exercised with `npm run dev` (visit /?wall). The real gate is
  // store-builds-only, and the ungated engine always reports isUnlocked, so this
  // path can't key off it — show unless already reviewer-unlocked.
  const devWall = import.meta.env.DEV && new URLSearchParams(location.search).has('wall')

  const [portraitWarn, setPortraitWarn] = useState(
    () => window.matchMedia('(orientation: portrait) and (max-width: 1024px)').matches
  )

  // Lives, and the one on screen. The app state keeps every Life's milestones
  // and chapters, because sync has to see all of them; the timeline gets the
  // current Life's view, and its updates are folded back into the full lists.
  // The current Life is remembered per device and falls back to Me when it
  // no longer exists (deleted here or on another device).
  const [lives, setLives] = useState([])
  const [chosenLifeId, setChosenLifeId] = useState(
    () => { try { return localStorage.getItem(CURRENT_LIFE_KEY) || ME_LIFE_ID } catch { return ME_LIFE_ID } }
  )
  const currentLifeId = lives.some(l => l.id === chosenLifeId) ? chosenLifeId : ME_LIFE_ID
  const switchLife = useCallback((id) => {
    setChosenLifeId(id)
    try { localStorage.setItem(CURRENT_LIFE_KEY, id) } catch { /* not remembered; still switches */ }
  }, [])
  const reloadLives = useCallback(() => { loadLives().then(setLives).catch(() => {}) }, [])
  const lifeMilestones = useMemo(() => milestonesForLife(milestones, currentLifeId), [milestones, currentLifeId])
  const lifeChapters   = useMemo(() => chaptersForLife(chapters, currentLifeId), [chapters, currentLifeId])
  const setLifeMilestones = useCallback(
    (update) => setMilestones(prev => applyScopedUpdate(prev, update, m => isInLife(m, currentLifeId))),
    [currentLifeId],
  )
  const setLifeChapters = useCallback(
    (update) => setChapters(prev => applyScopedUpdate(prev, update, c => isChapterInLife(c, currentLifeId))),
    [currentLifeId],
  )

  const milestonesRef = useRef(milestones)
  const chaptersRef   = useRef(chapters)

  // Keep refs in sync with state every render
  useEffect(() => { milestonesRef.current = milestones }, [milestones])
  useEffect(() => { chaptersRef.current = chapters }, [chapters])

  useEffect(() => {
    const mq = window.matchMedia('(orientation: portrait) and (max-width: 1024px)')
    const handler = (e) => setPortraitWarn(e.matches)
    mq.addEventListener('change', handler)
    return () => mq.removeEventListener('change', handler)
  }, [])

  // Lives change locally (the Lives sheet), through sync (both tiers announce
  // 'lifeglance:lives-changed'), and with a restore or a Life's deletion (which
  // also reloads milestones). Reload the list on each.
  useEffect(() => {
    reloadLives()
    const events = ['lifeglance:lives-changed', 'lifeglance:milestones-reload', 'lifeglance:sync-applied']
    for (const e of events) window.addEventListener(e, reloadLives)
    return () => { for (const e of events) window.removeEventListener(e, reloadLives) }
  }, [reloadLives])

  // Reload milestones from the store on demand — e.g. after the media backfill
  // writes real-hash slots, so the newly vault-backed media appears immediately.
  useEffect(() => {
    // Chapters too: a backup restore replaces both stores outright, and the
    // timeline only holds its own Life's view of them.
    const reload = () => {
      dbGetAll().then(setMilestones).catch(() => {})
      dbGetAllChapters().then(setChapters).catch(() => {})
    }
    window.addEventListener('lifeglance:milestones-reload', reload)
    return () => window.removeEventListener('lifeglance:milestones-reload', reload)
  }, [])

  useEffect(() => {
    initDB()
      .then(() => {
        if (import.meta.env.DEV) import('./data/devtools').then(m => m.registerDevtools())
        navigator.storage?.persist?.()
        return backfillMediaIds().then(() => Promise.all([dbGetAll(), dbGetAllChapters()]))
      })
      .then(([all, allChapters]) => {
        // ?demo=1 deep link — auto-seed the sample timeline, subject to the build
        // gate AND the empty-timeline condition (never clobbers real data), then
        // reload so the rest of this init runs against the seeded store. Already
        // seeded (or non-empty) falls through to the normal path.
        if (
          import.meta.env.VITE_DEMO &&
          all.length === 0 &&
          !localStorage.getItem('lifeglance-demo-state') &&
          new URLSearchParams(location.search).get('demo') === '1'
        ) {
          import('./demo/demo').then(async ({ loadDemo }) => {
            await loadDemo()
            location.reload()
          })
          return
        }

        setMilestones(all)
        setChapters(allChapters)
        reloadLives()   // the store is open now; the mount-time read may have run first
        setScreen(all.length === 0 ? 'onboarding' : 'timeline')

        // Initialize sync engine after IDB is ready
        initSyncEngine({
          milestonesRef,
          chaptersRef,
          setMilestones,
          setChapters,
          setSyncStatus,
          setSyncError,
          setSyncHalted,
          setLastSynced,
          setShowPassphraseModal,
          setVaultSkipped,
        })
        setSyncEngineReady(true)

        // GLANCEvault database-sync engine, constructed ALONGSIDE the WebDAV
        // engine above. Returns null (fully inert) unless the vault is enabled in
        // the cloud-sync config — vault sync is opt-in and never replaces WebDAV.
        initDbSyncEngine({
          setMilestones,
          setChapters,
          // Vault intents/blob key can't be derived without the passphrase. When
          // it's missing and vault intents are in use, prompt for it (same modal
          // the WebDAV engine uses); onUnlocked re-runs the DB sync to derive it.
          onPassphraseRequired: () => setShowPassphraseModal(true),
          // Surface vault-side errors (issue #289): KEY_MISMATCH, network, and
          // the sync 1.10 CREDENTIAL_INVALID halt / QUOTA_EXCEEDED all arrive
          // here. The engine emits (message, code, isHardStop) and fires
          // (null, null, false) as its clean-cycle reset.
          onError: (message, code, isHardStop) => {
            setVaultError(message == null ? null : { message, code, hard: !!isHardStop })
          },
        })

        // Restore encryption session key from IDB so the passphrase prompt
        // only appears when the key genuinely isn't stored (first setup or
        // new device), not on every page load.
        // Shared file-tier crypto config: carries the SecureStore key hooks
        // on native shells (either/or with IndexedDB — see cryptoConfig.js).
        initSessionKey({ ...FILE_CRYPTO_CONFIG })
      })
      .catch((err) => {
        console.error('DB init failed:', err)
        setScreen('onboarding')
      })
  }, [reloadLives])   // stable (useCallback with no deps): runs once, as before

  // Direct Access (docs/direct-access.md): the folder tier's poll and its
  // prompts. Inert on the web and on a shell without the plugin. A file this
  // device cannot read raises the same passphrase prompt the other tiers use;
  // onUnlocked below kicks a cycle so the folder is read with the key.
  const directAccess = useDirectAccessSync({
    ready: syncEngineReady,
    onKeyNeeded: () => setShowPassphraseModal(true),
    onEncryptedUnreadable: () => setShowPassphraseModal(true),
  })

  // iCloud (docs/icloud-sync.md): zero-config sync in the app's own container
  // on iOS, on unless switched off on this device. Plaintext under Apple's
  // iCloud encryption, so it never asks for a passphrase; a fresh install
  // facing iCloud data is asked before anything is restored (firstRun).
  const icloud = useSnapshotFileSync({
    transport: icloudTransport,
    ready: syncEngineReady,
    onKeyNeeded: () => setShowPassphraseModal(true),
  })

  // Newer desktop versions: the in-app updater in the builds that have one,
  // the release notice in the others (useAppUpdates.js); never anything
  // elsewhere.
  const appUpdates = useAppUpdates()

  // "Restore from iCloud" is answered on a fresh install, so over the
  // onboarding screen. Once the timeline has arrived, show it: the answer was
  // to bring a life back, not to enter one again.
  const restoringFromICloudRef = useRef(false)
  const acceptICloudFirstRun = icloud.acceptFirstRun
  const restoreFromICloud = useCallback(() => {
    restoringFromICloudRef.current = true
    acceptICloudFirstRun()
  }, [acceptICloudFirstRun])
  useEffect(() => {
    if (!restoringFromICloudRef.current || screen !== 'onboarding' || milestones.length === 0) return
    restoringFromICloudRef.current = false
    setScreen('timeline')
  }, [milestones, screen])

  // The Direct Access intents poller cannot reach the passphrase modal; it
  // asks through this event (useIntentPoller.js) when the event set holds a
  // sealed envelope this device has no key for.
  useEffect(() => {
    const onRequired = () => setShowPassphraseModal(true)
    window.addEventListener('lifeglance:passphrase-required', onRequired)
    return () => window.removeEventListener('lifeglance:passphrase-required', onRequired)
  }, [])

  // GLANCEvault SSE push: instant drains of the same sync/intents paths the
  // intervals below poll. Purely additive — the polls stay the correctness
  // backstop, and the hook is inert unless the vault is enabled (and re-reads
  // the config on lifeglance:vault-config-changed).
  useVaultEventStream({
    drainSync: () => { getDbSyncEngine()?.sync() },
    drainIntents: drainIntentsNow,
  })

  // Sync interval — trigger sync every 60 seconds with a random initial jitter
  // so multiple browser windows don't stay phase-locked after a hot reload.
  useEffect(() => {
    const jitter = Math.random() * 30_000
    let id
    const t = setTimeout(() => {
      getSyncEngine()?.sync()
      getDbSyncEngine()?.sync()
      id = setInterval(() => { getSyncEngine()?.sync(); getDbSyncEngine()?.sync() }, 60_000)
    }, jitter)
    return () => { clearTimeout(t); clearInterval(id) }
  }, [])

  // Auto-backup timer — checks every 60s if a scheduled backup is due.
  // Skips if cloud sync encryption is configured but the session key isn't loaded yet
  // (avoids writing unencrypted backup files).
  useEffect(() => {
    const INTERVALS = { hourly: 3_600_000, daily: 86_400_000, weekly: 604_800_000 }
    const tick = async () => {
      try {
        const backupCfg = JSON.parse(localStorage.getItem('lifeglance-auto-backup-config') ?? 'null')
        if (!backupCfg?.remoteEnabled) return
        const freq = backupCfg.frequency ?? 'daily'
        const interval = INTERVALS[freq] ?? INTERVALS.daily
        const lastKey = `lifeglance-backup-last-${freq}`
        const last = Number(localStorage.getItem(lastKey) ?? '0')
        if (Date.now() - last < interval) return
        const engine = getSyncEngine()
        const syncCfg = engine?.getConfig()
        if (!syncCfg?.enabled) return
        if (syncCfg?.encrypt && !engine?.hasEncryptionReady?.()) return
        await engine?.runBackup(freq)
        localStorage.setItem(lastKey, String(Date.now()))
      } catch (err) {
        console.error('[auto-backup]', err)
      }
    }
    const id = setInterval(tick, 60_000)
    return () => clearInterval(id)
  }, [])

  // Upload on data changes (debounced 5s)
  const uploadTimerRef = useRef(null)
  useEffect(() => {
    if (screen !== 'timeline') return
    if (uploadTimerRef.current) clearTimeout(uploadTimerRef.current)
    uploadTimerRef.current = setTimeout(() => {
      getSyncEngine()?.upload()
    }, 5_000)
    // Push-on-write for the vault tier: a debounced vault-only push so a local
    // edit reaches GLANCEvault promptly (even on a backgrounded device) without
    // waiting for the 60s cycle or an app reopen. No-op when vault is disabled.
    getDbSyncEngine()?.pushDebounced()
    return () => clearTimeout(uploadTimerRef.current)
  }, [milestones, chapters, screen])

  // Push a render-ready snapshot to the native home-screen widgets. Debounced on
  // data changes (parallel to the sync upload above), and flushed immediately when
  // the app backgrounds so the widget reflects the latest state by the time the
  // user is looking at the home screen. No-op on web. Reading birthday from
  // localStorage here keeps this independent of TimelineView's local copy.
  const widgetTimerRef = useRef(null)
  useEffect(() => {
    if (screen !== 'timeline') return

    const flush = () => {
      const birthday = localStorage.getItem('lifeglance-birthday') || null
      let pins = {}
      try { pins = JSON.parse(localStorage.getItem('lifeglance-pins') || '{}') } catch { /* ignore malformed pins */ }
      // Widgets and Spotlight are Me-only in v5.0, whichever Life is on screen.
      const meMilestones = milestonesForLife(milestonesRef.current, ME_LIFE_ID)
      const meChapters   = chaptersForLife(chaptersRef.current, ME_LIFE_ID)
      pushWidgetSnapshot(
        buildWidgetSnapshot(meMilestones, meChapters, birthday, new Date(), pins)
      )
      // Same trigger discipline feeds Core Spotlight on iOS (no-op elsewhere).
      // Factory form so the full index is only built where a plugin will take it;
      // the bridge also skips the push when the payload hasn't changed.
      maybePushSpotlightIndex(() =>
        buildSpotlightIndex(meMilestones, meChapters)
      )
    }

    if (widgetTimerRef.current) clearTimeout(widgetTimerRef.current)
    widgetTimerRef.current = setTimeout(flush, 1_000)

    const onHide = () => { if (document.visibilityState === 'hidden') flush() }
    document.addEventListener('visibilitychange', onHide)
    // Settings that aren't part of milestones/chapters (e.g. birthday) dispatch this
    // event so the widget snapshot re-pushes immediately rather than waiting for the
    // next data change or app background.
    window.addEventListener('lifeglance:widget-refresh', flush)
    return () => {
      clearTimeout(widgetTimerRef.current)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('lifeglance:widget-refresh', flush)
    }
  }, [milestones, chapters, screen])

  // GLANCElauncher's lifeGLANCE page (docs/launcher-integration.md): pushes its
  // snapshot and applies the milestones captured there. No-op off Android.
  useLauncherBridge({ ready: screen === 'timeline', milestones, chapters, setMilestones, lastSynced })

  function handleOnboardingComplete(initial) {
    setMilestones(initial)
    setScreen('timeline')
  }

  // One indicator, two tiers: precedence applied at render time (status.js).
  const { error: displayError, halted: displayHalted } = combineTierErrors(syncError, syncHalted, vaultError)

  const content = screen === 'loading' ? (
    <div className="app-loading">
      <span className="cursor" style={{ width: '8px', height: '8px', borderRadius: '50%' }} />
    </div>
  ) : screen === 'onboarding' ? (
    <Onboarding onComplete={handleOnboardingComplete} />
  ) : (
    <TimelineView
      milestones={lifeMilestones}
      setMilestones={setLifeMilestones}
      chapters={lifeChapters}
      setChapters={setLifeChapters}
      allMilestones={milestones}
      allChapters={chapters}
      lives={lives}
      currentLifeId={currentLifeId}
      onSwitchLife={switchLife}
      syncStatus={syncStatus}
      syncError={displayError}
      syncHalted={displayHalted}
      lastSynced={lastSynced}
      vaultSkipped={vaultSkipped}
      onOpenCloudSync={() => setCloudSyncOpen(true)}
      onOpenSubscription={billing.gated ? () => setSubscriptionOpen(true) : undefined}
      desktopUpdater={appUpdates}
      licenseSource={
        // Passed on every channel, not just gated ones: on an ungated build it
        // reads 'channel' and settings then says "This build is fully unlocked"
        // — the only in-app way to tell the sideload build from the Play one.
        billing.entitlementSource
      }
      demoLoaded={import.meta.env.VITE_DEMO && demoLoaded}
      onClearDemo={import.meta.env.VITE_DEMO ? handleClearDemo : undefined}
    />
  )

  return (
    <>
      {content}
      {portraitWarn && (
        <div className="portrait-overlay">
          <div className="logo">
            <span className="logo-life">life</span>
            <span className="logo-glance">GLANCE</span>
          </div>
          <div className="portrait-rotate-icon">&#x21BA;</div>
          <div className="portrait-message">
            {t('portraitMessage')}
          </div>
        </div>
      )}
      {cloudSyncOpen && (
        <CloudSyncModal
          syncStatus={syncStatus}
          syncError={displayError}
          syncHalted={displayHalted}
          lastSynced={lastSynced}
          vaultSkipped={vaultSkipped}
          directAccess={directAccess}
          icloud={icloud}
          onClose={() => setCloudSyncOpen(false)}
        />
      )}
      <UpdateNotice
        update={appUpdates.card}
        onDismiss={() => appUpdates.dismiss(appUpdates.card?.version)}
        onDownload={appUpdates.download}
        onInstall={appUpdates.install}
      />
      <ICloudFirstRunModal
        info={icloud.firstRun}
        onRestore={restoreFromICloud}
        onStartFresh={icloud.declineFirstRun}
      />
      {showPassphraseModal && (
        <SyncPassphraseModal
          onClose={() => setShowPassphraseModal(false)}
          onUnlocked={() => {
            setShowPassphraseModal(false)
            getSyncEngine()?.sync()
            // Now that the passphrase is in session, run the DB sync too so the
            // vault intents/blob key derives (bootstrapIntentsRootKey) and held
            // intents flush.
            getDbSyncEngine()?.sync()
            // And the folder tier, which may have been held on an envelope.
            void directAccess.runSync()
            void icloud.runSync()
            // Intents held for the key (the Direct Access event set derives
            // its key from the passphrase now in memory) re-drain at once.
            window.dispatchEvent(new Event('lifeglance:intents-key-ready'))
          }}
        />
      )}
      {subscriptionOpen && (
        <PaywallModal mode="status" billing={billing} onClose={() => setSubscriptionOpen(false)} />
      )}
      {/* Reviewer-only banner with a way back to the paywall (the sole IAP
          surface). Shown only when unlocked via a reviewer code, never for
          purchasers. Never coincident with the gate — exiting reloads. */}
      {billing.isReviewerUnlocked && (
        <ReviewerBanner onExit={exitReviewerMode} />
      )}
      {/* The hard gate renders last so it covers every other surface. The
          engine handles offline/anti-flash itself — gate on isUnlocked only.
          The devWall branch forces it in a dev web build (see above). */}
      {((billing.gated && !billing.isUnlocked) || (devWall && !billing.isReviewerUnlocked)) && (
        <PaywallModal mode="gate" billing={billing} />
      )}
    </>
  )
}
