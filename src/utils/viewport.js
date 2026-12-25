// The window shapes the layout reads, by name. Short is the hard one: a phone
// on its side and a near-square phone with a keyboard under its screen (Clicks
// Communicator, about 393 x 430) both leave some 300px once the header and the
// bottom bar are drawn.
//
// SHORT and NARROW are written out again in index.css, where a media query
// cannot read a constant; viewport.test.js holds the two together.

/** A short window: one-line chrome, short button labels, small spacing. */
export const SHORT_QUERY = '(max-height: 500px)'

/** Too narrow for the header, or the bottom bar, to stay on one line. Text is
    a size larger on a tall window, so it runs out of width sooner there. */
export const NARROW_QUERY =
  '(max-width: 640px), (max-width: 880px) and (min-height: 501px), (max-width: 1024px) and (min-height: 781px)'

// The timeline runs sideways, so a tall phone held upright is asked to turn.
// A near-square screen (a Communicator, a foldable open, an iPad) is not: it
// gains nothing by turning, and one with a keyboard under it cannot turn.
// 1.6 sits between the tallest of those (iPad mini, 1.52) and the squattest
// ordinary phone (16:9, 1.78). ScreenShape.java holds Android to the same line.
export const TURN_DEVICE_QUERY =
  '(orientation: portrait) and (max-width: 1024px) and (max-aspect-ratio: 10/16)'

// The text size for someone who has not chosen one, by the room for the
// timeline: the window's height less about 141px of header and bars.
export const SMALL_TEXT_QUERY = '(max-height: 380px)'
export const BIG_TEXT_QUERY = '(min-height: 781px)'

/**
 * The text size to draw. `chosen` is the user's own pick, or null. A short
 * window cannot fit the two large sizes (their cards overflow the axis), so it
 * draws the normal one, and the pick is there again when the window grows.
 */
export function textSizeFor(chosen, { short, small, big }) {
  const size = chosen ?? (small ? 'small' : big ? 'big' : 'normal')
  return short && (size === 'big' || size === 'bigger') ? 'normal' : size
}
