# Desktop in-app updates

The direct-download desktop builds update themselves: they find a newer
release on GitHub, download it in the background, and install it when the app
restarts or quits. Before this, a desktop user was told a version existed and
had to download and run the installer by hand.

This is the design, the rules that are load-bearing, and what a release has
to carry for it to work. It is dayGLANCE's updater, ported: the modules keep
dayGLANCE's logic, in this repository's plain JavaScript.

## Rules for anyone changing it

The rules that a later change must not break are here, at the top, since this
repository keeps no separate file of contributor rules. Each is explained
further down.

- **The Mac App Store build contains no updater.** Everything that touches it
  is in `electron/appUpdater*.js`, which `electron-builder.config.cjs`
  excludes from the store build together with the `electron-updater`
  package, and `main.js` loads it with a dynamic `import()` that treats
  "module not found" as the design. Never import those modules statically
  from anything else: it runs, passes every direct-build test, and crashes
  the store build at launch. `electron/builderConfig.test.js` guards it.
- **The decisions are in `appUpdaterController.js`**, with no Electron
  import, and it is the only caller of the library. A downloaded update stays
  ready through the background checks; a failure is shown only when the user
  asked for the operation; a feed that does not answer sets `checkFailed`,
  and the page then falls back to the release notice
  (`src/hooks/useAppUpdates.js`).
- **The names in `latest*.yml` must be the release assets' names, byte for
  byte.** The feed is written before the upload and GitHub rewrites a name
  with a space, which is why `nsis.artifactName` exists. A new target or a
  changed `artifactName` goes through `scripts/verify-update-metadata.mjs`
  (run by `release-desktop.yml` on every build host and again before the
  draft is created); extend `scripts/update-metadata-lib.mjs` with it.
- **Never rename or replace an asset on a release**: the feed records its
  name, size and checksum.
- **The release marked "latest" must be a desktop release.** The updater
  reads the feed from it. A phone-only release published into this
  repository must have **Set as the latest release** unticked.
- **On Linux the AppImage replaces itself; a `.deb` is installed by `apt`,
  on request.** `electron/appUpdaterDeb.js` decides it is the installed
  `.deb` by asking dpkg who owns the executable, and installs the download
  with `pkexec apt-get`, not with the library's install. It never installs on
  quit (a password prompt as the app closes), it hashes the file again before
  the step that runs as root, and it finds `pkexec` and `apt-get` in fixed
  system directories, never on `PATH`. Keep all three.
- **The packaged app ships the updater's packages by name.** The build ships
  no `node_modules` except what the config lists; the updater's closure is
  walked at build time (`updaterPackages()` in the config), since
  electron-builder lays nested dependencies out at the top level.
  `builderConfig.test.js` holds the walk equal to what is included.

## What the user sees

- **Automatic (the default).** About 15 seconds after launch, and every six
  hours after that, the app asks GitHub for the latest release. A newer one is
  downloaded in the background. When it is ready, the corner card says so
  with a **Restart** button, and **Settings › Updates** offers **Restart to
  update**. The user does not have to press it: the update also installs the
  next time the app quits.
- **Download updates automatically, off.** The app still checks and still
  says a version exists (the card offers **Download update**), but fetches
  nothing until the user asks.
- **A `.deb`** is the same up to the install. It belongs to the system's
  package manager, so the app downloads the new package and hands it to `apt`,
  which asks for the user's password. That happens when the user presses
  **Restart to update** and never on quit. Dismissing the prompt changes
  nothing; the update stays ready.
- **Check for updates** (Settings › Updates) runs a check on demand and says
  "up to date" or what it found, a dismissed version included. A failure of
  something the user asked for is shown, with one line of the reason and a
  link to the release page. A failure of a check the app made on its own is
  logged and not shown (a laptop opened offline is not an error to report);
  it is retried after 15 minutes instead of six hours.
