import { safeLocale } from './locale'

export const ZOOM_LEVELS = ['decades', '30yr', 'years', 'months', 'weeks']

// Half-range in milliseconds for each named zoom level (total range = 2×)
const HALF_RANGE_MS = {
  decades: 50  * 365.25 * 24 * 3600 * 1000,
  '30yr':  30  * 365.25 * 24 * 3600 * 1000,
  years:   10  * 365.25 * 24 * 3600 * 1000,
  months:  18  *  30.44 * 24 * 3600 * 1000,
  weeks:   13  *   7    * 24 * 3600 * 1000,
}

// Where today sits on screen for each view mode (0 = left edge, 1 = right edge)
const VIEW_ANCHOR = { all: 0.5, past: 0.88, future: 0.12 }

// customHalfMs is only used when zoom === 'custom'
export function getTimeRange(zoom, centerMs, customHalfMs = 0) {
  const half = zoom === 'custom' ? customHalfMs : HALF_RANGE_MS[zoom]
  return { startMs: centerMs - half, endMs: centerMs + half }
}

// Like getTimeRange but today (anchorMs) is placed at VIEW_ANCHOR[viewMode]
// instead of always at the center. All three modes produce the same total span.
export function getTimeRangeForView(zoom, anchorMs, viewMode = 'all', customHalfMs = 0) {
  const half     = zoom === 'custom' ? customHalfMs : HALF_RANGE_MS[zoom]
  const span     = half * 2
  const fraction = VIEW_ANCHOR[viewMode] ?? 0.5
  const startMs  = anchorMs - fraction * span
  return { startMs, endMs: startMs + span }
}

export function dateToX(dateMs, startMs, endMs, width) {
  const span = endMs - startMs
  if (span === 0) return width / 2
  return ((dateMs - startMs) / span) * width
}

export function xToMs(x, startMs, endMs, width) {
  return startMs + (x / width) * (endMs - startMs)
}

export function getMsPerPx(zoom, width, customHalfMs = 0) {
  const half = zoom === 'custom' ? customHalfMs : HALF_RANGE_MS[zoom]
  return (half * 2) / width
}

/** Half the span a zoom shows, in ms. */
export function halfSpanMs(zoom, customHalfMs = 0) {
  return HALF_RANGE_MS[zoom] ?? customHalfMs
}

/**
 * The named level one step in (dir 1) or out (dir -1), or null at the end. From
 * a span that is not a named level (custom, or a home range) that is the nearest
 * level that really is tighter or wider than what is on screen.
 */
export function stepZoomLevel(zoom, dir, customHalfMs = 0) {
  const idx = ZOOM_LEVELS.indexOf(zoom)
  if (idx !== -1) return ZOOM_LEVELS[idx + dir] ?? null
  // 1%: a custom span equal to a level is that level, not a step away from it.
  const next = dir > 0
    ? ZOOM_LEVELS.find(z => HALF_RANGE_MS[z] < customHalfMs * 0.99)
    : ZOOM_LEVELS.filter(z => HALF_RANGE_MS[z] > customHalfMs * 1.01).pop()
  return next ?? null
}

// Pinch-to-zoom bounds, expressed as half-span in ms: ~1 month visible at max
// zoom-in, ~300 years visible at max zoom-out.
export const PINCH_MIN_HALF_MS = 14  * 24 * 3600 * 1000
export const PINCH_MAX_HALF_MS = 150 * 365.25 * 24 * 3600 * 1000

// Given the view state captured at the start of a pinch gesture and the live
// finger geometry, compute the new half-span and pan offset. `distRatio` is the
// current finger distance over the distance at gesture start (>1 = fingers
// spreading = zoom in). The timestamp under the starting midpoint is kept under
// the current midpoint, so content follows the fingers (two-finger pan + zoom
// combined). `nowMs` cancels out, so this is pure and unit-testable.
export function computePinchZoom({
  startHalfMs, startPanMs, viewMode = 'all', width,
  startMidX, midX, distRatio,
  minHalfMs = PINCH_MIN_HALF_MS, maxHalfMs = PINCH_MAX_HALF_MS,
}) {
  const fraction = VIEW_ANCHOR[viewMode] ?? 0.5
  const half     = Math.max(minHalfMs, Math.min(maxHalfMs, startHalfMs / distRatio))
  const kStart   = startMidX / width - fraction
  const kCur     = midX / width - fraction
  const panMs    = startPanMs + startHalfMs * 2 * kStart - half * 2 * kCur
  return { halfMs: half, panMs }
}

