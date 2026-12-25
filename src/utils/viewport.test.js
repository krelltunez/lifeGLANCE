import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NARROW_QUERY, SHORT_QUERY, TURN_DEVICE_QUERY, textSizeFor } from './viewport'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the queries written out twice', () => {
  it('index.css uses the same short and narrow windows', () => {
    const css = read('../index.css')
    expect(css).toContain(`@media ${SHORT_QUERY} {`)
    expect(css).toContain(`@media ${NARROW_QUERY} {`)
  })
  it('Android lifts its landscape lock at the ratio the page stops asking for a turn', () => {
    const java = read('../../android/app/src/main/java/com/lifeglance/app/ScreenShape.java')
    const ratio = Number(java.match(/PHONE_MIN_RATIO = ([\d.]+)/)[1])
    const [, w, h] = TURN_DEVICE_QUERY.match(/max-aspect-ratio: (\d+)\/(\d+)/)
    expect(h / w).toBeCloseTo(ratio)
  })
  it('a fold does not restart the Android activity', () => {
    const changes = read('../../android/app/src/main/AndroidManifest.xml').match(/configChanges="([^"]*)"/)[1].split('|')
    expect(changes).toEqual(expect.arrayContaining(
      ['orientation', 'screenSize', 'smallestScreenSize', 'screenLayout', 'density', 'keyboard', 'keyboardHidden']))
  })
})

describe('textSizeFor', () => {
  const tall = { short: false, small: false, big: true }
  const mid = { short: false, small: false, big: false }
  const short = { short: true, small: false, big: false }
  it('follows the window until the user picks', () => {
    expect(textSizeFor(null, tall)).toBe('big')
    expect(textSizeFor(null, mid)).toBe('normal')
    expect(textSizeFor(null, { short: true, small: true, big: false })).toBe('small')
  })
  it('keeps a pick, but draws no large text on a short window', () => {
    expect(textSizeFor('small', tall)).toBe('small')
    expect(textSizeFor('bigger', short)).toBe('normal')
    expect(textSizeFor('bigger', tall)).toBe('bigger')
  })
})
