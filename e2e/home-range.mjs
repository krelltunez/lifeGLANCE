// Drives a Life's home range (issue #448) in Chromium: opening on it, leaving
// it, coming back, and switching Lives.
//
//   npm run test:home-range
//
// Serves the source with Vite on a free port. CHROMIUM_PATH overrides the browser.
// SHOTS=<dir> also saves screenshots there.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { existsSync, readFileSync } from 'node:fs'

const demo = JSON.parse(readFileSync(new URL('../src/demo/lifeglance-jake-chen-test.json', import.meta.url), 'utf8'))
const RANGE = { on: true, start: '1991-01-01', end: '2071-12-31' }
const stamp = '2026-01-01T00:00:00.000Z'
const me  = (homeRange) => ({ id: 'me', name: 'Me', created_at: stamp, updated_at: stamp, homeRange })
const mom = (homeRange) => ({ id: 'mom', name: 'Mom', created_at: stamp, updated_at: stamp, homeRange })

const vite = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' })
await vite.listen()
const base = `http://127.0.0.1:${vite.httpServer.address().port}/`
const local = '/opt/pw-browsers/chromium'
const executablePath = process.env.CHROMIUM_PATH || (existsSync(local) ? local : undefined)
const browser = await chromium.launch({ executablePath })

const failures = []
let checks = 0
const check = (name, ok, got) => {
  checks++
  if (!ok) failures.push(`${name}: got ${JSON.stringify(got)}`)
}

async function openApp({ size = [1440, 900], lives, lang = 'en', chapterLife }) {
  const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: size[0] < 900, serviceWorkers: 'block', locale: 'en-US' })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', e => failures.push(`page error: ${e.message}`))
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort())
  await page.goto(base)
  await page.waitForSelector('.onboarding, .timeline-view')
  await page.evaluate(async ({ demo, lives, lang, chapterLife }) => {
    localStorage.setItem('i18nextLng', lang)
    localStorage.setItem('lifeglance-idle-autostart', 'off')
    await new Promise((resolve, reject) => {
      const open = indexedDB.open('lifeglance')
      open.onsuccess = () => {
        const tx = open.result.transaction(['milestones', 'chapters', 'lives'], 'readwrite')
        for (const m of demo.milestones) tx.objectStore('milestones').put({ mainTimelineVisibility: 'inherit', ...m, photo_uri: undefined, has_photo: false,
          lifeOps: { me: { op: 'add', at: '2020-01-01' }, mom: { op: 'add', at: '2020-01-01' } } })
        for (const c of demo.chapters) tx.objectStore('chapters').put(chapterLife ? { ...c, lifeOps: { [chapterLife]: { op: 'add', at: '2020-01-01' } } } : c)
        for (const l of lives) tx.objectStore('lives').put(l)
        tx.oncomplete = () => { open.result.close(); resolve() }
        tx.onerror = () => reject(tx.error)
      }
    })
  }, { demo, lives, lang, chapterLife })
  await page.reload()
  await page.waitForSelector('.timeline-svg-wrap svg text')
  await page.waitForTimeout(900)
  return page
}

const DAY = 864e5, YEAR = 365.25 * DAY
// The dates at both edges and today's place, worked out from the year ticks.
const view = (page) => page.evaluate(() => {
  const svg = document.querySelector('.timeline-svg-wrap svg')
  const w = svg.getBoundingClientRect().width
  const t = [...svg.querySelectorAll('text')].filter(e => /^(1[89]|2[01])\d\d$/.test(e.textContent.trim()))
    .map(e => ({ y: +e.textContent, x: +e.getAttribute('x'), top: e.getAttribute('y') }))
  const rows = Object.values(Object.groupBy(t, e => e.top)).sort((a, b) => b.length - a.length)
  const row = rows[0].sort((a, b) => a.x - b.x)
  const a = row[0], b = row.at(-1), per = (b.y - a.y) / (b.x - a.x)
  const active = document.querySelector('.zoom-tabs .zoom-tab.active, .zoom-dropdown-btn')?.textContent.replace('▾', '').trim()
  return { from: a.y - a.x * per, to: a.y + (w - a.x) * per, active }
})
const near = (a, b, tol = 0.6) => Math.abs(a - b) < tol
const isRange = v => near(v.from, 1991) && near(v.to, 2072)
const settle = (page) => page.waitForTimeout(1100)
const tab = (page, name) => page.locator('.zoom-tabs .zoom-tab', { hasText: new RegExp(`^${name}$`) }).click()
const nowYear = Date.now() / YEAR + 1970