// ── Wheel / trackpad gestures ─────────────────────────────────────────────────
// A wheel event either pans (horizontal two-finger swipe, tilt wheel, Shift+wheel)
// or steps the zoom (vertical scroll, and trackpad pinch, which Chromium reports
// as a wheel event with ctrlKey). A trackpad swipe carries small cross-axis
// deltas, so the axis chosen by a gesture's first event is kept until the
// stream pauses for WHEEL_GESTURE_GAP_MS: one swipe never both pans and zooms.
export const WHEEL_GESTURE_GAP_MS = 200
export const WHEEL_LINE_PX = 16   // DOM_DELTA_LINE → px (Firefox's mouse-wheel mode)

// Convert a wheel delta to CSS pixels per its deltaMode (0 px, 1 line, 2 page).
export function wheelDeltaPx(delta, deltaMode = 0, pagePx = 800) {
  if (deltaMode === 1) return delta * WHEEL_LINE_PX
  if (deltaMode === 2) return delta * pagePx
  return delta
}

// The horizontal component a wheel event asks to pan by (in the event's own
// units): deltaX when it dominates, or the vertical delta when Shift is held on
// a plain wheel that the browser didn't already convert to deltaX.
function horizontalDelta({ deltaX = 0, deltaY = 0, shiftKey = false }) {
  if (Math.abs(deltaX) > Math.abs(deltaY)) return deltaX
  if (shiftKey && deltaY !== 0) return deltaY
  return 0
}

// Decide what a wheel event does. `prev` is the gesture state returned for the
// previous event ({ axis, t }) or null. Returns { axis, t } where axis is
// 'pan', 'zoom' or null (nothing to do); pass it back in as `prev` next time.
export function pickWheelAxis(e, prev, now, gapMs = WHEEL_GESTURE_GAP_MS) {
  const { deltaX = 0, deltaY = 0, ctrlKey = false } = e
  if (ctrlKey) return { axis: deltaY !== 0 ? 'zoom' : null, t: now }  // pinch
  if (deltaX === 0 && deltaY === 0) return { axis: prev?.axis ?? null, t: prev?.t ?? now }
  if (prev?.axis && now - prev.t < gapMs) return { axis: prev.axis, t: now }
  return { axis: horizontalDelta(e) !== 0 ? 'pan' : 'zoom', t: now }
}

// Pixels to pan for a wheel event already classified as 'pan'. Positive = view
// moves later in time (content slides left), matching scrollLeft += deltaX. In
// a pan-locked gesture only the horizontal delta counts, so stray vertical
// deltas don't jump the view.
export function wheelPanPx(e, pagePx) {
  const { deltaX = 0, deltaY = 0, shiftKey = false, deltaMode = 0 } = e
  const d = deltaX !== 0 ? deltaX : (shiftKey ? deltaY : 0)
  return wheelDeltaPx(d, deltaMode, pagePx)
}

// The same pan as a pan-offset change in ms, using the drag-pan conversion.
export function wheelPanMs(e, msPerPx, pagePx) {
  return wheelPanPx(e, pagePx) * msPerPx
}

// Pick the best tick-mark visual style for a given span
function autoStyle(startMs, endMs) {
  const spanYears = (endMs - startMs) / (365.25 * 24 * 3600 * 1000)
  if (spanYears > 15)  return 'decades'
  if (spanYears > 2)   return 'years'
  if (spanYears > 0.4) return 'months'
  return 'weeks'
}

// How many labelled ticks to step over, by the calendar unit `ord` counts: the
// steps divide the next unit up, so the years and the Januaries stay labelled.
const LABEL_STEPS = {
  decades: [1, 2, 4],            // half decades
  years:   [1, 2, 5, 10],
  months:  [1, 2, 3, 6, 12],
  weeks:   [1, 2, 3, 6, 12],     // months
}

// Blank the labels that would run into each other on a narrow timeline. What
// is kept is decided by the calendar (even years, every third month), not by
// the position on screen, so labels do not come and go while panning.
function thinTickLabels(ticks, style, remPx) {
  const labelled = ticks.filter(t => t.label)
  if (labelled.length < 2) return ticks
  // Courier Prime is monospace, 0.6em a character; a CJK one is a full em.
  const widthOf = t => [...t.label].reduce((n, c) => n + (c > '\u2e80' ? 1 : 0.6), 0)
    * remPx * (t.major ? 0.69 : 0.56)
  const widest = list => Math.max(0, ...list.map(widthOf))
  const major = widest(labelled.filter(t => t.major))
  const minor = widest(labelled.filter(t => !t.major))
  const first = labelled[0], last = labelled[labelled.length - 1]
  // 0.92: the shortest month against the average one.
  const pxPerOrd = 0.92 * (last.x - first.x) / (last.ord - first.ord)
  const steps = LABEL_STEPS[style]
  const step = steps.find(s => pxPerOrd * s >= Math.max(minor, (major + minor) / 2, minor ? 0 : major) + 3)
    ?? steps[steps.length - 1]
  if (step === 1) return ticks
  return ticks.map(t => (t.label && t.ord % step !== 0 ? { ...t, label: '' } : t))
}

