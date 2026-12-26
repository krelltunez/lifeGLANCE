import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NARROW_QUERY, SHORT_QUERY, TURN_DEVICE_QUERY, settledSize, textSizeFor } from './viewport'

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
  it('follows the window until the user picks', () => {
    expect([368, 430, 678, 890].map(h => textSizeFor(null, h))).toEqual(['small', 'normal', 'normal', 'big'])
  })
  it('keeps a pick, but draws no large text on a short window', () => {
    expect(textSizeFor('small', 890)).toBe('small')
    expect(textSizeFor('bigger', 430)).toBe('normal')
    expect(textSizeFor('bigger', 890)).toBe('bigger')
  })
})

describe('settledSize', () => {
  const open = { w: 951, h: 669 }
  it('leaves out a keyboard', () => {
    expect(settledSize(open, { w: 951, h: 340 }, true)).toBe(open)
  })
  it('takes a fold, a shorter window with no field in use, and the keyboard going away', () => {
    expect(settledSize(open, { w: 678, h: 220 }, true).w).toBe(678)
    expect(settledSize(open, { w: 951, h: 340 }, false).h).toBe(340)
    expect(settledSize({ w: 678, h: 220 }, { w: 678, h: 466 }, true).h).toBe(466)
  })
})

describe('the keyboard on iOS', () => {
  it('is fitted by the app, not by the plugin, which stays out of the Android build', () => {
    const config = read('../../capacitor.config.js')
    expect(config).toMatch(/Keyboard:\s*{\s*resize: 'none'/)
    expect(read('../../ios/App/App/MainViewController.swift')).toContain('KeyboardProbe')
    const android = config.match(/includePlugins: \[([^\]]*)\]/)[1]
    const { dependencies } = JSON.parse(read('../../package.json'))
    // Named by hand, so a plugin added later must be put in one list or the other.
    const plugins = Object.keys(dependencies).filter(d => /^@capacitor\/(?!core$|ios$|android$)/.test(d))
    expect(plugins.filter(p => !android.includes(p))).toEqual(['@capacitor/keyboard'])
  })
})

describe('orientation on iOS', () => {
  const plist = read('../../ios/App/App/Info.plist')
  const list = (key) => plist.split(`<key>${key}</key>`)[1].split('</array>')[0].match(/UIInterfaceOrientation\w+/g)
  it('is landscape on every iPhone and iPad', () => {
    for (const key of ['UISupportedInterfaceOrientations', 'UISupportedInterfaceOrientations~ipad']) {
      expect(list(key)).toEqual(['UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight'])
    }
  })
  it('lets an unfolded iPhone Duo fill its screen upright', () => {
    expect(plist).toMatch(/<key>UIRequiresFullScreen~iphone<\/key>\s*<false\/>/)
  })
  it('sets the plain key, the one App Store Connect reads for a landscape-only iPad app', () => {
    expect(plist).toMatch(/<key>UIRequiresFullScreen<\/key>\s*<true\/>/)
    expect(plist).not.toContain('UIRequiresFullScreen~ipad')
  })
})
