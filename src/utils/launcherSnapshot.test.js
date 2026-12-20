import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { COLOR_PALETTE } from './colors'
import { PALETTE_HEX, SERIES_YEARS_AHEAD, buildLauncherSnapshot, resolveColor, snapshotContent } from './launcherSnapshot'

const NOW = new Date(2026, 11, 18, 9, 0)

const ms = (over = {}) => ({
  id: 'm', title: 'A day', date: '2020-06-01T00:00:00.000Z', date_precision: 'day', category: 'home',
  color: '#9370DB', mainTimelineVisibility: 'inherit', recurrence: null, recurrence_id: null, ...over,
})
const ch = (over = {}) => ({
  id: 'c', title: 'Chicago', start: '2018-01-01T00:00:00.000Z', end: null, color: 'var(--teal)',
  category: null, milestoneIds: [], defaultMemberVisibility: 'shown', ...over,
})
const build = (over = {}) => buildLauncherSnapshot({
  categories: [{ id: 'home', label: 'home', color: 'var(--teal)' }], now: NOW, timezone: 'America/Chicago', ...over,
})

describe('buildLauncherSnapshot', () => {
  it('sends days as stored, whatever the time zone, with their precision', () => {
    const snap = build({
      milestones: [ms(), ms({ id: 'y', date: '1999-01-01T00:00:00.000Z', date_precision: 'year' })],
      chapters: [ch({ end: '2022-12-31T00:00:00.000Z' })],
      birthday: '1974-04-11',
    })
    expect(snap.milestones.map(m => [m.id, m.date, m.precision])).toEqual([['y', '1999-01-01', 'year'], ['m', '2020-06-01', 'day']])
    expect(snap.chapters[0]).toMatchObject({ start: '2018-01-01', end: '2022-12-31' })
    expect(snap.birthDate).toBe('1974-04-11')
    expect(snap.today).toBe('2026-12-18')
  })

  it('leaves the birth date and an ongoing end null', () => {
    const snap = build({ chapters: [ch()], birthday: '' })
    expect(snap.birthDate).toBeNull()
    expect(snap.chapters[0].end).toBeNull()
  })

  it('guard - a milestone hidden from the timeline is never sent', () => {
    const snap = build({
      milestones: [ms(), ms({ id: 'hidden', mainTimelineVisibility: 'hidden' }), ms({ id: 'cascade' })],
      chapters: [ch({ milestoneIds: ['cascade'], defaultMemberVisibility: 'hidden' })],
    })
    expect(snap.milestones.map(m => m.id)).toEqual(['m'])
  })

  it('guard - sends no notes, links or media', () => {
    const snap = build({ milestones: [ms({ note: 'private', url: 'https://example.com', has_photo: true })], chapters: [ch({ description: 'private' })] })
    expect(JSON.stringify(snap)).not.toMatch(/private|example\.com|photo/)
  })

  it('colours a milestone by its category, then its own colour, and a chapter by its own', () => {
    const snap = build({
      milestones: [ms(), ms({ id: 'n', category: 'gone' }), ms({ id: 'o', category: 'gone', color: 'oklch(1 0 0)' })],
      chapters: [ch({ color: '#4a90d9', category: 'home' })],
    })
    expect(Object.fromEntries(snap.milestones.map(m => [m.id, m.color]))).toEqual({ m: '#38B2AC', n: '#9370DB', o: '#C8A96E' })
    expect(snap.chapters[0].color).toBe('#4A90D9')
  })

  it('marks a yearly series and leaves out the instances nothing draws', () => {
    const series = Array.from({ length: 60 }, (_, i) =>
      ms({ id: `s${i}`, date: `${2000 + i}-05-04T00:00:00.000Z`, recurrence: 'annual', recurrence_id: 'r1' }))
    const snap = build({ milestones: series })
    expect(snap.milestones.at(-1).date).toBe(`${2026 + SERIES_YEARS_AHEAD}-05-04`)
    expect(snap.milestones.every(m => m.annual && m.seriesId === 'r1')).toBe(true)
  })

  it('skips records without a usable date', () => {
    const snap = build({ milestones: [ms({ date: null })], chapters: [ch({ start: '' })].slice(1) })
    expect(snap.milestones).toEqual([])
  })
})

describe('snapshotContent', () => {
  it('ignores the stamps and sees a change', () => {
    const a = build({ milestones: [ms()] })
    const later = build({ milestones: [ms()], now: new Date(2026, 11, 18, 9, 5) })
    expect(snapshotContent(later)).toBe(snapshotContent(a))
    expect(snapshotContent(build({ milestones: [ms({ title: 'Other' })] }))).not.toBe(snapshotContent(a))
  })
})

describe('palette', () => {
  it('matches the dark theme in index.css, for every swatch offered', () => {
    const root = readFileSync(join(__dirname, '../index.css'), 'utf8').split('\n[data-theme="light"] {')[0]
    for (const swatch of COLOR_PALETTE) {
      const name = /--[\w-]+/.exec(swatch)[0]
      const css = new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})`).exec(root)?.[1]
      expect(PALETTE_HEX[name], name).toBe(css?.toUpperCase())
      expect(resolveColor(swatch)).toMatch(/^#[0-9A-F]{6}$/)
    }
  })

  it('reads hex in either length and nothing else', () => {
    expect(resolveColor('#abc')).toBe('#AABBCC')
    expect(resolveColor('var(--nope)')).toBeNull()
    expect(resolveColor('red')).toBeNull()
    expect(resolveColor(null)).toBeNull()
  })
})