async function desktop() {
  const page = await openApp({ lives: [me(RANGE)] })
  let v = await view(page)
  check('opens on the range', isRange(v) && v.active === 'full range', v)

  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/desktop.png` })

  // A click on a milestone or empty space must not leave it.
  await page.mouse.click(700, 300); await page.keyboard.press('Escape'); await settle(page)
  v = await view(page)
  check('a click keeps the range', v.active === 'full range', v)

  await page.mouse.move(700, 250); await page.mouse.down(); await page.mouse.move(500, 250, { steps: 4 }); await page.mouse.up()
  await settle(page); v = await view(page)
  check('a drag pans and leaves it', near(v.to - v.from, 81) && v.from > 1995 && v.active === 'custom', v)

  await tab(page, 'full range'); await settle(page); v = await view(page)
  check('the tab comes back', isRange(v) && v.active === 'full range', v)

  await page.keyboard.press('t'); await settle(page); v = await view(page)
  check('today centers today, same span', near((v.from + v.to) / 2, nowYear) && near(v.to - v.from, 81), v)

  // Straight after a smooth pan starts, the range must still win.
  await page.keyboard.press('ArrowLeft'); await tab(page, 'full range'); await settle(page); v = await view(page)
  check('the tab beats a running pan', isRange(v), v)

  await page.keyboard.press('ArrowUp'); await settle(page); v = await view(page)
  check('zooming in goes tighter, same center', v.active === '30yr' && near((v.from + v.to) / 2, 2031.5) && near(v.to - v.from, 60), v)

  await tab(page, 'full range'); await settle(page)
  await page.keyboard.press('ArrowDown'); await settle(page); v = await view(page)
  check('zooming out goes wider', v.active === 'decades', v)

  for (const name of ['years', 'decades', 'custom']) {
    await tab(page, 'full range'); await settle(page)
    await tab(page, name); await settle(page); v = await view(page)
    check(`picking ${name} goes to today`, v.active === name && near((v.from + v.to) / 2, nowYear), v)
    await page.evaluate(() => document.activeElement?.blur())
  }

  await tab(page, 'full range'); await settle(page)
  await page.keyboard.press('p'); await settle(page); v = await view(page)
  check('past view leaves it', v.active === 'custom' && near(v.from + 0.88 * 81, nowYear), v)

  await tab(page, 'full range'); await settle(page); v = await view(page)
  check('and full range comes back from past', isRange(v), v)

  // Into a chapter and out again.
  await page.evaluate(() => { window.__c = [...document.querySelectorAll('.timeline-svg-wrap svg rect')].find(r => getComputedStyle(r).cursor === 'pointer' || r.closest('[style*="pointer"]')) })
  const box = await page.evaluate(() => { const r = window.__c?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
  if (box) {
    await page.mouse.click(box.x, box.y); await page.waitForTimeout(1500)
    const drilled = await page.locator('.drill-breadcrumb').count()
    check('a chapter opens', drilled > 0, box)
    await page.keyboard.press('Escape'); await settle(page); v = await view(page)
    check('leaving a chapter returns to the range', isRange(v) && v.active === 'full range', v)
  } else check('found a chapter band', false, null)
  await page.context().close()
}

async function editor() {
  // Through the Life editor: turn it on, reload, turn it off.
  const page = await openApp({ lives: [me(undefined)] })
  let v = await view(page)
  check('no range: opens around today, no tab', v.active === 'years' && await page.getByText('full range', { exact: true }).count() === 0, v)
  const openMe = async () => {
    await page.keyboard.press('s')
    await page.locator('.settings-sheet').getByRole('button', { name: /manage lives/i }).click()
    await page.locator('.lives-list-item').first().click()
    await page.waitForSelector('.lives-form')
  }
  const toggle = page.locator('.lives-form .settings-toggle')
  const pick = async (n, y, m, d) => {
    const f = page.locator('.lives-form .settings-birthday-fields').nth(n)
    await f.getByLabel('Year').selectOption(y); await f.getByLabel('Month').selectOption(m); await f.getByLabel('Day').selectOption(d)
  }
  await openMe(); await toggle.check()
  await page.locator('.lives-form button[type=submit]').click()
  check('incomplete dates are refused', await page.locator('.lives-error').count() === 1, null)
  await pick(2, '2071', '1', '1'); await pick(3, '1991', '1', '1')
  await page.locator('.lives-form button[type=submit]').click()
  check('reversed dates are refused', /after/.test(await page.locator('.lives-error').textContent()), null)
  await pick(2, '1991', '1', '1'); await pick(3, '2071', '12', '31')
  if (process.env.SHOTS) { await toggle.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOTS}/editor.png` }) }
  await page.locator('.lives-form button[type=submit]').click()
  await page.waitForSelector('.lives-list')
  await page.reload(); await page.waitForSelector('.timeline-svg-wrap svg text'); await settle(page)
  v = await view(page)
  check('a range set in the editor survives a reload', isRange(v), v)
  await openMe(); await toggle.uncheck()
  await page.locator('.lives-form button[type=submit]').click()
  await page.waitForSelector('.lives-list'); await settle(page)
  v = await view(page)
  check('turning it off stays put and drops the tab', isRange(v) && v.active === 'custom', v)
  const kept = await page.evaluate(() => new Promise(r => { const o = indexedDB.open('lifeglance'); o.onsuccess = () => { const q = o.result.transaction('lives').objectStore('lives').get('me'); q.onsuccess = () => r(q.result.homeRange) } }))
  check('and keeps its dates', kept?.on === false && kept.start === '1991-01-01' && kept.end === '2071-12-31', kept)
  await page.context().close()
}

