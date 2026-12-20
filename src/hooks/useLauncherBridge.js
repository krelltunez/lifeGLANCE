import { useCallback, useEffect, useRef } from 'react'
import { addMilestone } from '../data/milestones'
import { ME_LIFE_ID, chaptersForLife, milestonesForLife } from '../data/lifeMembership'
import { getMilestoneTombstones } from '../sync/tombstones'
import { loadCategories } from '../utils/colors'
import { buildLauncherSnapshot, snapshotContent } from '../utils/launcherSnapshot'
import { applyLauncherWrites, readLedger } from '../utils/launcherWrites'
import {
  ackLauncherWrites, drainLauncherWrites, launcherAvailable, onLauncherWrite, pushLauncherSnapshot, touchLauncherHeartbeat,
} from '../native/launcherBridge'

const PUSH_DELAY_MS = 1_000

// GLANCElauncher (docs/launcher-integration.md): keeps the launcher's snapshot
// in step with the timeline and applies the milestones it captured. Inert
// anywhere but Android.
//
// `ready` is the timeline being on screen, so an app still in onboarding shows
// the launcher nothing. The widget push in App.jsx has the same triggers; a
// category recoloured in Settings goes out with the next one, at the latest when
// the app is left for the home screen.
export function useLauncherBridge({ ready, milestones, chapters, setMilestones, lastSynced }) {
  const latest = useRef({ milestones, chapters, lastSynced })
  // Same-effect order as App's own refs: updated before the push effect below.
  useEffect(() => { latest.current = { milestones, chapters, lastSynced } }, [milestones, chapters, lastSynced])

  const lastContent = useRef(null)
  const push = useCallback(async () => {
    const now = new Date()
    const snapshot = buildLauncherSnapshot({
      milestones:    milestonesForLife(latest.current.milestones, ME_LIFE_ID),
      chapters:      chaptersForLife(latest.current.chapters, ME_LIFE_ID),
      categories:    loadCategories(),
      birthday:      localStorage.getItem('lifeglance-birthday') || null,
      handledWrites: readLedger(),
      now,
    })
    const content = snapshotContent(snapshot)
    if (content !== lastContent.current && await pushLauncherSnapshot(snapshot)) lastContent.current = content
    const { lastSynced: synced } = latest.current
    await touchLauncherHeartbeat({
      checkedAt: now.toISOString(),
      ...(synced ? { syncedAt: new Date(synced).toISOString() } : {}),
    })
  }, [])

  // One drain at a time: two would each find a write not yet saved.
  const draining = useRef(Promise.resolve())
  const drain = useCallback(() => {
    draining.current = draining.current.then(async () => {
      const writes = await drainLauncherWrites()
      if (!writes.length) return
      const made = []
      const done = await applyLauncherWrites(writes, {
        exists: id =>
          latest.current.milestones.some(m => m.id === id) ||
          Object.prototype.hasOwnProperty.call(getMilestoneTombstones() ?? {}, id),
        create: async data => { made.push(await addMilestone(data)) },
      })
      if (made.length) {
        latest.current = { ...latest.current, milestones: [...latest.current.milestones, ...made] }
        setMilestones(prev => [...prev, ...made.filter(m => !prev.some(p => p.id === m.id))])
      }
      // The launcher hears that its writes landed before they leave the queue.
      await push()
      await ackLauncherWrites(done)
    }).catch(err => console.error('[launcher] drain failed:', err))
    return draining.current
  }, [push, setMilestones])

  useEffect(() => {
    if (!ready || !launcherAvailable()) return
    drain()
    const off = onLauncherWrite(drain)
    const onShow = () => { if (document.visibilityState === 'visible') drain() }
    document.addEventListener('visibilitychange', onShow)
    return () => { off(); document.removeEventListener('visibilitychange', onShow) }
  }, [ready, drain])

  useEffect(() => {
    if (!ready || !launcherAvailable()) return
    const timer = setTimeout(push, PUSH_DELAY_MS)
    const onHide = () => { if (document.visibilityState === 'hidden') push() }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('lifeglance:widget-refresh', push)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('lifeglance:widget-refresh', push)
    }
  }, [ready, milestones, chapters, lastSynced, push])
}
