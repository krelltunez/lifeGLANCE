# iCloud sync

Zero-config sync for the iOS app, and for the desktop app on macOS: every
iPhone, iPad and Mac signed in to the same Apple ID keeps the timeline in step
through iCloud, with nothing to set up. This document is the tier as iOS runs
it. The Mac runs the same transport, cycle and hook over the iCloud Drive
folders, and what differs there is in `docs/desktop-app.md`, "iCloud Drive on
macOS".

It is dayGLANCE's iCloud tier (`src/sync/icloudSnapshotTransport.js`,
`src/utils/icloudSyncPref.js`, `dayglance-ios/.../ICloudBridge.swift`) and
lastGLANCE's (`src/sync/icloud.ts`), built on this app's file-tier machinery:
the same cycle Direct Access runs (`docs/direct-access.md`).

## Pieces

- **The plugin**, `ios/App/App/ICloudPlugin.swift`, registered in
  `MainViewController`. Files by path under a container's `Documents/`, in
  one of two containers:
  - `own`, `iCloud.com.lifeglance`: `lifeglance-sync.json`, the timeline;
  - `dayglance`, `iCloud.com.dayglance`: dayGLANCE's `GLANCE/events/`, for
    intents.

  Reads answer the classification every file shell answers (absent,
  downloading, error, text), with dayGLANCE's two iCloud rules: a local copy
  is served only once it is `.current` (every read asks the daemon to
  download), and `allowStale` reads the last downloaded copy. An
  NSMetadataQuery on the sync file posts `changed`, which runs a cycle at
  once. The snapshot is written atomically; event files in place, keeping the
  xattrs that queue the upload.
- **The bridge**, `src/native/icloud.js`: the plugin's calls, every failure
  answered rather than thrown. iOS, and the desktop app on macOS, where the
  main process answers the same calls (`electron/icloud.js`); elsewhere
  `icloudBridge()` is null and nothing below runs.
- **The transport**, `src/sync/icloud.js`, with its own seed-guard stamp
  (`lifeglance-icloud-last-synced`). Plaintext (iCloud Drive is encrypted by
  Apple), so `encryptsWrites` is false and an envelope is rewritten plain
  (`allowsPlaintextReseed`). 15 s poll, 5 s write throttle, and a download
  stalled past `ICLOUD_DOWNLOAD_GRACE_MS` (2 min) is read from the last
  downloaded copy. On a bridge whose missing file may only be unlisted yet
  (`absentMayBePending`, the Mac), a first sync waits
  `ICLOUD_FIRST_SYNC_GRACE_MS` (10 min) before seeding. Availability is re-probed every cycle, so iCloud switched
  off mid-session goes quiet and comes back by itself.
- **The hook**, `src/hooks/useSnapshotFileSync.js`, shared with Direct Access
  (`useDirectAccessSync` is a thin wrapper): the poll, foreground and change
  kicks, the key prompts, and the first-run question. One in-flight guard
  spans every instance, so iCloud and Direct Access never merge into the
  store at once.

## The rules

- **On by default, and a per-device switch.** The preference
  (`lifeglance-icloud-sync-enabled`) is tri-state: absent means on and
  undecided, `'true'`, `'false'`. Off is inert: nothing is read or written,
  and the iCloud copy and other devices are untouched. The switch is in Cloud
  Sync (`ICloudSection.jsx`).
- **A fresh install is asked before anything is restored.** Deleting the app
  leaves the file in the container, and reinstalling turns iOS's per-app
  iCloud switch back on, so without the question the app would restore
  silently. The cycle asks (`prompted`) when the decision is open, iCloud
  holds data and this device holds none (`ICloudFirstRunModal.jsx`); either
  answer is recorded, and "start fresh" turns the switch off. A device with
  data of its own merges without asking, which is what keeps it zero-config.
  The question comes over the onboarding screen; once a restore has brought
  the timeline in, the app shows it (`App.jsx`).
- **Data is milestones and chapters** (`payloadHasData`), as for the folder.
  A native install starts empty (the demo timeline is the hosted build's
  only), so nothing else is needed for the question to come.
- **The stamps are the folder tier's.** The apply stamps the WebDAV engine's
  local-modified key, so a change that arrived through iCloud is pushed on by
  WebDAV or GLANCEvault too, and `lifeglance-local-edit-at` decides "made
  here".

`src/sync/icloudSync.scenarios.test.js` walks two devices over one container
with the real transport, cycle and merge;
`src/sync/icloudDesktop.scenarios.test.js` does the same for a Mac and an
iPhone over real files.

## Intents

`src/lib/intentsICloudTransport.js`, after dayGLANCE's iCloud intents: one
file per event (the package's `filenameFor`) in `GLANCE/events/` of
dayGLANCE's container, so lifeGLANCE, dayGLANCE and lastGLANCE exchange
intents with nothing but iCloud. A fourth choice of the one intents transport
(`transport: 'icloud'`, offered on iOS and on the Mac desktop app in the
dayGLANCE integration settings), so it is opt-in and off by default like the others. Always
plaintext: dayGLANCE's iCloud poll refuses an encrypted envelope as a
misconfigured sender, and this poll does the same. The deliverer holds while
the integration is off or iCloud is away; the poll runs on the integration's
cadence in `useIntentPoller`, keeps its own strict filename cursor
(`lifeglance-icloud-intents-cursor`, as the WebDAV poll does, so an event is
handed over once), and stops at a file still downloading so it is read on a
later poll. dayGLANCE prunes old event files from the folder.

Each poll first announces which intent features this device accepts, in
`GLANCE/capabilities/app.lifeglance/<device id>.json` of the same container
(plain, like the intents; `src/lib/intentsCapabilities.js`), so a sender uses a
newer field only once every receiving device takes it
(glance-apps/glance-intents#24). The WebDAV and GLANCEvault polls do the same
on their transports.

A device choosing a transport for the first time has no cursor, so it replays
every event file still in the folder; on iCloud that is any second iPhone or
iPad. The inbound create handlers therefore skip an id that exists OR is
tombstoned (`inboundAlreadyHandled` in `useIntentPoller.js`): re-adding a
deleted goal or lastGLANCE contact entry would stamp it newer than its
tombstone, and the merge would resurrect it on every device. Tombstones age out
after 90 days, so a deletion older than that is not covered.

## Setting it up (once, in the Apple Developer portal)

1. Create the iCloud container `iCloud.com.lifeglance`.
2. On the `com.lifeglance` App ID, enable iCloud (CloudKit/Documents) and
   assign both `iCloud.com.lifeglance` and `iCloud.com.dayglance`.
3. Regenerate the provisioning profiles (Xcode's automatic signing does this
   on the next build).
