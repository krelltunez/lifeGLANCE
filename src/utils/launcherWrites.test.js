import { describe, it, expect, beforeEach } from 'vitest'
import { LAUNCHER_CREATE, applyLauncherWrites, milestoneFromPayload, readLedger } from './launcherWrites'

let store
beforeEach(() => {
  const m = new Map()
  store = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }
})

const write = (clientId, payload = { title: 'Moved house', date: '2026-12-11' }) => ({ action: LAUNCHER_CREATE, payload, clientId })

describe('milestoneFromPayload', () => {
  it('stores a day at UTC midnight under the client id', () => {
    const m = milestoneFromPayload({ title: ' Moved house ', date: '2026-12-11', date_precision: 'day' }, 'w1')
    expect(m).toMatchObject({ id: 'w1', title: 'Moved house', date_precision: 'day' })
    expect(m.date.toISOString()).toBe('2026-12-11T00:00:00.000Z')
  })

  it('stores a month and a year the way the add sheet does', () => {
    expect(milestoneFromPayload({ title: 'T', date: '2019-07-01', date_precision: 'month' }, 'w').date.toISOString()).toBe('2019-07-15T00:00:00.000Z')
    expect(milestoneFromPayload({ title: 'T', date: '2019-07-01', date_precision: 'year' }, 'w').date.toISOString()).toBe('2019-01-01T00:00:00.000Z')
  })

  it('is null without a title or a date', () => {
    expect(milestoneFromPayload({ title: ' ', date: '2026-12-11' }, 'w')).toBeNull()
    expect(milestoneFromPayload({ title: 'T' }, 'w')).toBeNull()
    expect(milestoneFromPayload(undefined, 'w')).toBeNull()
  })
})

describe('applyLauncherWrites', () => {
  const run = async (writes, { here = [], fail = false } = {}) => {
    const made = []
    const done = await applyLauncherWrites(writes, {
      store,
      exists: id => here.includes(id),
      create: async d => { if (fail) throw new Error('disk'); made.push(d.id) },
    })
    return { made, done }
  }

  it('makes each milestone once, however often it is delivered', async () => {
    expect(await run([write('a'), write('b'), write('a')])).toEqual({ made: ['a', 'b'], done: ['a', 'b', 'a'] })
    expect(await run([write('a')])).toEqual({ made: [], done: ['a'] })
    expect(readLedger(store).map(e => [e.clientId, e.action, e.entityId])).toEqual([['a', 'create', 'a'], ['b', 'create', 'b']])
  })

  it('guard - does not bring back one that exists or was deleted, though the ledger was lost', async () => {
    expect(await run([write('a')], { here: ['a'] })).toEqual({ made: [], done: ['a'] })
  })

  it('keeps a write whose save failed for the next drain', async () => {
    expect(await run([write('a')], { fail: true })).toEqual({ made: [], done: [] })
    expect(readLedger(store)).toEqual([])
    expect((await run([write('a')])).made).toEqual(['a'])
  })

  it('finishes with a write that names nothing to make', async () => {
    expect(await run([write('a', {}), { action: 'other', payload: {}, clientId: 'b' }])).toEqual({ made: [], done: ['a', 'b'] })
    expect(readLedger(store).every(e => e.entityId === null)).toBe(true)
  })
})
