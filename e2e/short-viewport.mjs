// Opens the app in Chromium at the window shapes that are short, near-square or
// change size mid-session, and measures what is drawn. jsdom has no layout, so
// the unit tests cannot see an overlap or a button off the screen.
//
//   npm run test:layout
//
// Serves the source with Vite on a free port. CHROMIUM_PATH overrides the browser.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { existsSync, readFileSync } from 'node:fs'

const demo = JSON.parse(readFileSync(new URL('../src/demo/lifeglance-jake-chen-test.json', import.meta.url), 'utf8'))

// CSS pixels. The Communicator is the design target.
const SCREENS = {
  communicator:      [393, 430],
  communicatorSmall: [360, 427],
  duoShortest:       [382, 368],
  duoOuter:          [466, 678],
  duoInner:          [626, 890],
  foldInner:         [984, 1092],
  phoneLandscape:    [852, 393],
}

// Windows with a camera strip or a notch: [width, height, insets]. The iPhone
// app is landscape only; folded, the Duo's strip changes side with the turn.
const INSET_SCREENS = {
  duoStripLeft:  [678, 466, { left: 84, bottom: 34 }],
  duoStripRight: [678, 466, { right: 84, bottom: 34 }],
  duoOpen:       [951, 669, { bottom: 34 }],
  duoUpright:    [669, 951, { top: 82, bottom: 34 }],
  duoSplit:      [469, 669, { top: 82, bottom: 34 }],
  phoneNotch:    [852, 393, { left: 59, right: 59, bottom: 21 }],
  phoneSmall:    [667, 375, {}],
}

const vite = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' })
await vite.listen()
const base = `http://127.0.0.1:${vite.httpServer.address().port}/`
const local = '/opt/pw-browsers/chromium'
const executablePath = process.env.CHROMIUM_PATH || (existsSync(local) ? local : undefined)
const browser = await chromium.launch({ executablePath })

async function openApp([width, height, insets], { lang = 'en', empty = false } = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height }, hasTouch: true, colorScheme: 'dark', serviceWorkers: 'block', locale: 'en-US',
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(8000)
  // The typeface comes from Google Fonts; its fallback is as wide (0.6em).
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort())
  // The class the iOS app sets on itself.
  if (insets) await page.addInitScript(() => addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('ios')))
  if (insets) await (await ctx.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets })
  await page.goto(base)
  await page.waitForSelector('.onboarding, .timeline-view')
  await page.evaluate(async ({ demo, lang, empty }) => {
    localStorage.setItem('i18nextLng', lang)
    localStorage.setItem('lifeglance-birthday', '1998-11-03')
    localStorage.setItem('lifeglance-idle-autostart', 'off')
    if (empty) return
    await new Promise((resolve, reject) => {
      const open = indexedDB.open('lifeglance')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const tx = open.result.transaction(['milestones', 'chapters'], 'readwrite')
        for (const { ...m } of demo.milestones) {
          delete m.photo_uri
          tx.objectStore('milestones').put({ mainTimelineVisibility: 'inherit', ...m, has_photo: false })
        }
        for (const c of demo.chapters) tx.objectStore('chapters').put(c)
        tx.oncomplete = () => { open.result.close(); resolve() }
        tx.onerror = () => reject(tx.error)
      }
    })
  }, { demo, lang, empty })
  await page.reload()
  await page.waitForSelector(empty ? '.onboarding' : '.timeline-svg-wrap svg text')
  await page.waitForFunction(l => document.documentElement.lang === l || localStorage.getItem('i18nextLng') === l, lang)
  await page.waitForTimeout(600)   // the ResizeObserver, the language chunk
  return page
}

