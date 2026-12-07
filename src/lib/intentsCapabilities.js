// Protocol feature negotiation (glance-apps/glance-intents#24): before each
// poll, this device announces which intent features its @glance-apps/intents
// accepts, so a sender (lastGLANCE today, dayGLANCE later for notifies) uses a
// new field only once every receiving device takes it.
//
//   • WebDAV: GLANCE/capabilities/app.lifeglance/<device id>.json, a sibling of
//     the configured events folder, sealed with the intents key when WebDAV
//     intents encryption is on. With encryption on and no key cached, nothing
//     is written: a record never goes out in plaintext in place of a sealed one.
//   • iCloud: the same path in dayGLANCE's container, where the iCloud events
//     folder is, plain, as the iCloud intents are.
//   • GLANCEvault: the server's capabilities endpoint, through the vault client
//     (its brake and meter), sealed with the vault intents key; nothing without it.
//   • Direct Access: no store (one file, no folder to list), so nothing.
//
// A failed write never stops the poll: it is retried on the next one, and
// until then senders only see fewer records, which keeps them conservative.
// lifeGLANCE sends no negotiated field itself, so this is the receiving half only.

import {
  beginReceive,
  capabilitiesDir,
  deriveEnvelopeKey,
  parseVaultCapabilityList,
  SOURCE_APPS,
} from '@glance-apps/intents'
import { createVaultClient } from '@glance-apps/sync'
import { icloudBridge as defaultICloudBridge } from '../native/icloud.js'
import { nativeVaultFetchImpl } from '../sync/nativeVaultFetch.js'
import { loadIntentsRootKey, loadVaultIntentsRootKey } from './intentsKeyStore.js'
import { webdavRequest } from './intentsTransport.js'
import { readVaultIntentsConnection } from './intentsVaultTransport.js'
import { ICLOUD_EVENTS_PATH } from './intentsICloudTransport.js'

export const SELF_APP = SOURCE_APPS.LIFEGLANCE

const keyFn = (rootKey) => (salt) => deriveEnvelopeKey(rootKey, salt)

/**
 * The folder holding `app`'s records, beside the configured events folder:
 * "/GLANCE/events/" gives "GLANCE/capabilities/<app>/", as in every other app.
 */
