import { useCallback, useEffect, useState } from 'react'
import { desktopBridge } from '../native/desktop.js'
import { DISMISSED_KEY, useUpdateNotice } from './useUpdateNotice.js'

// How the desktop app learns that a newer version exists, and, in the builds
// that can, how it installs it (docs/desktop-auto-update.md). dayGLANCE's
// src/hooks/useAppUpdates.js, over this app's bridge and its own notice.
//
// Two paths, and exactly one runs:
//
//  - The in-app updater (direct-download desktop builds: Windows, macOS, the
//    Linux AppImage and .deb). The main process owns it
//    (electron/appUpdater.js); this hook mirrors its snapshot and exposes the
//    four things the page can ask for.
//  - The release notice the desktop app has always had (useUpdateNotice.js):
//    main reads the latest GitHub release every few hours and the corner card
//    links to it. Builds that do not update themselves keep it: an unpacked
//    Linux directory, a development run.
//
// The notice is also the updater's fallback: while the updater's last check
// got no answer from its feed (offline, or a release published without its
// update files), the notice runs as well, so a broken feed costs the in-app
// install and not the news that a version exists.
//
// Neither runs in the Mac App Store build (the store delivers its updates and
// allows no other mechanism, nor a link to another download), and neither
// off the desktop. Either way the result is `card`, what the corner card
// (components/ui/UpdateNotice.jsx) shows; its `source` says which path it
// came from.

/** Whether this window could have an updater behind it. The main process has the final say. */
export function desktopUpdaterPossible(desktop = desktopBridge()) {
  return !!(desktop && desktop.info?.isMAS !== true && typeof desktop.updater?.get === 'function')
}

export const isSnapshot = (value) => !!value && typeof value === 'object' && typeof value.supported === 'boolean'

/**
 * What the corner card shows for an updater snapshot: a version that is
 * waiting on the user (to download it, or to restart) and that they have not
 * dismissed. A download in progress asks nothing of them, so it shows nothing;
 * an install in progress is theirs (a .deb's is waiting on their password).
 *
 * @returns {{ version: string, url: string, source: 'updater', phase: string } | null}
 */
export function updateInfoFromSnapshot(snapshot, dismissedVersion) {
  if (!snapshot?.supported) return null
  if (!['available', 'ready', 'installing'].includes(snapshot.phase)) return null
  if (!snapshot.version || snapshot.version === dismissedVersion) return null
  return { version: snapshot.version, url: snapshot.releaseUrl, source: 'updater', phase: snapshot.phase }
}

/**
 * Whether the release notice runs: always where there is no updater, and
 * beside the updater while its feed is not answering. Not before the main
 * process has said which this build is.
 */
export function releaseNoticeActive(supported, snapshot) {
  if (supported === false) return true
  return supported === true && snapshot?.checkFailed === true
}

/**
 * One answer for the card: what the updater has waiting, else the notice's
 * release (not a dismissed one). Nothing until the main process has said
 * whether this build updates itself.
 */
export function updateCard({ supported, snapshot, release, dismissedVersion }) {
  if (supported === null) return null
  const fromUpdater = supported ? updateInfoFromSnapshot(snapshot, dismissedVersion) : null
  const fromNotice = release && release.version !== dismissedVersion ? { ...release, source: 'release' } : null
  return fromUpdater ?? fromNotice
}

/**
 * Follows the main process's updater: subscribes first, so a change between
 * the two is not lost, then asks for the snapshot. A build with no updater
 * behind the channel (nothing answers, or not a snapshot) is `onUnsupported`.
 * Returns the function that stops it.
 */
export function watchUpdater(api, { onSnapshot, onUnsupported }) {
  let live = true
  const accept = (value) => { if (live && isSnapshot(value)) onSnapshot(value) }
  const unsubscribe = api.onState?.(accept)
  new Promise((resolve) => resolve(api.get()))
    .then((value) => {
      if (!live) return
      if (isSnapshot(value)) accept(value)
      else onUnsupported()
    })
    // No listener behind the channel: this build has no updater.
    .catch(() => { if (live) onUnsupported() })
  return () => { live = false; unsubscribe?.() }
}

function storedDismissedVersion() {
  try { return localStorage.getItem(DISMISSED_KEY) } catch { return null }
}

export function useAppUpdates() {
  const [possible] = useState(() => desktopUpdaterPossible())
  const [snapshot, setSnapshot] = useState(null)
  // Whether this build updates itself: null until the main process answers.
  const [supported, setSupported] = useState(possible ? null : false)
  const [dismissedVersion, setDismissedVersion] = useState(storedDismissedVersion)

  useEffect(() => {
    if (!possible) return undefined
    return watchUpdater(desktopBridge().updater, {
      onSnapshot: (value) => { setSnapshot(value); setSupported(value.supported) },
      onUnsupported: () => setSupported(false),
    })
  }, [possible])

  // The release notice, where there is no updater or its feed is not
  // answering. useUpdateNotice itself stays quiet off the desktop and in the
  // Mac App Store build.
  const notice = useUpdateNotice({ enabled: releaseNoticeActive(supported, snapshot) })
  const card = updateCard({ supported, snapshot, release: notice.update, dismissedVersion })

  const noticeDismiss = notice.dismiss
  /** Hides the card's version for good; a newer one shows again. */
  const dismiss = useCallback((version) => {
    if (!version) return
    try { localStorage.setItem(DISMISSED_KEY, version) } catch { /* this session only */ }
    setDismissedVersion(version)
    noticeDismiss()
  }, [noticeDismiss])
  /** A check the user asks for shows what it finds, a dismissed version included. */
  const clearDismissed = useCallback(() => {
    try { localStorage.removeItem(DISMISSED_KEY) } catch { /* this session only */ }
    setDismissedVersion(null)
  }, [])

  const call = useCallback((name, ...args) => {
    const fn = desktopBridge()?.updater?.[name]
    if (typeof fn !== 'function') return Promise.resolve(null)
    return new Promise((resolve) => resolve(fn(...args)))
      .then((value) => {
        if (isSnapshot(value)) setSnapshot(value)
        return value
      })
      .catch(() => null)
  }, [])

  const check = useCallback(() => call('check'), [call])
  const download = useCallback(() => call('download'), [call])
  const install = useCallback(() => call('install'), [call])
  const setAutoDownload = useCallback((value) => {
    setSnapshot((s) => (s ? { ...s, autoDownload: value } : s))
    return call('setAutoDownload', value)
  }, [call])

  return { supported, snapshot, card, dismissedVersion, dismiss, clearDismissed, check, download, install, setAutoDownload }
}
