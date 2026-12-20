import { Capacitor, registerPlugin } from '@capacitor/core'

// Native bridge to the GLANCElauncher integration (docs/launcher-integration.md).
// Android only: the launcher is an Android home screen, and no plugin is
// registered elsewhere.
//
//   updateSnapshot({ json })   store the launcher snapshot, notify the provider's observers
//   touchHeartbeat({ json })   merge { checkedAt, syncedAt } into the stamps
//   drainPendingIntents()      the launcher's queued writes; they stay queued until acked
//   ackIntents({ ids })        take handled writes off the queue
//   'pendingIntent' event      a write arrived while the app was running
const LauncherBridge = registerPlugin('LauncherBridge')

export const launcherAvailable = () =>
  Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('LauncherBridge')

// None of these may disrupt the app: a failure leaves the launcher on its last
// snapshot, and an unacknowledged write is delivered again.
async function call(name, args, fallback) {
  if (!launcherAvailable()) return fallback
  try {
    return (await LauncherBridge[name](args)) ?? fallback
  } catch (err) {
    console.warn(`[launcherBridge] ${name} failed:`, err)
    return fallback
  }
}

export async function pushLauncherSnapshot(snapshot) {
  const done = await call('updateSnapshot', { json: JSON.stringify(snapshot) }, false)
  return done !== false
}

export const touchLauncherHeartbeat = (stamps) =>
  call('touchHeartbeat', { json: JSON.stringify(stamps) }, undefined)

/** The queued writes, oldest first: [{ action, payload, clientId }]. */
export async function drainLauncherWrites() {
  const res = await call('drainPendingIntents', undefined, null)
  try {
    const parsed = JSON.parse(res?.intents || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(e => e && typeof e.action === 'string' && typeof e.clientId === 'string' && e.clientId)
      .map(e => ({ action: e.action, payload: e.payload && typeof e.payload === 'object' ? e.payload : {}, clientId: e.clientId }))
  } catch {
    return []
  }
}

export async function ackLauncherWrites(ids) {
  if (ids.length) await call('ackIntents', { ids: JSON.stringify(ids) }, undefined)
}

/** Calls back when a write lands while the app runs. Returns an unsubscribe. */
export function onLauncherWrite(callback) {
  if (!launcherAvailable()) return () => {}
  let handle = null
  let cancelled = false
  Promise.resolve(LauncherBridge.addListener('pendingIntent', callback))
    .then(h => { if (cancelled) h?.remove?.(); else handle = h })
    .catch(() => {})
  return () => { cancelled = true; handle?.remove?.() }
}
