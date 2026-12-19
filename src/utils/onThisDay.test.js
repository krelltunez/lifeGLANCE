import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { onThisDayMilestones, yearsAgo } from './onThisDay'
import { buildDateFromParts } from './dates'

const ms = (id, precision, year, month = '', day = '') => ({
  id,
  date: buildDateFromParts(month, year, precision, day).toISOString(),
  date_precision: precision,
})
const ids = (list, now) => onThisDayMilestones(list, now).map(m => m.id)

// Milestone dates are stored as midnight UTC, so a reading that depends on the
// device's timezone is a day off on one side of UTC. Every case runs on both.
describe.each(['America/Denver', 'UTC', 'Pacific/Auckland'])('in %s', zone => {
  const original = process.env.TZ
  beforeEach(() => { process.env.TZ = zone })
  afterEach(() => {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  })

  it('runs in the timezone it names', () => {
    expect(new Date(2020, 5, 15).getTimezoneOffset()).toBe({ 'America/Denver': 360, UTC: 0, 'Pacific/Auckland': -720 }[zone])
  })

  it.each([[0, 5], [12, 0], [23, 55]])('lists the calendar day it is, at %i:%i', (h, min) => {
    const list = [
      ms('day before', 'day', '2020', '6', '14'),
      ms('the day',    'day', '2020', '6', '15'),
      ms('day after',  'day', '2020', '6', '16'),
    ]
    expect(ids(list, new Date(2026, 5, 15, h, min))).toEqual(['the day'])
  })

  it('finds a first of the month on the first, not the day before', () => {
    const list = [ms('new year', 'day', '2020', '1', '1')]
    expect(ids(list, new Date(2026, 0, 1, 12))).toEqual(['new year'])
    expect(ids(list, new Date(2025, 11, 31, 12))).toEqual([])
  })

  it('keeps a month-precision milestone all month, and only that month', () => {
    const list = [ms('june', 'month', '2020', '6')]
    expect(ids(list, new Date(2026, 5, 1, 0, 5))).toEqual(['june'])
    expect(ids(list, new Date(2026, 5, 30, 23, 55))).toEqual(['june'])
    expect(ids(list, new Date(2026, 6, 1, 0, 5))).toEqual([])
  })

  it('leaves out year-precision and future milestones', () => {
    const list = [
      ms('year only', 'year', '2020'),
      ms('next year', 'day', '2027', '1', '1'),
    ]
    expect(ids(list, new Date(2026, 0, 1, 12))).toEqual([])
  })

  it("includes a milestone dated today, from the day's first minute", () => {
    const list = [ms('today', 'day', '2026', '6', '15')]
    expect(ids(list, new Date(2026, 5, 15, 0, 5))).toEqual(['today'])
  })

  it('lists the most recent year first', () => {
    const list = [ms('old', 'day', '2001', '6', '15'), ms('new', 'day', '2024', '6', '15')]
    expect(ids(list, new Date(2026, 5, 15, 12))).toEqual(['new', 'old'])
  })

  it('counts years from the stored year, January 1 included', () => {
    const newYear = ms('new year', 'day', '2020', '1', '1')
    expect(yearsAgo(newYear.date, new Date(2026, 0, 1, 12))).toBe(6)
  })
})
