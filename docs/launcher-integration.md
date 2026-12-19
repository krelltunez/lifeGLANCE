# GLANCElauncher integration

How lifeGLANCE hands its data to
[GLANCElauncher](https://github.com/krelltunez/GLANCElauncher) and takes new
milestones back. Android only, and built to the same pattern as dayGLANCE's,
lastGLANCE's and thingGLANCE's.

lifeGLANCE's timeline lives in the WebView's IndexedDB, which native code cannot
read. The native side has only what the web layer pushes, so the launcher reads
a **snapshot** the app builds, and what it sends back is queued natively until
the web layer next runs.

## Reads: the snapshot and the provider

`src/utils/launcherSnapshot.js` builds the snapshot;
`src/hooks/useLauncherBridge.js` pushes it on the widget snapshot's triggers (a
change, the app being left, a sync applied) and skips a push whose content has
not changed. The widgets' own snapshot is untouched.

```
{ version: 1, updatedAt, timezone, today, birthDate: "YYYY-MM-DD" | null,
  milestones: [{ id, title, date: "YYYY-MM-DD", precision: "day"|"month"|"year",
                 category, color: "#RRGGBB", annual, seriesId, updatedAt }],
  chapters:   [{ id, title, start, end: "YYYY-MM-DD" | null, color, category, updatedAt }],
  categories: [{ id, label, color }],
  handledWrites: [{ clientId, action, entityId, at }] }
```

- **Whose life.** The Me Life only, whichever Life is on screen, as for the widgets.
- **Hidden milestones** are left out by the rule the timeline uses
  (`getMilestoneVisibility`). Notes, links, photos, audio and chapter
  descriptions are never sent.
- **Dates** are plain days. A month-precision one is the 15th of its month and a
  year-precision one January 1, as stored: read `precision` before showing a day.
- **Nothing relative is sent.** Ages, countdowns and "on this day" are the
  launcher's to work out, so they stay right until the next push, however long
  the app stays closed.
- **Colours** are resolved to the dark theme's hex (the palette's are CSS
  variables). A milestone has its category's colour, a chapter its own.
- **A yearly series** is one milestone a year, sharing a `seriesId`. Instances
  more than five years ahead are left out.

`LauncherProvider` serves it read-only at
`content://com.lifeglance.app.launcher/<collection>` for `milestones`,
`chapters`, `categories` and `meta` (one row: version, the stamps, `birthDate`,
`handledWrites`, `rendererAlive`). Cursors have `_id`, `id` and `json` columns,
the row as JSON. Every push notifies the authority. Until the app first has a
timeline to show, every collection is empty.

The stamps in `meta`: `updatedAt` is when the snapshot was built, `checkedAt`
when the builder last ran (whether or not anything had changed), and `syncedAt`
when the last sync finished.

## Writes: capturing a milestone

`LauncherIntentReceiver` takes one broadcast action,
`com.lifeglance.app.launcher.CREATE`, with two string extras:

- `payload`: `{ "title", "date": "YYYY-MM-DD", "date_precision": "day"|"month"|"year" }`
- `clientId`: the sender's id for the write, which becomes the milestone's id

The write is queued and the page told, if one is running. Otherwise it waits
for lifeGLANCE to be opened next: **nothing runs in the background**, and there
is no refresh request as the other apps have, because nothing here changes by
the hour. `src/utils/launcherWrites.js` applies the queue in order. Each write
leaves it only once saved, and is recorded in `handledWrites`, so the launcher
knows to stop re-sending it. One sent or delivered twice makes one milestone,
and one whose milestone was since deleted does not bring it back.

A captured milestone is in Me, with the Personal category.

## Opening an item

Start `com.lifeglance.app/.MainActivity` with one string extra:

- `widget_milestone_id`: pan to the milestone and open its details (the widgets'
  own extra)
- `launcher_chapter_id`: open the chapter

When another Life is on screen, the app switches to Me first.

## Permission

The provider and the receiver sit behind
`com.lifeglance.permission.LAUNCHER`, `signature|knownSigner`: granted to
lifeGLANCE's own signature and to the launcher certificates in
`res/values/launcher_certs.xml`. `knownSigner` needs Android 12.