// Every control that is off the window or under a camera strip, and that no scrolling brings back, and
// every sheet that scrolls sideways.
const offScreen = (page) => page.evaluate(() => {
  const root = document.querySelector('.sheet, .search-palette') ?? document
  const strip = (side) => {
    const probe = document.body.appendChild(document.createElement('i'))
    probe.style.cssText = `position:fixed;width:env(safe-area-inset-${side},0px)`
    const { width } = probe.getBoundingClientRect()
    probe.remove()
    return width
  }
  const bad = []
  for (const el of root.querySelectorAll('button, input, select, textarea, a')) {
    const r = el.getBoundingClientRect()
    if (!r.width || getComputedStyle(el).visibility === 'hidden') continue
    let scrolls = false
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) scrolls = true
    }
    const outX = r.left < strip('left') - 1 || r.right > innerWidth - strip('right') + 1
    const outY = !scrolls && (r.top < strip('top') - 1 || r.bottom > innerHeight + 1)
    if (outX || outY) bad.push(`${el.className || el.tagName} "${(el.textContent || '').trim().slice(0, 24)}"`)
  }
  const sheet = document.querySelector('.sheet')
  if (sheet && sheet.scrollWidth > sheet.clientWidth + 1) bad.push('the sheet scrolls sideways')
  return bad
})

const overlaps = (page) => page.evaluate(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom } }
  const meet = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1
  const name = (el) => `${el.getAttribute('class') ?? el.tagName} "${el.textContent.trim().slice(0, 16)}"`
  const found = []
  const none = (els) => els.forEach((a, i) => els.slice(i + 1).forEach((b) => {
    if (meet(box(a), box(b))) found.push(`${name(a)} meets ${name(b)}`)
  }))
  const all = (s) => [...document.querySelectorAll(s)].filter(e => e.getBoundingClientRect().width)
  none(all('.header-left .logo, .header-center button, .header-right button'))
  none(all('.timeline-bottom > button, .timeline-bottom .filter-chip'))
  // The axis labels, and the date between the past and future buttons.
  const text = all('.timeline-svg-wrap svg text')
  none(text.filter(t => ['0.69em', '0.56em'].includes(t.getAttribute('font-size'))))
  for (const t of text.filter(t => Number(t.getAttribute('y')) <= 61 && t.getAttribute('fill') === 'var(--amber)')) {
    for (const pill of all('.stat-pill')) if (meet(box(t), box(pill))) found.push(`${name(pill)} meets ${name(t)}`)
  }
  return found
})

// The pressed point belongs to the button: nothing lies over it.
const reachable = (page, selector) => page.evaluate((selector) => {
  const el = [...document.querySelectorAll(selector)].pop()
  el.scrollIntoView({ block: 'nearest' })
  const r = el.getBoundingClientRect()
  return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
}, selector)

const fail = (what, list = []) => { throw new Error([what, ...list].join('\n      ')) }
const expectNone = (what, list) => { if (list.length) fail(what, list) }
const expect = (what, ok) => { if (!ok) fail(what) }

const tests = {}
const test = (name, fn) => { tests[name] = fn }

const SURFACES = {
  'zoom menu':     p => p.click('.zoom-dropdown-btn'),
  'category menu': p => p.click('.filter-dropdown-btn'),
  'watch menu':    p => p.click('.watch-menu-wrap .action-link'),
  search:   async p => { await p.keyboard.press('/'); await p.fill('.search-input', 'a') },
  stats:         p => p.locator('.header-right > .action-link').nth(0).click(),
  settings:      p => p.locator('.header-right > .action-link').nth(1).click(),
  help:          p => p.locator('.header-right > .action-link').nth(2).click(),
  chapter:       p => p.click('.add-chapter-btn'),
  milestone:     p => p.click('.add-milestone-btn'),
}

for (const [name, size] of Object.entries({ ...SCREENS, ...INSET_SCREENS })) {
  for (const lang of ['en', 'de']) {
    test(`${name} ${size[0]}x${size[1]} ${lang}: the timeline`, async () => {
      const page = await openApp(size, { lang })
      expect('it asks for a turn', !(await page.locator('.portrait-overlay').count()))
      expectNone('off the screen:', await offScreen(page))
      expectNone('overlapping:', await overlaps(page))
      if (size[0] >= 650) expect('the wordmark is gone', await page.locator('.header-left .logo').isVisible())
      const { top = 0, bottom = 0 } = size[2] ?? {}
      const share = await page.evaluate(room => document.querySelector('.timeline-body').clientHeight / room, size[1] - top - bottom)
      expect(`the timeline has only ${Math.round(share * 100)}% of the height`, share > 0.55)
    })
  }
}

