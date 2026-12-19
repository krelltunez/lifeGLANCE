import { getMilestoneVisibility, precomputeEndpoints } from './visibility'

// The snapshot GLANCElauncher reads (docs/launcher-integration.md): the facts of
// the user's own life, for the launcher's lifeGLANCE page. The native
// LauncherProvider serves it; the launcher process cannot reach IndexedDB.
//
// Design notes:
//   - Days are sent as plain YYYY-MM-DD, read from the UTC midnight the app
//     stores. Nothing relative is sent ("in 12 days", an age, "on this day"):
//     the launcher works those out, so they stay right until the next push.
//   - Only milestones the main timeline shows are sent, as for the widgets: a
//     launcher never surfaces something the user has hidden. A later "show on
//     launcher" choice belongs in the same filter.
//   - Colours are resolved to hex. The palette's are CSS variables, which mean
//     nothing outside the page; the launcher is always dark, so they resolve to
//     the dark theme's values whichever theme the app is in.

export const LAUNCHER_SNAPSHOT_VERSION = 1

// A yearly series is stored as one milestone a year, up to 99 years ahead. Past
// this many years from now its instances are left out: nothing draws them.
export const SERIES_YEARS_AHEAD = 5

const FALLBACK_COLOR = '#C8A96E'

// The dark theme's value for each palette variable (src/index.css `:root`;
// launcherSnapshot.test.js holds the two together).
export const PALETTE_HEX = {
  '--purple':        '#9370DB',
  '--cat-violet':    '#A78BFA',
  '--cat-indigo':    '#6366F1',
  '--indigo':        '#3D3580',
  '--accent-blue':   '#4A90D9',
  '--cat-blue':      '#60A5FA',
  '--teal':          '#38B2AC',
  '--success':       '#34D399',
  '--success-muted': '#5CAD6E',
  '--amber':         '#C8A96E',
  '--cat-orange':    '#FB923C',
  '--amber-bright':  '#D4A800',
  '--rose':          '#E85D75',
  '--cat-pink':      '#F472B6',
  '--cat-magenta':   '#E879F9',
  '--cat-red':       '#F87171',
}

/** A stored colour as #RRGGBB, or null when it is neither a hex nor a palette variable. */
export function resolveColor(color) {
  if (typeof color !== 'string') return null
  const c = color.trim()
  const name = /^var\((--[\w-]+)\)$/.exec(c)?.[1]
  if (name) return PALETTE_HEX[name] ?? null
  if (/^#[0-9a-f]{6}$/i.test(c)) return c.toUpperCase()
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c)
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase() : null
}

// The calendar day a stored date stands for. Dates are UTC midnight, so it is
// the ISO string's own first ten characters in every time zone.
function day(iso) {
  const d = typeof iso === 'string' ? iso.slice(0, 10) : ''
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null
}

const pad = (n) => String(n).padStart(2, '0')
const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/**
 * @param {object} input
 * @param {Array}  input.milestones  the Me Life's milestones
 * @param {Array}  input.chapters    the Me Life's chapters
 * @param {Array}  input.categories  [{ id, label, color }]
 * @param {string|null} input.birthday  YYYY-MM-DD, or empty when not entered
 * @param {Array}  input.handledWrites  the launcher's writes that landed (launcherWrites.js)
 */
export function buildLauncherSnapshot({
  milestones = [], chapters = [], categories = [], birthday = null, handledWrites = [],
  now = new Date(), timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
} = {}) {
  const categoryHex = new Map(categories.map(c => [c.id, resolveColor(c.color)]))
  const precomputed = precomputeEndpoints(chapters)
  const lastSeriesDay = `${now.getFullYear() + SERIES_YEARS_AHEAD}-12-31`

  const outMilestones = []
  for (const m of milestones) {
    const date = day(m.date)
    if (!m.id || !date) continue
    if (!getMilestoneVisibility(m, chapters, precomputed, 'main').visible) continue
    const annual = m.recurrence === 'annual'
    if (annual && date > lastSeriesDay) continue
    outMilestones.push({
      id:        m.id,
      title:     m.title ?? '',
      date,
      precision: m.date_precision ?? 'day',
      category:  m.category ?? null,
      // The category's colour now, which a recoloured category gives its milestones.
      color:     categoryHex.get(m.category) ?? resolveColor(m.color) ?? FALLBACK_COLOR,
      annual,
      seriesId:  annual ? (m.recurrence_id ?? null) : null,
      updatedAt: m.updated_at ?? null,
    })
  }
  outMilestones.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1))

  const outChapters = []
  for (const c of chapters) {
    const start = day(c.start)
    if (!c.id || !start) continue
    outChapters.push({
      id:        c.id,
      title:     c.title ?? '',
      start,
      end:       day(c.end),          // null while it is ongoing
      color:     resolveColor(c.color) ?? categoryHex.get(c.category) ?? FALLBACK_COLOR,
      category:  c.category ?? null,
      updatedAt: c.updated_at ?? null,
    })
  }
  outChapters.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.id < b.id ? -1 : 1))

  return {
    version:    LAUNCHER_SNAPSHOT_VERSION,
    updatedAt:  now.toISOString(),
    timezone,
    today:      localDay(now),
    birthDate:  day(birthday),
    categories: categories.map(c => ({ id: c.id, label: c.label ?? c.id, color: resolveColor(c.color) ?? FALLBACK_COLOR })),
    milestones: outMilestones,
    chapters:   outChapters,
    handledWrites,
  }
}

/** What a push is skipped on: the snapshot without its stamps. */
export function snapshotContent(snapshot) {
  const { updatedAt: _u, today: _t, ...content } = snapshot
  return JSON.stringify(content)
}
