import { describe, expect, it, vi } from 'vitest'
import {
  desktopUpdaterPossible, isSnapshot, releaseNoticeActive, updateCard, updateInfoFromSnapshot, watchUpdater,
} from './useAppUpdates.js'

// The page side of the in-app updater (docs/desktop-auto-update.md). The repo
// has no DOM renderer, so the hook's rules are held through the pure pieces it
// is built from: which build has an updater, what the corner card shows, when
// the release notice runs, and how the main process's snapshot is followed.

const snapshot = (over = {}) => ({
  supported: true, phase: 'idle', version: null, percent: null, error: null, checkedAt: null,
  checkFailed: false, autoDownload: true, releaseUrl: 'https://example.test/r', ...over,
})

function fakeUpdaterApi(initial) {
  const listeners = new Set()
  const api = {
    get: vi.fn(async () => initial),
    onState: vi.fn((listener) => { listeners.add(listener); return () => listeners.delete(listener) }),
  }
  return { api, listeners, push: (value) => listeners.forEach((l) => l(value)) }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('desktopUpdaterPossible', () => {
  it('a direct-download desktop window with the updater group', () => {
    expect(desktopUpdaterPossible({ info: { isMAS: false }, updater: { get: () => {} } })).toBe(true)
  })
  it('never the Mac App Store build', () => {
    expect(desktopUpdaterPossible({ info: { isMAS: true }, updater: { get: () => {} } })).toBe(false)
  })
  it('not off the desktop, nor with an older preload that has no updater group', () => {
    expect(desktopUpdaterPossible(null)).toBe(false)
    expect(desktopUpdaterPossible({ info: { isMAS: false } })).toBe(false)
  })
})

describe('updateInfoFromSnapshot: what the corner card shows', () => {
  it('a version waiting on the user: on offer, ready, or installing', () => {
    for (const phase of ['available', 'ready', 'installing']) {
      expect(updateInfoFromSnapshot(snapshot({ phase, version: '5.4.0' }), null))
        .toEqual({ version: '5.4.0', url: 'https://example.test/r', source: 'updater', phase })
    }
  })
  it('nothing while it checks, downloads, fails or is current', () => {
    for (const phase of ['idle', 'checking', 'current', 'downloading', 'error']) {
      expect(updateInfoFromSnapshot(snapshot({ phase, version: '5.4.0' }), null)).toBeNull()
    }
  })
  it('nothing for a dismissed version, and a newer one shows again', () => {
    expect(updateInfoFromSnapshot(snapshot({ phase: 'ready', version: '5.4.0' }), '5.4.0')).toBeNull()
    expect(updateInfoFromSnapshot(snapshot({ phase: 'ready', version: '5.5.0' }), '5.4.0')).toMatchObject({ version: '5.5.0' })
  })
  it('nothing from a build that does not update itself', () => {
    expect(updateInfoFromSnapshot(snapshot({ supported: false, phase: 'ready', version: '5.4.0' }), null)).toBeNull()
    expect(updateInfoFromSnapshot(null, null)).toBeNull()
  })
})

describe('releaseNoticeActive', () => {
  it('runs where there is no updater', () => {
    expect(releaseNoticeActive(false, null)).toBe(true)
  })
  it('stays quiet until the main process has said which build this is', () => {
    expect(releaseNoticeActive(null, null)).toBe(false)
  })
  it('beside the updater only while its feed is not answering', () => {
    expect(releaseNoticeActive(true, snapshot())).toBe(false)
    expect(releaseNoticeActive(true, snapshot({ checkFailed: true }))).toBe(true)
  })
})

describe('updateCard', () => {
  const release = { version: '5.4.0', url: 'https://example.test/notice' }
  it('nothing before the main process answers', () => {
    expect(updateCard({ supported: null, snapshot: null, release, dismissedVersion: null })).toBeNull()
  })
  it('a build without the updater shows the release notice', () => {
    expect(updateCard({ supported: false, snapshot: null, release, dismissedVersion: null }))
      .toEqual({ ...release, source: 'release' })
  })
  it('what the updater has waiting outranks the notice', () => {
    const card = updateCard({ supported: true, snapshot: snapshot({ phase: 'ready', version: '5.3.1', checkFailed: true }), release, dismissedVersion: null })
    expect(card).toMatchObject({ version: '5.3.1', source: 'updater', phase: 'ready' })
  })
  it('the notice fills in while the feed is not answering', () => {
    const card = updateCard({ supported: true, snapshot: snapshot({ checkFailed: true }), release, dismissedVersion: null })
    expect(card).toMatchObject({ version: '5.4.0', source: 'release' })
  })
  it('a dismissed version stays dismissed on both paths', () => {
    expect(updateCard({ supported: false, snapshot: null, release, dismissedVersion: '5.4.0' })).toBeNull()
    expect(updateCard({ supported: true, snapshot: snapshot({ phase: 'available', version: '5.4.0' }), release: null, dismissedVersion: '5.4.0' })).toBeNull()
  })
})

describe('watchUpdater', () => {
  it('subscribes before it asks, so a change between the two is not lost', async () => {
    const fake = fakeUpdaterApi(snapshot())
    const order = []
    fake.api.onState.mockImplementation((l) => { order.push('onState'); fake.listeners.add(l); return () => fake.listeners.delete(l) })
    fake.api.get.mockImplementation(async () => { order.push('get'); return snapshot() })
    const onSnapshot = vi.fn()
    watchUpdater(fake.api, { onSnapshot, onUnsupported: vi.fn() })
    await flush()
    expect(order).toEqual(['onState', 'get'])
    expect(onSnapshot).toHaveBeenCalledWith(expect.objectContaining({ phase: 'idle' }))
  })

  it('follows the main process’s pushes, and ignores what is not a snapshot', async () => {
    const fake = fakeUpdaterApi(snapshot())
    const onSnapshot = vi.fn()
    watchUpdater(fake.api, { onSnapshot, onUnsupported: vi.fn() })
    await flush()
    fake.push(snapshot({ phase: 'downloading', version: '5.4.0', percent: 40 }))
    fake.push({ phase: 'ready' })
    expect(onSnapshot).toHaveBeenCalledTimes(2)
    expect(onSnapshot).toHaveBeenLastCalledWith(expect.objectContaining({ percent: 40 }))
  })

  it('nothing behind the channel is a build without the updater', async () => {
    const fake = fakeUpdaterApi(snapshot())
    fake.api.get.mockRejectedValue(new Error("No handler registered for 'updater:get'"))
    const onUnsupported = vi.fn()
    watchUpdater(fake.api, { onSnapshot: vi.fn(), onUnsupported })
    await flush()
    expect(onUnsupported).toHaveBeenCalledTimes(1)
  })

  it('an answer that is not a snapshot, or a get that throws at once, is the same', async () => {
    const odd = fakeUpdaterApi(undefined)
    const onUnsupported = vi.fn()
    watchUpdater(odd.api, { onSnapshot: vi.fn(), onUnsupported })
    const throwing = fakeUpdaterApi(snapshot())
    throwing.api.get = vi.fn(() => { throw new Error('boom') })
    watchUpdater(throwing.api, { onSnapshot: vi.fn(), onUnsupported })
    await flush()
    expect(onUnsupported).toHaveBeenCalledTimes(2)
  })

  it('a build that reports supported: false passes it on as a snapshot', async () => {
    const fake = fakeUpdaterApi(snapshot({ supported: false }))
    const onSnapshot = vi.fn()
    watchUpdater(fake.api, { onSnapshot, onUnsupported: vi.fn() })
    await flush()
    expect(onSnapshot).toHaveBeenCalledWith(expect.objectContaining({ supported: false }))
  })

  it('stopping unsubscribes, and a late answer is dropped', async () => {
    const fake = fakeUpdaterApi(snapshot())
    const onSnapshot = vi.fn()
    const stop = watchUpdater(fake.api, { onSnapshot, onUnsupported: vi.fn() })
    expect(fake.listeners.size).toBe(1)
    stop()
    expect(fake.listeners.size).toBe(0)
    await flush()
    expect(onSnapshot).not.toHaveBeenCalled()
  })
})

describe('isSnapshot', () => {
  it('a snapshot says whether the build is supported', () => {
    expect(isSnapshot(snapshot())).toBe(true)
    expect(isSnapshot({ phase: 'idle' })).toBe(false)
    expect(isSnapshot(null)).toBe(false)
  })
})