const SHEET_SCREENS = {
  ...INSET_SCREENS,
  ...Object.fromEntries(['communicator', 'communicatorSmall', 'duoShortest', 'duoOuter'].map(n => [n, SCREENS[n]])),
}
for (const [name, size] of Object.entries(SHEET_SCREENS)) {
  for (const lang of ['en', 'de']) {
    test(`${name} ${lang}: menus and sheets`, async () => {
      const page = await openApp(size, { lang })
      for (const [surface, open] of Object.entries(SURFACES)) {
        await open(page)
        await page.waitForTimeout(300)
        expectNone(`${surface}, off the screen:`, await offScreen(page))
        if (await page.locator('.sheet').count()) {
          // From the end of the form, closing is still one tap away.
          await page.evaluate(() => { const s = document.querySelector('.sheet'); s.scrollTop = s.scrollHeight })
          if (size[1] <= 500) {
            const top = await page.evaluate(() => document.querySelector('.sheet-close').getBoundingClientRect().top)
            expect(`${surface}: the close button scrolled away`, top >= 0)
          }
          expect(`${surface}: the close button is covered`, await reachable(page, '.sheet-close'))
          await page.locator('.sheet-close').click()
        } else if (surface === 'search') {
          await page.keyboard.press('Escape')
        } else {
          await page.evaluate(() => document.body.click())
        }
        await page.waitForTimeout(100)
      }
    })
  }
  test(`${name}: onboarding can be finished`, async () => {
    const page = await openApp(size, { lang: 'de', empty: true })
    await page.locator('.onboarding .btn').click({ timeout: 10000 })
    for (const year of ['2019', '2031']) {
      await page.locator('.onboarding input[type=number]').waitFor({ timeout: 10000 })
      await page.locator('.onboarding input').first().fill('Umzug nach Berlin')
      await page.locator('.onboarding input[type=number]').fill(year)
      // The step types itself in; the button takes presses once it has.
      await page.waitForFunction(() => {
        const b = [...document.querySelectorAll('.onboarding-actions .btn')].pop()
        return b && !b.disabled && getComputedStyle(b).pointerEvents !== 'none'
      }, null, { timeout: 10000 })
      let open = false
      for (let i = 0; i < 40 && !open; i++) { open = await reachable(page, '.onboarding-actions .btn'); if (!open) await page.waitForTimeout(150) }
      expect(`the button is covered (${year})`, open)
      await page.locator('.onboarding-actions .btn').last().click()
      await page.waitForTimeout(400)
    }
  })
}

test('a phone held upright is still asked to turn', async () => {
  const page = await openApp([393, 852])
  expect('no request to turn', await page.locator('.portrait-overlay').count())
})

test('a fold keeps a half-filled form, and draws for the new window', async () => {
  const page = await openApp(SCREENS.duoOuter)
  await page.click('.add-milestone-btn')
  const title = page.locator('.sheet input').first()
  await title.fill('Half a tit')
  await page.evaluate(() => { document.querySelector('.sheet').scrollTop = 120 })
  for (const size of [SCREENS.foldInner, SCREENS.communicator, SCREENS.duoInner, SCREENS.duoOuter]) {
    await page.setViewportSize({ width: size[0], height: size[1] })
    await page.waitForTimeout(300)
    expect(`the title was lost at ${size}`, await title.inputValue() === 'Half a tit')
    expectNone(`off the screen at ${size}:`, await offScreen(page))
    const fits = await page.evaluate(() => {
      const wrap = document.querySelector('.timeline-svg-wrap'), svg = wrap.querySelector('svg')
      const sheet = document.querySelector('.sheet').getBoundingClientRect()
      return Math.abs(svg.width.baseVal.value - wrap.clientWidth) < 2 &&
        Math.abs(svg.height.baseVal.value - wrap.clientHeight) < 2 &&
        sheet.top >= 0 && sheet.bottom <= innerHeight + 1
    })
    expect(`the timeline or the sheet kept its old size at ${size}`, fits)
  }
  await title.fill('Half a title')
  await page.locator('.sheet-close').click()
  expectNone('overlapping after the fold:', await overlaps(page))
})

