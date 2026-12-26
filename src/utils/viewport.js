// The window shapes the layout reads, by name. Short is the hard one: a phone
// on its side and a near-square phone with a keyboard under its screen (Clicks
// Communicator, about 393 x 430) both leave some 300px once the header and the
// bottom bar are drawn.
//
// SHORT and NARROW are written out again in index.css, where a media query
// cannot read a constant; viewport.test.js holds the two together.

/** A short window: one-line chrome, short button labels, small spacing. */
export const SHORT_MAX_H = 500
export const SHORT_QUERY = `(max-height: ${SHORT_MAX_H}px)`

/** Too narrow for the header, or the bottom bar, to stay on one line. Text is
    a size larger on a tall window, so it runs out of width sooner there. */
export const NARROW_QUERY =
  '(max-width: 640px), (max-width: 680px) and (min-height: 401px), (max-width: 880px) and (min-height: 501px), (max-width: 1024px) and (min-height: 781px)'

// The timeline runs sideways, so a tall phone held upright is asked to turn.
// A near-square screen (a Communicator, a foldable open, an iPad) is not: it
// gains nothing by turning, and one with a keyboard under it cannot turn.
// 1.6 sits between the tallest of those (iPad mini, 1.52) and the squattest
// ordinary phone (16:9, 1.78). ScreenShape.java holds Android to the same line.
export const TURN_DEVICE_QUERY =
  '(orientation: portrait) and (max-width: 1024px) and (max-aspect-ratio: 10/16)'

/**
 * The text size to draw. `chosen` is the user's own pick, or null: then it goes
 * by the room for the timeline, the window's height less about 141px of header
 * and bars. A short window cannot fit the two large sizes (their cards overflow
 * the axis), so it draws the normal one, and the pick is there again when the
 * window grows.
 */
export function textSizeFor(chosen, height) {
  const size = chosen ?? (height <= 380 ? 'small' : height > 780 ? 'big' : 'normal')
  return height <= SHORT_MAX_H && (size === 'big' || size === 'bigger') ? 'normal' : size
}

/**
 * The window's size, leaving out an on-screen keyboard: a window that only got
 * shorter while a field is being filled in is the same screen with a keyboard
 * over part of it, and text must not change size under someone typing.
 */
export function settledSize(prev, next, typing) {
  return typing && next.w === prev.w && next.h < prev.h ? prev : next
}
