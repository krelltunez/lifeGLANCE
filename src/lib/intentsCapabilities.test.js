import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'web', isNativePlatform: () => false, isPluginAvailable: () => false },
  registerPlugin: () => ({}),
  CapacitorHttp: {},
}))

import {
  ACCEPTED_FEATURES, ACTIONS, INTENT_RETENTION_MS, SOURCE_APPS, buildEnvelope, deriveEnvelopeKey,
  deriveIntentsRootKey, openCapabilityRecord, parseEnvelope,
} from '@glance-apps/intents'
import { createVaultClient, getVaultStats, isVaultRateLimited, resetVaultDiagnostics } from '@glance-apps/sync'
import {
  announceICloud, announceVault, announceWebdav, capabilitiesFolder, icloudCapabilityStore,
  vaultCapabilityStore, webdavCapabilityStore,
} from './intentsCapabilities.js'
import { DEFAULT_TTL_MS } from './intentsVaultTransport.js'
import { DEFAULT_RETENTION_DAYS, DEFAULT_RETENTION_MS } from './intentsEventSet.js'

// ─────────────────────────────────────────────────────────────────────────────
// Protocol feature negotiation (glance-apps/glance-intents#24): each poll
// announces this device's accepted features on its transport before reading.
// ─────────────────────────────────────────────────────────────────────────────

const NOW = new Date('2026-12-07T12:00:00Z')
const CFG = {
  enabled: true, transport: 'webdav', webdavUrl: 'https://dav.example/files/u/', webdavUser: 'u', webdavPass: 'p',
  eventsPath: '/GLANCE/events/', encryptionEnabled: false,
}

function memStorage() {
  const m = new Map()
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }
}
let storage
beforeEach(() => {
  storage = memStorage()
  resetVaultDiagnostics()
})

/** A WebDAV server over a Map of path → body, with folders that must exist before a PUT. */
function fakeDav({ existingDirs = [] } = {}) {
  const files = new Map()
  const dirs = new Set(existingDirs)
  const calls = []
  const res = (status, body = '') => ({ status, ok: status >= 200 && status < 300, text: async () => body })
  const request = vi.fn(async (_cfg, path, method, _headers, body) => {
    calls.push({ method, path })
    if (method === 'MKCOL') { dirs.add(path); return res(201) }
    if (method === 'PUT') {
      if (!dirs.has(path.slice(0, path.lastIndexOf('/') + 1))) return res(409)
      files.set(path, body)
      return res(201)
    }
    if (method === 'PROPFIND') {
      if (!dirs.has(path)) return res(404)
      const hrefs = [...files.keys()].filter((k) => k.startsWith(path)).map((k) => `<d:response><d:href>/remote/${k}</d:href></d:response>`)
      return res(207, `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/remote/${path}</d:href></d:response>${hrefs.join('')}</d:multistatus>`)
    }
    if (method === 'GET') return files.has(path) ? res(200, files.get(path)) : res(404)
    return res(405)
  })
  return { files, dirs, calls, request }
}

describe('capabilitiesFolder', () => {
  it('sits beside the configured events folder', () => {
    expect(capabilitiesFolder('/GLANCE/events/', SOURCE_APPS.LIFEGLANCE)).toBe('GLANCE/capabilities/app.lifeglance/')
    expect(capabilitiesFolder('shared/GLANCE/events', SOURCE_APPS.DAYGLANCE)).toBe('shared/GLANCE/capabilities/app.dayglance/')
  })
})

