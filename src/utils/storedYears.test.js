import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { buildDateFromParts, calendarYear, chapterSpan } from './dates'
import { expandAnnualDates } from './recurrence'
import { buildWidgetSnapshot } from './widgetSnapshot'
import i18n from '../i18n'

const iso = (precision, year, month = '', day = '') =>
  buildDateFromParts(month, year, precision, day).toISOString()
const days = dates => dates.map(d => d.toISOString())

// Milestone and chapter dates are stored as midnight UTC, and a year-precision
// one as January 1. A year read in the device's own timezone is one short west
// of UTC, so every case runs on both sides of it.
describe.each(['America/Denver', 'UTC', 'Europe/London', 'Pacific/Auckland'])('in %s', zone => {
  const original = process.env.TZ
  beforeAll(() => i18n.changeLanguage('en'))
  beforeEach(() => { process.env.TZ = zone })
  afterEach(() => {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  })

  it('calendarYear reads the year the date was saved with', () => {
    expect(calendarYear(iso('year', '2020'))).toBe(2020)
    expect(calendarYear(iso('day', '2020', '1', '1'))).toBe(2020)
    expect(calendarYear(iso('day', '2020', '12', '31'))).toBe(2020)
  })

  it("the widget's this-year count takes in January 1 and leaves out the next one", () => {
    const m = (id, date) => ({ id, title: id, date, date_precision: 'year', color: '#fff' })
    const list = [m('a', iso('year', '2026')), m('b', iso('year', '2026')), m('next', iso('year', '2027'))]
    expect(buildWidgetSnapshot(list, [], null, new Date(2026, 5, 20, 12)).counts.thisYear).toBe(2)
  })

  it('chapterSpan counts whole months between the stored dates', () => {
    expect(chapterSpan(iso('month', '2020', '1'), iso('day', '2020', '6', '1'))).toBe('5 mo')
    expect(chapterSpan(iso('year', '2024'), null, new Date(2026, 5, 20, 12))).toBe('2 yrs, 5 mo')
  })

  it('expandAnnualDates stops at the end year for a January 1 series', () => {
    expect(days(expandAnnualDates(iso('day', '2024', '1', '1'), 2026))).toEqual([
      '2024-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z',
    ])
  })

  it('expandAnnualDates keeps the day when clocks change on another date each year', () => {
    for (const [month, day] of [['3', '10'], ['3', '30'], ['10', '28'], ['11', '4']]) {
      const base = iso('day', '2020', month, day)
      expect(days(expandAnnualDates(base, 2030))).toEqual(
        Array.from({ length: 11 }, (_, i) => base.replace('2020', String(2020 + i))),
      )
    }
  })
})