// Generate tick marks for the current view. `locale` (BCP-47) localizes the
// short month labels; callers pass the app's selected language. With `remPx`
// (the root font size) labels that would touch are left out.
export function getTickMarks(zoom, startMs, endMs, width, locale, remPx) {
  // Guard against a malformed tag reaching toLocaleString below (would throw).
  const loc = safeLocale(locale)
  // 'custom' auto-selects its visual style; '30yr' uses the same style as 'decades'
  const style = zoom === 'custom' ? autoStyle(startMs, endMs)
              : zoom === '30yr'   ? 'decades'
              : zoom

  const ticks     = []
  const startDate = new Date(startMs)
  const endDate   = new Date(endMs)

  if (style === 'decades') {
    const startYear = Math.floor(startDate.getFullYear() / 10) * 10
    for (let y = startYear; y <= endDate.getFullYear(); y++) {
      const x = dateToX(new Date(y, 0, 1).getTime(), startMs, endMs, width)
      if (x < -2 || x > width + 2) continue
      const major = y % 10 === 0
      ticks.push({ x, label: major ? String(y) : (y % 5 === 0 ? String(y) : ''), major, ord: y / 5 })
    }
  } else if (style === 'years') {
    for (let y = startDate.getFullYear(); y <= endDate.getFullYear(); y++) {
      const x = dateToX(new Date(y, 0, 1).getTime(), startMs, endMs, width)
      if (x < -2 || x > width + 2) continue
      ticks.push({ x, label: String(y), major: true, ord: y })
    }
  } else if (style === 'months') {
    let d = new Date(startDate.getFullYear(), startDate.getMonth(), 1)
    while (d <= endDate) {
      const x = dateToX(d.getTime(), startMs, endMs, width)
      if (x >= -2 && x <= width + 2) {
        const major = d.getMonth() === 0
        const label = major
          ? String(d.getFullYear())
          : d.toLocaleString(loc, { month: 'short' })
        ticks.push({ x, label, major, ord: d.getFullYear() * 12 + d.getMonth() })
      }
      d = new Date(d.getFullYear(), d.getMonth() + 1, 1)
    }
  } else if (style === 'weeks') {
    let d = new Date(startDate)
    d.setDate(d.getDate() - d.getDay()) // align to Sunday
    while (d <= endDate) {
      const x = dateToX(d.getTime(), startMs, endMs, width)
      if (x >= -2 && x <= width + 2) {
        const isFirst = d.getDate() <= 7
        const label = isFirst
          ? d.toLocaleString(loc, { month: 'short', year: 'numeric' })
          : ''
        ticks.push({ x, label, major: isFirst, ord: d.getFullYear() * 12 + d.getMonth() })
      }
      d = new Date(d.getTime() + 7 * 24 * 3600 * 1000)
    }
  }

  return remPx ? thinTickLabels(ticks, style, remPx) : ticks
}

// Deterministic hash of an arbitrary string → 0..1 float
function seededHash(str) {
  let h = 0
  for (const c of str) h = Math.imul(31, h) + c.charCodeAt(0) | 0
  return (h >>> 0) / 4294967295
}

// Filter recurring milestones according to the selected recurrence display mode.
//   all    — show everything
//   past   — non-recurring + recurring instances that are in the past
//   future — non-recurring + recurring instances that are in the future
//   next   — non-recurring + one instance per series (nearest upcoming, or most recent past)
// `now` defaults to the real clock; pass one when the caller already has its
// own reference time (buildWidgetSnapshot), so past and upcoming agree with it.
export function applyRecurFilter(ms, mode, now = new Date()) {
  if (mode === 'all') return ms
  const nonRec = ms.filter(m => !m.recurrence_id)
  const rec    = ms.filter(m =>  m.recurrence_id)
  if (mode === 'past')   return [...nonRec, ...rec.filter(m => new Date(m.date) <  now)]
  if (mode === 'future') return [...nonRec, ...rec.filter(m => new Date(m.date) >= now)]
  // 'next': one instance per series
  const byId = {}
  for (const m of rec) { (byId[m.recurrence_id] ??= []).push(m) }
  const picked = Object.values(byId).map(arr => {
    const up = arr.filter(m => new Date(m.date) >= now).sort((a, b) => new Date(a.date) - new Date(b.date))
    return up.length ? up[0] : arr.sort((a, b) => new Date(b.date) - new Date(a.date))[0]
  })
  return [...nonRec, ...picked]
}