test('a fold keeps the field being filled in on screen', async () => {
  const page = await openApp(SCREENS.duoInner)
  await page.click('.add-chapter-btn')
  await page.locator('.sheet textarea, .sheet input').last().focus()
  for (const size of [SCREENS.communicator, SCREENS.duoShortest, SCREENS.duoOuter]) {
    await page.setViewportSize({ width: size[0], height: size[1] })
    await page.waitForTimeout(300)
    const seen = await page.evaluate(() => {
      const el = document.activeElement, r = el.getBoundingClientRect()
      return !!el.closest('.sheet') && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
    })
    expect(`the field is out of view at ${size}`, seen)
  }
})

// The iOS keyboard shortens the web view (MainViewController.swift). What
// is left on a folded Duo is some 168px, on a phone on its side 114px; the bottom
// inset is under the keys.
for (const [name, height] of [['phoneNotch', 114], ['duoStripLeft', 168], ['duoStripRight', 168], ['duoStripRight', 220], ['duoOpen', 340], ['duoUpright', 533]]) {
  for (const lang of ['en', 'de']) {
    test(`${name} ${lang}: a sheet can be filled in and saved above the keyboard (${height}px)`, async () => {
      const [w, h, insets] = INSET_SCREENS[name]
      const page = await openApp([w, h, { ...insets, bottom: 0 }], { lang })
      const font = () => page.evaluate(() => document.documentElement.style.fontSize)
      for (const button of ['.add-milestone-btn', '.add-chapter-btn']) {
        await page.click(button)
        const before = await font()
        const fields = page.locator('.sheet input:not([type=checkbox]):not([type=file]):not([type=color]), .sheet textarea')
        for (const field of [fields.first(), fields.last()]) {
          await field.focus()
          await page.setViewportSize({ width: w, height })
          await page.waitForTimeout(300)
          const seen = await page.evaluate(() => {
            const whole = (el) => {
              const r = el.getBoundingClientRect()
              return r.top >= 0 && r.bottom <= innerHeight + 1 &&
                [r.top + 3, r.bottom - 3].every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, y)))
            }
            return { field: whole(document.activeElement), buttons: [...document.querySelectorAll('.sheet-actions button')].map(whole) }
          })
          expect(`${button}: the field is covered`, seen.field)
          // On an ordinary phone there is no room for both: the field wins.
          if (height > 150) expect(`${button}: a button is out of view`, seen.buttons.length >= 2 && seen.buttons.every(Boolean))
          expect(`${button}: the text changed size`, await font() === before)
          await page.setViewportSize({ width: w, height: h })
          await page.waitForTimeout(150)
        }
        await page.locator('.sheet-close').click()
      }
    })
  }
}

test('folding an iPhone Duo held upright turns the page and keeps the form', async () => {
  const page = await openApp(INSET_SCREENS.duoUpright)
  expect('it asks for a turn', !(await page.locator('.portrait-overlay').count()))
  await page.click('.add-milestone-btn')
  const title = page.locator('.sheet input').first()
  await title.fill('Half a tit')
  const cdp = await page.context().newCDPSession(page)
  for (const [width, height, insets] of [INSET_SCREENS.duoStripLeft, INSET_SCREENS.duoUpright, INSET_SCREENS.duoStripRight]) {
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets })
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(300)
    expect(`the title was lost at ${width}`, await title.inputValue() === 'Half a tit')
    expect(`it asks for a turn at ${width}`, !(await page.locator('.portrait-overlay').count()))
    expectNone(`off the screen at ${width}:`, await offScreen(page))
  }
})