async function switchTo(page, name) {
  await page.locator('.life-switcher-btn').click()
  await page.getByRole('menuitemradio', { name }).click()
  await settle(page)
}

async function switching() {
  const page = await openApp({ lives: [me(RANGE), mom({ on: true, start: '1950-01-01', end: '2009-12-31' })] })
  await switchTo(page, 'Mom'); let v = await view(page)
  check('a Life with a range opens on its own', near(v.from, 1950) && near(v.to, 2010), v)
  await page.reload(); await page.waitForSelector('.timeline-svg-wrap svg text'); await settle(page)
  v = await view(page)
  check('the Life remembered at launch opens on its range', near(v.from, 1950) && near(v.to, 2010), v)
  await page.keyboard.press('v'); await settle(page)
  check('compare opens', await page.locator('.compare-view, [class*=compare]').count() > 0, null)
  await page.keyboard.press('Escape'); await settle(page); v = await view(page)
  check('back from compare on the range', near(v.from, 1950), v)
  await page.context().close()
}

async function compareChapter() {
  // Mom's chapter, opened from compare over Me's range: back to compare, then to it.
  const page = await openApp({ lives: [me(RANGE), mom({ on: true, start: '1950-01-01', end: '2009-12-31' })], chapterLife: 'mom' })
  await page.keyboard.press('v'); await settle(page)
  await page.locator('.compare-chapter').first().press('Enter')
  await page.waitForTimeout(1500)
  check('a chapter opens from compare', await page.locator('.compare-chapter').count() === 0, null)
  await page.keyboard.press('Escape'); await settle(page)
  check('leaving it goes back to compare', await page.locator('.compare-chapter').count() > 0, null)
  await page.keyboard.press('Escape'); await settle(page)
  const v = await view(page)
  check("and compare back to Me's range", isRange(v) && v.active === 'full range', v)
  await page.context().close()
}

async function switchToPlain() {
  const p2 = await openApp({ lives: [me(RANGE), mom(undefined)] })
  await switchTo(p2, 'Mom')
  const v = await view(p2)
  check('a Life without one gets the default view', v.active === 'years' && near((v.from + v.to) / 2, nowYear), v)
  await p2.context().close()
}

async function watching() {
  const page = await openApp({ lives: [me(RANGE)] })
  await page.locator('.watch-menu-wrap > button').first().click()
  await page.locator('.watch-menu button').first().click()
  await page.waitForTimeout(1600)
  check('watch mode starts', await page.locator('.idle-active').count() === 1, null)
  await page.keyboard.press('Escape'); await settle(page)
  const v = await view(page)
  check('watch mode returns to the range', isRange(v) && v.active === 'full range', v)
  await page.context().close()
}

async function small() {
  await Promise.all(Object.entries({ phone: [852, 393], communicator: [393, 430], tablet: [1024, 768] }).map(async ([name, size]) => {
    const page = await openApp({ size, lives: [me(RANGE)] })
    const v = await view(page)
    check(`${name}: opens on the range`, isRange(v), v)
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
    await page.context().close()
  }))
}

async function widths() {
  // The extra tab must fit the header in the wordiest languages.
  await Promise.all(['de', 'fr', 'en'].map(async lang => {
    const page = await openApp({ size: [1100, 800], lives: [me(RANGE), mom(undefined)], lang })
    for (const w of [1100, 1200, 1300]) {
      await page.setViewportSize({ width: w, height: 800 }); await page.waitForTimeout(350)
      const bad = await page.evaluate(() => {
        const rs = [...document.querySelectorAll('.timeline-header button')].map(e => [e.textContent.trim().slice(0, 14), e.getBoundingClientRect()]).filter(([, r]) => r.width)
        const out = rs.filter(([, r]) => r.left < 0 || r.right > innerWidth).map(([n]) => `off: ${n}`)
        rs.forEach(([n, a], i) => rs.slice(i + 1).forEach(([m, b]) => { if (a.right - b.left > 2 && b.right - a.left > 2 && a.bottom - b.top > 2 && b.bottom - a.top > 2) out.push(`${n} over ${m}`) }))
        return out
      })
      check(`${lang} ${w}px: header fits`, !bad.length, bad)
    }
    await page.context().close()
  }))
}

const runs = { desktop, editor, switching, compareChapter, switchToPlain, watching, small, widths }
await Promise.all(Object.entries(runs).map(([n, f]) => f().catch(e => failures.push(`${n}: ${e.message.split('\n').slice(0, 4).join(' ')}`))))
await browser.close()
await vite.close()
console.log(failures.length ? `${failures.length} failed of ${checks}\n${failures.join('\n')}` : `home range: ${checks} checks passed`)
process.exit(failures.length ? 1 : 0)