// Assign above/below lanes to sorted milestones.
//   maxLane      – max lane index that fits in the container (caller computes)
//   cardTimeSpan – ms equivalent of one card width at current zoom (for overlap detection)
//
// Uses force-directed simulation when cards are sparse enough for it to converge
// cleanly (avg neighbours < DENSITY_THRESHOLD). Falls back to greedy interval
// packing when nearly every card overlaps every other (e.g. 30yr zoom), where
// force-directed produces worse results than a simple sequential scan.
//
// connRand (independent seeded hash) drives connector-length jitter in the renderer.
//
// Returns true when two cards on the same side share a lane while sitting
// closer together than one card width — i.e. they will be drawn overlapping.
function hasLaneConflict(cards, cardTimeSpan) {
  if (!(cardTimeSpan > 0)) return false
  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      const a = cards[i], b = cards[j]
      if (a.above !== b.above || a.lane !== b.lane) continue
      if (Math.abs(new Date(a.date) - new Date(b.date)) < cardTimeSpan) return true
    }
  }
  return false
}

export function assignLanes(milestones, maxLane = 0, cardTimeSpan = 0, forceAbove = false) {
  const sorted = [...milestones].sort(
    (a, b) => new Date(a.date) - new Date(b.date)
  )

  // Build per-card metadata shared by both algorithms
  const cards = sorted.map((m, i) => ({
    m,
    above: forceAbove || i % 2 === 0,
    connRand: seededHash(String(m.id) + '~conn'),
    ms: new Date(m.date).getTime(),
  }))

  // Measure average temporal-neighbour count to choose algorithm
  const DENSITY_THRESHOLD = 3  // avg neighbours per card before switching to greedy
  let totalNeighbours = 0
  if (cardTimeSpan > 0 && cards.length > 1) {
    for (let i = 0; i < cards.length; i++)
      for (let j = 0; j < cards.length; j++)
        if (i !== j && Math.abs(cards[i].ms - cards[j].ms) < cardTimeSpan)
          totalNeighbours++
  }
  const avgNeighbours = cards.length > 0 ? totalNeighbours / cards.length : 0
  const useForceSim   = avgNeighbours < DENSITY_THRESHOLD

  // ── Force-directed simulation (sparse views) ──────────────────────────────
  if (useForceSim) {
    const groups = { above: [], below: [] }
    cards.forEach((c, i) => {
      groups[c.above ? 'above' : 'below'].push({ ...c, idx: i, pos: 0, vel: 0 })
    })

    const K_CENTER  = 0.2
    const K_REPEL   = 1.2
    const DAMPING   = 0.75
    const ITERATIONS = 60

    for (const group of Object.values(groups)) {
      if (group.length === 0) continue
      for (let iter = 0; iter < ITERATIONS; iter++) {
        for (let i = 0; i < group.length; i++) {
          const ci = group[i]
          let force = -K_CENTER * ci.pos
          if (cardTimeSpan > 0) {
            for (let j = 0; j < group.length; j++) {
              if (i === j) continue
              const cj = group[j]
              if (Math.abs(ci.ms - cj.ms) >= cardTimeSpan) continue
              const delta = ci.pos - cj.pos
              const dist  = Math.abs(delta)
              if (dist < 1.5) {
                const sign = dist > 0.001 ? (delta > 0 ? 1 : -1) : (i > j ? 1 : -1)
                force += sign * K_REPEL * (1.5 - dist) / 1.5
              }
            }
          }
          ci.vel = (ci.vel + force) * DAMPING
        }
        for (const c of group) c.pos = Math.max(0, Math.min(maxLane, c.pos + c.vel))
      }
    }

    const result = []
    for (const group of Object.values(groups))
      for (const c of group)
        result.push({ ...c.m, above: c.above, lane: Math.round(Math.max(0, Math.min(maxLane, c.pos))), connRand: c.connRand })
    result.sort((a, b) => new Date(a.date) - new Date(b.date))
    // The relaxation minimises crowding but guarantees nothing: rounding each
    // card's continuous position to a lane can land two neighbours in the same
    // one, and it does so while leaving a lane unused — a dozen milestones over
    // ~15 years on a tablet reliably draws cards on top of each other. Greedy
    // packing below is exact for that, so verify and fall through rather than
    // return a layout that is known to overlap. When the relaxation succeeds
    // its tighter, centre-weighted result is kept, so this only ever trades a
    // broken layout for a correct one.
    if (!hasLaneConflict(result, cardTimeSpan)) return result
  }

  // ── Greedy interval packing (dense views) ─────────────────────────────────
  const placed = { above: [], below: [] }
  return cards.map(({ m, above, connRand, ms }) => {
    const side = above ? 'above' : 'below'
    const hasConflict = (l) =>
      cardTimeSpan > 0 &&
      placed[side].some(p => p.lane === l && Math.abs(p.ms - ms) < cardTimeSpan)
    let lane = 0
    while (lane < maxLane && hasConflict(lane)) lane++
    placed[side].push({ ms, lane })
    return { ...m, above, lane, connRand }
  })
}


