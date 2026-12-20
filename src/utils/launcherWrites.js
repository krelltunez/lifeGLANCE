import { buildDateFromParts } from './dates'

// Writes from GLANCElauncher (docs/launcher-integration.md). The native
// LauncherIntentReceiver queues { action, payload, clientId }; useLauncherBridge
// drains the queue here. Every write carries a client id, which becomes the
// milestone's own id, so a write sent or delivered twice makes one milestone.
// What landed is kept in a ledger that rides the snapshot, so the launcher can
// see it and stop re-sending.

export const LAUNCHER_CREATE = 'com.lifeglance.app.launcher.CREATE'

const LEDGER_KEY = 'lifeglance-launcher-handled'
const LEDGER_LIMIT = 200
const PRECISIONS = new Set(['year', 'month', 'day'])

export function readLedger(store = localStorage) {
  try {
    const parsed = JSON.parse(store.getItem(LEDGER_KEY) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function recordHandled(entry, store) {
  try {
    store.setItem(LEDGER_KEY, JSON.stringify([...readLedger(store), entry].slice(-LEDGER_LIMIT)))
  } catch { /* storage unavailable: the milestone's own id still dedupes */ }
}

/**
 * The milestone a CREATE payload ({ title, date: 'YYYY-MM-DD', date_precision })
 * asks for, or null when it names none. The date goes through
 * buildDateFromParts, so it is stored exactly as the add sheet stores one.
 */
export function milestoneFromPayload(payload, clientId) {
  const title = typeof payload?.title === 'string' ? payload.title.trim() : ''
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(payload?.date ?? '')
  if (!title || !parts) return null
  const precision = PRECISIONS.has(payload.date_precision) ? payload.date_precision : 'day'
  const date = buildDateFromParts(parts[2], parts[1], precision, parts[3])
  if (Number.isNaN(date.getTime())) return null
  return { id: clientId, title, date, date_precision: precision, category: 'personal' }
}

/**
 * Applies queued writes in order. `create(data)` saves one milestone;
 * `exists(id)` is true for one already here or deleted (a replayed create must
 * not bring it back). Returns the client ids that are done with, to be taken
 * off the native queue. One whose save failed is not among them, so it is
 * delivered again.
 */
export async function applyLauncherWrites(writes, { create, exists, store = localStorage, now = () => new Date() }) {
  const done = []
  for (const write of writes) {
    const { action, payload, clientId } = write
    if (readLedger(store).some(e => e.clientId === clientId)) { done.push(clientId); continue }
    const data = action === LAUNCHER_CREATE ? milestoneFromPayload(payload, clientId) : null
    try {
      if (data && !exists(clientId)) await create(data)
    } catch (err) {
      console.error('[launcher] write failed, kept for the next drain:', err)
      continue
    }
    // A write that names nothing to make is done with too: re-sending it
    // would never go better.
    recordHandled({
      clientId,
      action:   'create',
      entityId: data ? clientId : null,
      at:       now().toISOString(),
    }, store)
    done.push(clientId)
  }
  return done
}