- **Dismissing** the card, or the notice in Settings, hides that version for
  good; a newer one shows again. A dismissed update that is ready still
  installs on quit (not a `.deb`'s), and the status line in Settings says so.

## Which builds

| Build | Updates itself | Why |
|---|---|---|
| Windows (NSIS installer) | yes | per-user install, no elevation needed |
| macOS, direct (dmg/zip) | yes | signed and notarized; installs from the zip |
| Linux AppImage | yes | one file the user owns, replaced in place |
| Linux .deb | yes, with the system's password prompt | downloaded by the app, installed by `apt` through `pkexec`, on request only |
| Linux, anything else (an unpacked directory, a repackaged build), a development run | no | nothing the app can safely replace |
| Mac App Store | no, and the code is not in the build | the store delivers updates and allows no other mechanism |
| Web, Docker, mobile | no | not installers |

The release notice the desktop app has always had (`useUpdateNotice.js`,
`electron/updateCheck.js`: a look at the latest GitHub release, shown in the
corner card with a link) now runs only where the updater does not:

- **Desktop builds that do not update themselves** keep it as it was.
- **Updating builds** do not run it, except while the updater's last check
  got no answer from its feed (`checkFailed`): then it runs beside the
  updater, so a broken feed costs the in-app install and not the news that a
  version exists. What the updater has ready outranks it.
- **The Mac App Store build** shows neither.
- **Off the desktop** there is neither, as before.

## The pieces

| Where | What |
|---|---|
| `electron/appUpdaterController.js` | Every decision, with no Electron import: which builds update (`updateMode`), the state machine (`reduceUpdate`), and the controller that is the only caller of the library. Tested with a scripted updater. |
| `electron/appUpdater.js` | Binds the controller to `electron-updater`, the IPC channels (`updater:*`, main window only), the schedule, and the quit handshake. |
| `electron/appUpdaterDeb.js` | The `.deb`: whether this is one (asked of dpkg), and the install through `apt` behind `pkexec`. No Electron import. |
| `electron/main.js` | Loads `appUpdater.js` dynamically after the window opens, lends it the main window, the settings file and `isQuitting`. |
| `electron/desktopSettings.js` | `autoDownloadUpdates` in `desktop-settings.json` in the app's data folder (default on). |
| `electron/preload.cjs` | `window.lifeGlanceDesktop.updater`. |
| `src/hooks/useAppUpdates.js` | The page's side: mirrors the snapshot, decides between the updater and the release notice, and gives the corner card one answer (`card`). |
| `src/components/ui/UpdateNotice.jsx` | The corner card: Download (the release page, or the update), Restart, or "Installing". |
| `src/components/settings/DesktopUpdateSection.jsx`, `desktopUpdateView.js` | Settings › Updates: the notice for each state, the check, the switch. |
| `electron-builder.config.cjs` | `publish` (the feed), `nsis.artifactName`, the updater's packages, and the Mac App Store exclusions. |
| `scripts/update-metadata-lib.mjs`, `scripts/verify-update-metadata.mjs` | The release-side check, run by CI. |
| `.github/workflows/release-desktop.yml` | Verifies and uploads the feed files with the installers. |

The library is [electron-updater](https://www.electron.build/auto-update),
reading GitHub releases. Its integrity check is the sha512 in the feed file:
a download that does not match is refused. On macOS, Squirrel additionally
requires the new build to carry the same code signature as the running one.
The Windows build is not code signed, so there the sha512 over HTTPS from
GitHub is the whole check; signing the Windows build would add a publisher
check with no code change.

## The release side

The updater reads `latest*.yml` from the release GitHub marks as **latest**,
then downloads the installer that file names. electron-builder writes those
files beside the installers at build time:

| File | For |
|---|---|
| `latest.yml` | Windows |
| `latest-mac.yml` | macOS, both architectures |
| `latest-linux.yml` | Linux x64 |
| `latest-linux-arm64.yml` | Linux arm64 |

- **The feed files are release assets.** A release published without them
  cannot update anyone. CI uploads them with the installers, plus the
  `.blockmap` files that let an update download only the changed blocks.
  When the tag's release already exists, the installers go up first and the
  feed files last, so a published release never names a file it lacks.
- **The names in the feed must be the names of the assets.** The feed is
  written before the upload, and GitHub rewrites an uploaded name it does not
  like: electron-builder's default `lifeGLANCE Setup 5.3.0.exe` is published
  as `lifeGLANCE.Setup.5.3.0.exe` while the feed would say
  `lifeGLANCE-Setup-5.3.0.exe`. `nsis.artifactName` produces the dotted name
  directly, which is also the name the Windows asset has always had (v5.1.0
  to v5.3.0), so download links do not change.
- **Drafts are invisible, so the release goes live when it is published.** CI
  drafts, a person publishes last.
- **electron-builder must not upload.** With a feed configured, a tag build
  would try to publish on its own; the workflow passes `--publish never` and
  the release job attaches the files.

`scripts/verify-update-metadata.mjs` holds a build to all of that. `--build`
runs on each build host after electron-builder: the feed files that platform
writes exist, every file they name exists under a name GitHub keeps, sizes and
checksums match, the version is `package.json`'s, the feed names something the
platform's updater can install (a zip per architecture on macOS; on Linux the
AppImage and the `.deb` of the feed's architecture), and the packaged app
contains `app-update.yml`. `--release` runs over the assembled artifacts
before the draft is created and requires all four feeds. Either failing stops
the workflow.

## How it behaves, and why

- **The Mac App Store build contains no updater.** Not gated at run time:
  absent. When `LIFEGLANCE_APP_ID` marks a store build,
  `electron-builder.config.cjs` excludes `electron/appUpdater*` and
  `node_modules/electron-updater`, ships none of the updater's packages, and
  writes no feed (`publish: null`). `main.js` loads the module with a dynamic
  `import()` and ignores `ERR_MODULE_NOT_FOUND`; anything else is logged.
- **A downloaded update stays ready.** The background checks keep running
  while an update waits. They must not take the Restart button away, whether
  they find the same version, nothing, or fail.
- **A failure is shown only when the user asked.** A background check that
  fails returns to where it was. A background download that fails falls back
  to offering the update, so the next step is the user's and its failure is
  then shown.
- **On macOS a restart waits for Squirrel.Mac, and its failure is shown.**
  electron-updater reports the update downloaded as soon as the zip is on
  disk, then hands it to Squirrel.Mac, which checks its code signature
  against the running app's and stages it. Only then can `quitAndInstall`
  restart. The controller listens to Squirrel too (`stager`): a press before
  it is done shows "Installing" and restarts when it is; a press after it
  failed asks it again; a failure while the user waits, or no restart within
  `STAGE_WAIT_MS` (3 minutes), goes back to ready with the reason and the
  release link. A locally built app (no `CSC_LINK`, so signed ad hoc) can be
  updated by no release: Squirrel refuses every other signature. Squirrel's
  own log is `~/Library/Caches/com.lifeglance.app.ShipIt/ShipIt_stderr.log`.
- **The quit for an update is announced by Electron, not assumed.**
  `appUpdater.js` sets `isQuitting` (through `prepareToQuit`) from
  Electron's `before-quit-for-update` event, which fires when the quit
  really starts, so the main process treats the windows closing as a quit
  (the renderer-crash recovery does not reopen one). It is not set before
  calling `quitAndInstall`, which can decline without throwing. dayGLANCE
  needs it more (its window hides to the tray); the handshake is kept the
  same so a later "keep running" cannot break the restart.
- **On Linux the kind of install is established, not read from the app's
  files.** electron-updater picks its Linux class from
  `resources/package-type`, which the deb target writes into the directory
  the AppImage is built from as well. `updateMode` decides from outside: the
  `APPIMAGE` environment variable is an AppImage; otherwise `dpkg-query -S`
  on the running executable answering with the `lifeglance` package is the
  installed `.deb`; anything else does not update itself. `appUpdater.js`
  then constructs the class by name.
- **A `.deb` is installed by this code, not by the library, and only when the
  user asks.** electron-updater checks, downloads and verifies; its own
  install runs synchronously (the app freezes behind the password prompt) and
  through a shell. `appUpdaterDeb.js` runs `pkexec apt-get install -y <file>`
  asynchronously, arguments as arguments. `autoInstallOnAppQuit` is off for a
  `.deb`, and the snapshot says so (`installsOnQuit: false`), which changes
  the wording on the page.
- **What runs as root is checked and found by rules of its own.** The file is
  hashed against the release's checksum again immediately before it is handed
  to `apt`. `pkexec`, `apt-get` and `dpkg-query` are looked for in a fixed
  list of system directories and never on `PATH`.
- **A dismissed password prompt is not a failure.** `pkexec` exits 126 for
  it; the update goes back to ready with nothing reported. A real failure
  also leaves it ready, with one line of the reason beside the Restart button.
- **The download the library starts is handed back, not awaited.** Its
  failure is reported as an `error` event; the controller only keeps the
  rejection from going unhandled in the main process.
- **The page asks; the main process decides.** Only the main window is
  answered on the `updater:*` channels (`bridgeContract.test.js` checks each
  handler), and the page never supplies a URL or a version: the feed is baked
  into the build (`app-update.yml`).

## Testing it

Unit tests cover the decisions (`electron/appUpdaterController.test.js`), the
`.deb` install (`electron/appUpdaterDeb.test.js`), the settings file
(`electron/desktopSettings.test.js`), the packaging and the workflow
(`electron/builderConfig.test.js`), the bridge (`bridgeContract.test.js`), the
page (`src/hooks/useAppUpdates.test.js`,
`src/components/settings/desktopUpdateView.test.js`,
`src/components/settings/DesktopUpdateSection.test.jsx`) and the release
check (`scripts/update-metadata-lib.test.js`). `desktop.yml` runs them all.

### Against a local feed, without a release

A development run can be pointed at a folder served over loopback. This
exercises the real library, the real IPC and the real page. It is ignored in
a packaged app, and accepts loopback addresses only.

1. Put a feed in a folder: an installer (any file will do for the download
   path), and the feed file for your platform (`latest.yml`, `latest-mac.yml`
   or `latest-linux.yml`) naming it with its real size and base64 sha512, and
   a `version` higher than `package.json`'s.
2. Serve it: `python3 -m http.server 8765 --bind 127.0.0.1` in that folder.
3. Run the app: `LIFEGLANCE_UPDATE_FEED=http://127.0.0.1:8765/ npm run dev:electron`
   (on Linux also set `APPIMAGE` to the path of any file, to stand in for the
   AppImage being replaced).

The updater's milestones and errors go to `lifeglance-startup.log` in the
app's data folder, on every platform and in release builds too. That file is
the first thing to ask for when a user reports an update that did not happen.

### The real thing

An updater can only be proven by updating. The first release that contains
it (call it N) has to be installed by hand like every release before it; the
test is N+1.

1. Dispatch **Desktop installers** by hand on the branch. No release is
   touched; it builds every platform and runs `verify-update-metadata` on
   each, which is the first check that the Windows and macOS feeds are right.
2. Release N as usual. Install it on Windows, on a Mac, as an AppImage, and
   as a `.deb`.
3. Release N+1. Within six hours of it being published (or at once with
   **Check for updates**), each of those should download it and offer the
   restart. On each: restart from the button, and separately quit with an
   update waiting and reopen. The `.deb` differs on purpose: the button
   brings the system's password prompt and the app reopens updated;
   dismissing the prompt leaves the update ready; quitting installs nothing.