test('a form that opens with the keyboard shows its first field once things settle', async () => {
  const page = await openApp(INSET_SCREENS.phoneNotch)
  await page.click('.add-milestone-btn')
  await page.setViewportSize({ width: 852, height: 114 })
  await page.waitForTimeout(100)
  // As on an iPhone: the form is back at its first row after the resize.
  await page.evaluate(() => { document.querySelector('.sheet').scrollTop = 0 })
  const seen = () => page.evaluate(() => {
    const r = document.activeElement.getBoundingClientRect()
    return document.activeElement.tagName === 'INPUT' && r.top >= 0 && r.bottom <= innerHeight
  })
  expect('the field was in view to begin with, so this shows nothing', !(await seen()))
  await page.waitForTimeout(600)
  expect('the field is out of view', await seen())
})

test('the text size follows the window until one is picked, and a pick survives a fold', async () => {
  const page = await openApp(SCREENS.communicator)
  const px = () => page.evaluate(() => document.documentElement.style.fontSize)
  const resize = async (size) => { await page.setViewportSize({ width: size[0], height: size[1] }); await page.waitForTimeout(200) }
  expect('closed: not the normal size', await px() === '22px')
  await resize(SCREENS.duoInner)
  expect('opened: kept the size of the small screen', await px() === '26px')
  await page.locator('.header-right > .action-link').nth(1).click()
  await page.locator('.settings-sheet .zoom-tabs').first().locator('button').last().click()
  expect('the pick was not applied', await px() === '30px')
  await resize(SCREENS.communicator)
  expect('large text on a short window', await px() === '22px')
  await resize(SCREENS.duoInner)
  expect('the pick was lost in the fold', await px() === '30px')
  await page.reload()
  await page.waitForSelector('.timeline-view')
  expect('the pick was not kept', await px() === '30px')
})

test('restore from file asks first, and cancelling keeps everything', async () => {
  const page = await openApp(SCREENS.duoShortest, { lang: 'de' })
  const titles = () => page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('lifeglance')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const req = open.result.transaction('milestones').objectStore('milestones').getAll()
      req.onsuccess = () => { open.result.close(); resolve(req.result.map(m => m.title)) }
    }
  }))
  // `answer` is what the app shows once it has read the file.
  const pick = async (items, answer = '.restore-confirm') => {
    await page.locator('.header-right > .action-link').nth(1).click()
    await page.locator('.settings-sheet input[accept=".json"]').last().setInputFiles({
      name: 'todo.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(items)),
    })
    await page.waitForSelector(answer)
  }
  const list = [{ id: 'a', title: 'Milk', date: '2026-01-01' }]
  const before = (await titles()).length
  await pick([{ item: 'Milk' }], 'text=not a lifeGLANCE backup')
  expect('it asked about a file that is no backup', !(await page.locator('.restore-confirm').count()))
  await pick(list)
  expect('the error lies over the buttons', await reachable(page, '.restore-confirm .btn-danger'))
  const text = await page.locator('.restore-confirm').innerText()
  expect(`the file and the counts are not all named: ${text}`, ['todo.json', `: ${before}`, ': 1'].every(s => text.includes(s)))
  expectNone('off the screen:', await offScreen(page))
  await page.locator('.restore-confirm .sheet-actions .btn').first().click()
  expect('cancelling changed the timeline', (await titles()).length === before)
  await pick(list)
  await page.keyboard.press('Escape')
  await page.waitForSelector('.restore-confirm', { state: 'detached' })
  expect('Escape changed the timeline', (await titles()).length === before)
  await pick(list)
  await page.click('.restore-confirm .btn-danger')
  await page.waitForSelector('.restore-confirm', { state: 'detached' })
  expect('confirming did not restore the file', (await titles()).join() === 'Milk')
})

// A few pages at a time: each is a browser context of its own.
const queue = Object.entries(tests).filter(([name]) => !process.argv[2] || name.includes(process.argv[2]))
let failed = 0
await openApp(SCREENS.communicator)   // Vite's first compile, once
async function worker() {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [name, fn] = next
    try { await fn(); console.log(`  ✓ ${name}`) } catch (err) { failed++; console.log(`  ✗ ${name}\n      ${err.message.split('\nCall log')[0]}`) }
  }
}
await Promise.all([1, 2, 3, 4].map(worker))
await browser.close()
await vite.close()
console.log(failed ? `\n${failed} failed` : '\nAll passed')
process.exit(failed ? 1 : 0)
