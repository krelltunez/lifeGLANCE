// A Life's home range (issue #448): fixed dates its timeline opens on, instead
// of a span around today. Stored on the Life record as
//   homeRange: { on, start, end }   both dates YYYY-MM-DD
// so it syncs and is in backups. Turned off, it keeps its dates. It is a place
// to start from and come back to, never a limit: pan and zoom stay free.

/** The widest range, the same as the widest pinch (PINCH_MAX_HALF_MS). */
export const HOME_RANGE_MAX_YEARS = 300

const YEAR_MS = 365.25 * 24 * 3600 * 1000

// Local midnight of a YYYY-MM-DD, `addDays` later; NaN for anything else.
function localMidnight(date, addDays = 0) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '')
  if (!m) return NaN
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  if (d.getMonth() !== Number(m[2]) - 1) return NaN   // e.g. February 31
  d.setDate(d.getDate() + addDays)
  return d.getTime()
}

/** What is wrong with two dates: 'incomplete', 'order', 'tooLong', or null. */
export function homeRangeError(start, end) {
  const startMs = localMidnight(start), endMs = localMidnight(end)
  if (isNaN(startMs) || isNaN(endMs)) return 'incomplete'
  if (endMs <= startMs) return 'order'
  if ((endMs - startMs) / YEAR_MS > HOME_RANGE_MAX_YEARS) return 'tooLong'
  return null
}

/**
 * The range a Life's timeline opens on, or null when it has none, it is off, or
 * its dates cannot be used. The end date is included, to its last moment.
 */
export function homeRangeOf(life) {
  const r = life?.homeRange
  if (!r?.on || homeRangeError(r.start, r.end)) return null
  const startMs = localMidnight(r.start), endMs = localMidnight(r.end, 1)
  return { startMs, endMs, centerMs: (startMs + endMs) / 2, halfMs: (endMs - startMs) / 2 }
}