describe('announceWebdav', () => {
  it('creates the folders on a first write, then writes this device\'s plain record, which reads back', async () => {
    const dav = fakeDav()
    const store = webdavCapabilityStore(CFG, { request: dav.request })
    const r = await announceWebdav(CFG, { store, storage, now: NOW })
    expect(r.announce).toEqual({ status: 'written' })
    expect(dav.calls.filter((c) => c.method === 'MKCOL').map((c) => c.path))
      .toEqual(['GLANCE/capabilities/', 'GLANCE/capabilities/app.lifeglance/'])
    const path = `GLANCE/capabilities/app.lifeglance/${r.deviceId}.json`
    expect(await openCapabilityRecord(dav.files.get(path))).toMatchObject({ readable: true, features: [...ACCEPTED_FEATURES] })
    expect(await store.readRecords(SOURCE_APPS.LIFEGLANCE)).toEqual([dav.files.get(path)])
  })

  it('rewrites at most daily', async () => {
    const dav = fakeDav()
    const store = webdavCapabilityStore(CFG, { request: dav.request })
    await announceWebdav(CFG, { store, storage, now: NOW })
    const again = await announceWebdav(CFG, { store, storage, now: new Date(NOW.getTime() + 60 * 60 * 1000) })
    expect(again.announce).toEqual({ status: 'fresh' })
  })

  it('seals with the intents key when encryption is on, and writes nothing without the key', async () => {
    const rootKey = await deriveIntentsRootKey('pass', new Uint8Array(16))
    const dav = fakeDav()
    const enc = { ...CFG, encryptionEnabled: true }
    const r = await announceWebdav(enc, { store: webdavCapabilityStore(enc, { request: dav.request }), storage, now: NOW, loadKey: async () => rootKey })
    expect(r.announce).toEqual({ status: 'written' })
    const [blob] = dav.files.values()
    expect(JSON.parse(blob)).toMatchObject({ encrypted: true })
    expect(await openCapabilityRecord(blob, (salt) => deriveEnvelopeKey(rootKey, salt))).toMatchObject({ readable: true })

    const keyless = fakeDav()
    const none = await announceWebdav(enc, { store: webdavCapabilityStore(enc, { request: keyless.request }), storage: memStorage(), loadKey: async () => null })
    expect(none.announce).toEqual({ status: 'no-store' })
    expect(keyless.calls).toEqual([])
  })

  it('a failed write never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const request = async () => ({ status: 507, ok: false, text: async () => '' })
    const r = await announceWebdav(CFG, { store: webdavCapabilityStore(CFG, { request }), storage, now: NOW })
    expect(r.announce.status).toBe('failed')
    warn.mockRestore()
  })

  it('does nothing while the integration is off', async () => {
    expect(await announceWebdav({ ...CFG, enabled: false }, { storage })).toBeNull()
  })
})

describe('announceICloud', () => {
  it('writes a plain record in dayGLANCE\'s container, making the folder first', async () => {
    const files = new Map()
    const dirs = new Set()
    const bridge = {
      write: vi.fn(async (path, text, { container } = {}) => {
        expect(container).toBe('dayglance')
        if (!dirs.has(path.slice(0, path.lastIndexOf('/') + 1))) return false
        files.set(path, text)
        return true
      }),
      makeDir: vi.fn(async (path) => { dirs.add(path); return true }),
      list: async (path) => [...files.keys()].filter((k) => k.startsWith(path)).map((k) => k.slice(path.length)),
      read: async (path) => (files.has(path) ? { kind: 'text', text: files.get(path) } : { kind: 'absent' }),
    }
    const r = await announceICloud({ bridge: () => bridge, storage, now: NOW })
    expect(r.announce).toEqual({ status: 'written' })
    expect(bridge.makeDir).toHaveBeenCalledWith('GLANCE/capabilities/app.lifeglance/', 'dayglance')
    expect(JSON.parse(files.get(`GLANCE/capabilities/app.lifeglance/${r.deviceId}.json`))).toMatchObject({ v: 1 })
    expect(await icloudCapabilityStore(bridge).readRecords(SOURCE_APPS.LIFEGLANCE)).toHaveLength(1)
  })

  it('does nothing off iOS', async () => {
    expect(await announceICloud({ bridge: () => null, storage })).toBeNull()
  })
})

