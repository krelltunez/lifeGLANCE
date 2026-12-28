import { describe, it, expect } from 'vitest'
import { homeRangeError, homeRangeOf } from './homeRange'

const life = (homeRange) => ({ id: 'x', homeRange })

describe('homeRangeOf', () => {
  it('covers both dates whole, whatever today is', () => {
    const r = homeRangeOf(life({ on: true, start: '1991-01-01', end: '2071-12-31' }))
    expect(r.startMs).toBe(new Date(1991, 0, 1).getTime())
    expect(r.endMs).toBe(new Date(2072, 0, 1).getTime())
    expect(r.centerMs - r.halfMs).toBe(r.startMs)
    expect(r.centerMs + r.halfMs).toBe(r.endMs)
  })

  it('is null when there is none, it is off, or its dates cannot be used', () => {
    expect(homeRangeOf(undefined)).toBeNull()
    expect(homeRangeOf(life(null))).toBeNull()
    expect(homeRangeOf(life({ on: false, start: '1991-01-01', end: '2071-12-31' }))).toBeNull()
    expect(homeRangeOf(life({ on: true, start: '1991-01-01', end: '' }))).toBeNull()
    expect(homeRangeOf(life({ on: true, start: '2071-12-31', end: '1991-01-01' }))).toBeNull()
  })
})

describe('homeRangeError', () => {
  it('names what is wrong', () => {
    expect(homeRangeError('1991-01-01', '2071-12-31')).toBeNull()
    expect(homeRangeError('', '2071-12-31')).toBe('incomplete')
    expect(homeRangeError('1991-02-31', '2071-12-31')).toBe('incomplete')
    expect(homeRangeError('1991-01-01', '1991-01-01')).toBe('order')
    expect(homeRangeError('1700-01-01', '2071-12-31')).toBe('tooLong')
  })
})