export function capabilitiesFolder(eventsPath, app) {
  const parent = (eventsPath ?? '').replace(/^\/+|\/+$/g, '').split('/').slice(0, -1).join('/')
  const own = capabilitiesDir(app).replace(/^GLANCE\//, '')
  return parent ? `${parent}/${own}` : own
}

// ── stores ───────────────────────────────────────────────────────────────────

const PROPFIND_BODY = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/></d:prop></d:propfind>'
const HREF_RE = /<[^>]*:href[^>]*>([^<]*)<\/[^>]*:href>/gi

/** A CapabilityStore over the WebDAV intents connection. `request` is webdavRequest (tests replace it). */
export function webdavCapabilityStore(cfg, { request = webdavRequest } = {}) {
  return {
    async readRecords(app) {
      const dir = capabilitiesFolder(cfg.eventsPath, app)
      const res = await request(cfg, dir, 'PROPFIND', { Depth: '1', 'Content-Type': 'application/xml' }, PROPFIND_BODY)
      if (res.status === 404) return []
      if (!res.ok) throw new Error(`capabilities PROPFIND ${res.status}`)
      const text = await res.text()
      const names = [...text.matchAll(HREF_RE)]
        .map((m) => decodeURIComponent(m[1].trim()).split('/').filter(Boolean).pop() ?? '')
        .filter((n) => n.endsWith('.json'))
      const records = []
      for (const name of names) {
        const fileRes = await request(cfg, dir + name, 'GET')
        if (fileRes.status === 404) continue
        if (!fileRes.ok) throw new Error(`capabilities GET ${fileRes.status}`)
        records.push(await fileRes.text())
      }
      return records
    },
    async writeRecord(app, deviceId, record) {
      const dir = capabilitiesFolder(cfg.eventsPath, app)
      const put = () => request(cfg, `${dir}${deviceId}.json`, 'PUT', { 'Content-Type': 'application/json' }, record)
      let res = await put()
      if (res.status === 403 || res.status === 404 || res.status === 409) {
        // First record on this server: create the capabilities folder and the
        // app's folder in it (MKCOL makes one level at a time), then retry once.
        await request(cfg, dir.replace(/[^/]+\/$/, ''), 'MKCOL')
        await request(cfg, dir, 'MKCOL')
        res = await put()
      }
      if (!res.ok) throw new Error(`capabilities PUT ${res.status}`)
    },
  }
}

/** A CapabilityStore over dayGLANCE's iCloud container, where the iCloud events folder is. */
export function icloudCapabilityStore(bridge) {
  const root = ICLOUD_EVENTS_PATH.replace(/GLANCE\/events\/$/, '')
  return {
    async readRecords(app) {
      const dir = root + capabilitiesDir(app)
      const names = await bridge.list(dir, 'dayglance')
      if (names === null) throw new Error('iCloud unavailable')
      const records = []
      for (const name of names.filter((n) => n.endsWith('.json'))) {
        const r = await bridge.read(dir + name, { container: 'dayglance' })
        if (r.kind === 'text' && r.text) records.push(r.text)
        // Not here yet may be an older device's record: fail rather than leave it out of the count.
        else if (r.kind !== 'absent') throw new Error(r.error ?? `capability record ${r.kind}`)
      }
      return records
    },
    async writeRecord(app, deviceId, record) {
      const dir = root + capabilitiesDir(app)
      let ok = await bridge.write(`${dir}${deviceId}.json`, record, { container: 'dayglance' })
      if (!ok) {
        await bridge.makeDir(dir, 'dayglance')
        ok = await bridge.write(`${dir}${deviceId}.json`, record, { container: 'dayglance' })
      }
      if (!ok) throw new Error('capabilities iCloud write failed')
    },
  }
}

/**
 * A CapabilityStore over GLANCEvault, through the vault client
 * (@glance-apps/sync 2.5+): a braked call stays off the wire, a limiter 429
 * arms the brake, and the per-app device cap is a quota error that does not.
 */
export function vaultCapabilityStore(client, accountId) {
  return {
    async readRecords(app) {
      return parseVaultCapabilityList(await client.capabilitiesList(app, accountId))
    },
    async writeRecord(app, deviceId, record) {
      await client.capabilitiesPut(app, deviceId, accountId, record)
    },
  }
}

/** The vault client for a connection, on the same native-safe fetch the sync client uses. */
export function capabilitiesVaultClient(conn) {
  return createVaultClient({ vaultUrl: conn.vaultUrl, vaultToken: conn.vaultToken, fetchImpl: nativeVaultFetchImpl() })
}

// ── announcing, one per transport ────────────────────────────────────────────

// One warning per transport per session: a server without the endpoint yet,
// or a store that is down, fails on every poll until it is back.
const warned = new Set()

async function announce(transport, store, deriveKey, deps) {
  try {
    const receiver = await beginReceive({
      app: SELF_APP,
      transport,
      store,
      storage: deps.storage ?? localStorage,
      ...(deriveKey ? { deriveKey } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    })
    if (receiver.announce.status === 'failed' && !warned.has(transport)) {
      warned.add(transport)
      console.warn(`[intents/capabilities] ${transport}: announce failed, retrying next poll:`,
        receiver.announce.error?.message ?? receiver.announce.error)
    }
    return receiver
  } catch (err) {
    // No storage for the device id: announce nothing, and let the poll go on.
    console.warn(`[intents/capabilities] ${transport}: not announced:`, err?.message ?? err)
    return null
  }
}

/** Before a WebDAV poll. */
export async function announceWebdav(cfg, deps = {}) {
  if (!cfg?.enabled || !cfg.webdavUrl?.trim()) return null
  let store = deps.store !== undefined ? deps.store : webdavCapabilityStore(cfg)
  let deriveKey
  if (cfg.encryptionEnabled) {
    const rootKey = await (deps.loadKey ?? loadIntentsRootKey)().catch(() => null)
    if (rootKey) deriveKey = keyFn(rootKey)
    else store = null
  }
  return announce('webdav', store, deriveKey, deps)
}

/** Before an iCloud poll. */
export function announceICloud(deps = {}) {
  const bridge = (deps.bridge ?? defaultICloudBridge)()
  if (!bridge && deps.store === undefined) return Promise.resolve(null)
  return announce('icloud', deps.store !== undefined ? deps.store : icloudCapabilityStore(bridge), undefined, deps)
}

/** Before a GLANCEvault drain. */
export async function announceVault(deps = {}) {
  const conn = deps.connection !== undefined ? deps.connection : readVaultIntentsConnection()
  if (!conn) return null
  const rootKey = await (deps.loadKey ?? loadVaultIntentsRootKey)().catch(() => null)
  const store = !rootKey ? null
    : deps.store !== undefined ? deps.store
    : vaultCapabilityStore(deps.client ?? capabilitiesVaultClient(conn), conn.accountId)
  return announce('vault', store, rootKey ? keyFn(rootKey) : undefined, deps)
}
