// What Settings' Updates section shows for an updater snapshot
// (DesktopUpdateSection.jsx, docs/desktop-auto-update.md). Pure, so the rules
// are tested without rendering. dayGLANCE's updateSectionView, from its
// src/components/DesktopUpdateSection.jsx.

/**
 * Which of the section's parts a snapshot shows:
 *
 *  - `notice`: the highlighted box, for a state that has something to say or
 *    to ask (an update on offer, a download running, a restart, a failure).
 *    Dismissing hides it for that version only, and only where it was asking.
 *  - `status`: the quiet line beside the Check button. A dismissed update
 *    that is ready says what happens to it: it installs on quit, or (a .deb,
 *    whose install asks for a password) it waits, and a check brings its
 *    Restart button back.
 *
 * @param {{ phase: string, version: string | null, installsOnQuit?: boolean }} snapshot
 * @param {string | null} dismissedVersion
 */
export function updateSectionView(snapshot, dismissedVersion) {
  const { phase, version } = snapshot
  const dismissed = !!version && version === dismissedVersion
  let notice = null
  if (phase === 'downloading' || phase === 'installing' || phase === 'error') notice = phase
  else if ((phase === 'available' || phase === 'ready') && !dismissed) notice = phase

  let status = null
  if (phase === 'checking') status = 'checking'
  else if (phase === 'current') status = 'current'
  else if (phase === 'ready' && dismissed) status = snapshot.installsOnQuit === false ? 'ready' : 'installsOnQuit'
  else if (phase === 'available' && dismissed) status = 'available'

  return {
    notice,
    status,
    dismissible: notice === 'available' || notice === 'ready',
    busy: phase === 'checking' || phase === 'downloading' || phase === 'installing',
  }
}