describe('announceVault, through the vault client', () => {
  const CONN = { vaultUrl: 'https://vault.example/', vaultToken: 'tok', accountId: 'house 1' }

  function fakeVault({ status, body } = {}) {
    const records = new Map()
    const calls = []
    const respond = (code, json) => ({ ok: code >= 200 && code < 300, status: code, json: async () => json })
    const fetchImpl = vi.fn(async (url, init = {}) => {
      calls.push({ method: init.method ?? 'GET', url })
      if (status) return respond(status, body)
      if (init.method === 'PUT') {
        records.set(url, JSON.parse(init.body).record)
        return respond(200, { serverMtime: NOW.toISOString() })
      }
      return respond(200, { records: [...records.values()] })
    })
    return { client: createVaultClient({ vaultUrl: CONN.vaultUrl, vaultToken: CONN.vaultToken, fetchImpl }), records, calls }
  }

  it('writes a record sealed with the vault intents key', async () => {
    const rootKey = await deriveIntentsRootKey('vault pass', new Uint8Array(16))
    const vault = fakeVault()
    const r = await announceVault({ connection: CONN, client: vault.client, loadKey: async () => rootKey, storage, now: NOW })
    expect(r.announce).toEqual({ status: 'written' })
    expect(vault.calls[0]).toEqual({ method: 'PUT', url: `https://vault.example/capabilities/app.lifeglance/${r.deviceId}` })
    const [blob] = vault.records.values()
    expect(await openCapabilityRecord(blob, (salt) => deriveEnvelopeKey(rootKey, salt))).toMatchObject({ readable: true })
    expect(getVaultStats().requests.byMethod).toMatchObject({ capabilitiesPut: 1 })
  })

  it('writes nothing without the key or a connection', async () => {
    const vault = fakeVault()
    expect((await announceVault({ connection: CONN, client: vault.client, loadKey: async () => null, storage })).announce)
      .toEqual({ status: 'no-store' })
    expect(vault.calls).toEqual([])
    expect(await announceVault({ connection: null, storage })).toBeNull()
  })

  it('a limiter 429 arms the brake; the per-app device cap does not', async () => {
    const rootKey = await deriveIntentsRootKey('vault pass', new Uint8Array(16))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const cap = fakeVault({ status: 429, body: { error: 'quota exceeded', quota: 'capability-devices', limit: 64, used: 64, requested: 1 } })
    expect((await announceVault({ connection: CONN, client: cap.client, loadKey: async () => rootKey, storage })).announce.status).toBe('failed')
    expect(isVaultRateLimited()).toBe(false)
    const limited = fakeVault({ status: 429, body: { error: 'too many requests' } })
    expect((await announceVault({ connection: CONN, client: limited.client, loadKey: async () => rootKey, storage: memStorage() })).announce.status).toBe('failed')
    expect(isVaultRateLimited()).toBe(true)
    warn.mockRestore()
  })

  it('refuses a list response of any other shape', async () => {
    const client = { capabilitiesList: async () => ({ rows: [] }) }
    await expect(vaultCapabilityStore(client, 'house 1').readRecords(SOURCE_APPS.DAYGLANCE)).rejects.toThrow()
  })
})

describe('what this release accepts', () => {
  it('reads a lastGLANCE create carrying the negotiated fields instead of skipping it as malformed', () => {
    const envelope = buildEnvelope({
      action: ACTIONS.CREATE,
      emittedBy: SOURCE_APPS.LASTGLANCE,
      payload: {
        title: 'Mop', due: '2026-12-07', all_day: true, duration: 25,
        source_app: SOURCE_APPS.LASTGLANCE, source_entity_id: 'c1', source_entity_kind: 'chore',
      },
    })
    expect(() => parseEnvelope(JSON.parse(JSON.stringify(envelope)))).not.toThrow()
  })

  it('keeps every intent for the package\'s 30 days, on the vault and in the Direct Access set', () => {
    expect(INTENT_RETENTION_MS).toBe(30 * 24 * 60 * 60 * 1000)
    expect(DEFAULT_TTL_MS).toBe(INTENT_RETENTION_MS)
    expect(DEFAULT_RETENTION_MS).toBe(INTENT_RETENTION_MS)
    expect(DEFAULT_RETENTION_DAYS).toBe(30)
  })
})
