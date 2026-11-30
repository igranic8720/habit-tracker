// The app in a real browser, on the production server, with throwaway data: `npm run test:e2e`
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { startApp, startBrowser, until, wait } from './browser.js'

let app
let browser
let pages = []
before(async () => {
  app = await startApp()
  browser = await startBrowser()
})
after(async () => {
  try {
    await browser?.stop()
  } finally {
    await app?.stop()
  }
})

const iso = (d) => d.toLocaleDateString('en-CA')
const now = new Date()
const today = iso(now)
const jan1 = `${now.getFullYear()}-01-01`
const back = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2, 8)
const started = iso(back) < jan1 ? today : iso(back) // the first day with anything recorded (kept inside this year)
const startedAt = iso(back) < jan1 ? new Date(now.getFullYear(), 0, 1, 0, 1).getTime() : back.getTime()

const closeAll = async () => {
  for (const p of pages) await p.close()
  pages = []
}

// the same data before every test
beforeEach(async () => {
  await closeAll()
  await browser.clearSite(app.url) // (changes one test left unsaved must not turn up in the next)
  await app.api('habit', { habits: [{ id: 'read', name: 'Read', color: 'blue', target: 30, notes: {} }] })
  await app.api('checklist', { items: [{ id: 'vit', name: 'Vitamins', color: 'yellow', checks: { [started]: startedAt }, notes: {} }] })
  await app.api('time', { running: null, sessions: [] })
  await app.api('pomodoro', { focusMins: 25, breakMins: 5, runningSince: null, elapsedMs: 0 })
  await app.api('workouts', {
    plans: [{ id: 'p1', name: 'Climb', color: 'green', exercises: [{ exercise: 'Board', sets: 2, grade: 'V3', rest: 30 }, { exercise: 'Plank', sets: 2, secs: 5, rest: 45 }] }],
    cycles: [],
    active: null,
    log: {
      [today]: {
        name: 'Climb', plan: 'p1', cycle: null,
        entries: [
          { exercise: 'Board', rest: 30, sets: [0, 1].map(() => ({ grade: 'V3', sent: false, done: false })) },
          { exercise: 'Plank', rest: 45, sets: [0, 1].map(() => ({ weight: 0, reps: 0, secs: 2, done: false })) },
        ],
      },
    },
  })
})

async function open(hash, size, setup) {
  const page = await browser.newPage(size, setup)
  pages.push(page)
  await page.open(`${app.url}/${hash}`)
  return page
}
const noErrors = (page) => assert.deepEqual(page.errors, [])
// what the database holds
const ticked = (id, day) => app.row('SELECT doneAt FROM checklist_done WHERE habitId = ? AND date = ?', id, day)?.doneAt
const habitName = (id) => app.row('SELECT name FROM checklist WHERE id = ?', id)?.name
const runningTimer = () => app.row('SELECT * FROM running_timer')
const logDay = (day) => app.row('SELECT * FROM log_days WHERE date = ?', day)
const logSets = (day) => app.rows('SELECT * FROM log_sets WHERE date = ? ORDER BY exercise, position', day)
const row = (name) => `[...document.querySelectorAll('.glance-list > li')].find((li) => li.querySelector('strong')?.innerText === '${name}')`
const exercise = (name) => `[...document.querySelectorAll('.wl-ex')].find((x) => x.querySelector('.wl-name').innerText === '${name}')`
const button = (text, within = 'document') => `[...${within}.querySelectorAll('button')].find((b) => b.innerText.trim().includes('${text}'))`
const PAGES = ['#/', '#/habits', '#/workouts', '#/workouts/plans', '#/workouts/cycles']

test('every page draws without errors, with nothing fetched from outside the app', async () => {
  for (const hash of PAGES) {
    await closeAll()
    const page = await open(hash)
    await page.see(`document.fonts.ready.then(() => document.fonts.check('14px "JetBrains Mono"'))`, 'the bundled font')
    assert.deepEqual(page.requests.filter((u) => u.startsWith('http') && !u.startsWith(app.url)), [], hash)
    noErrors(page)
  }
})

test('a page that fails to draw says so and can be reloaded, instead of going blank', async () => {
  // the first load only: the workouts arrive in a shape the app can't draw (no log at all)
  const setup = `if (!sessionStorage.getItem('broke')) { sessionStorage.setItem('broke', '1'); const real = window.fetch.bind(window); window.fetch = async (url, options) => url === '/api/workouts' ? new Response(JSON.stringify({ plans: [], cycles: [], active: null, log: null, version: 'x' })) : real(url, options) }`
  const page = await browser.newPage(undefined, setup)
  pages.push(page)
  await page.send('Page.navigate', { url: `${app.url}/#/` }) // (page.open waits for a page that has drawn)
  await page.see(`document.querySelector('main[role=alert]')?.innerText.includes('Something went wrong')`, 'the error screen')
  await page.click(button('Reload'))
  await page.see(`!!${row('Vitamins')} && !document.querySelector('main[role=alert]')`, 'the app, after reloading')
  assert.ok(page.errors.length > 0) // (the failure is still reported in the console)
})

test('ticking a checklist habit saves the moment, shows it on the timeline and leaves the timed habits alone', async () => {
  const page = await open('#/')
  // the timed habits, rows and all: not even rewritten
  const timed = () => ['habits', 'habit_sessions', 'habit_notes'].map((t) => app.rows(`SELECT rowid, * FROM ${t}`))
  const before = timed()
  await page.click(`${row('Vitamins')}.querySelector('.glance-box')`)
  const at = await until(() => ticked('vit', today), 'the tick to be saved')
  assert.ok(Math.abs(Date.now() - at) < 60000)
  await page.see(`[...document.querySelectorAll('.tl2-tick')].some((t) => t.title.startsWith('Vitamins: ticked off'))`)
  assert.deepEqual(timed(), before)
  noErrors(page)
})

test('timing a habit files the session with that habit', async () => {
  const page = await open('#/')
  await page.click(`${row('Read')}.querySelector('.timer-btn')`)
  await until(() => runningTimer()?.habitId === 'read', 'the running timer')
  await page.click(`${row('Read')}.querySelector('.timer-btn.running')`)
  await until(() => app.rows("SELECT * FROM habit_sessions WHERE habitId = 'read'").length === 1, 'the session')
  await until(() => !runningTimer(), 'the timer to clear') // (a save of its own)
  noErrors(page)
})

test('days before tracking started can’t be opened on any year graph, and don’t count against you', async () => {
  for (const [hash, graph] of [['#/', '.time-year'], ['#/habits', '.card'], ['#/workouts', '.diary']]) {
    await closeAll()
    const page = await open(hash)
    const cells = `[...document.querySelector('${graph} .graph').querySelectorAll('button.cell')]`
    await page.see(`${cells}.length > 300`)
    if (started > jan1) assert.equal(await page.run(`${cells}[0].disabled && ${cells}[0].classList.contains('before')`), true, `${hash}: January 1`)
    assert.equal(await page.run(`document.querySelector('${graph} .graph .today-cell').disabled`), false, `${hash}: today`)
    noErrors(page)
  }
  // Habits header: 1 tick in the days since the start, of 2 habits (not of the whole year)
  const page = await open('#/habits')
  const days = Math.round((new Date(`${today}T12:00`) - new Date(`${started}T12:00`)) / 86400000) + 1
  await page.see(`document.querySelector('.head-stats').innerText.includes('${Math.round((1 / (2 * days)) * 100)}%')`, 'completion from the start day')
})

test('a workout: log a climb, run a time on, and each starts its own rest in the one bar', async () => {
  const page = await open('#/workouts')
  assert.equal(await page.run(`!!document.querySelector('.wl-add, .wl-new')`), false) // exercises come from the plan only
  await page.click(button('Start workout'))
  await page.click(`${exercise('Board')}.querySelector('.climb-btn.sent')`)
  const rest = () => logDay(today).restEnds - logDay(today).restStarted
  await until(() => logSets(today)[0].sent === 1 && logDay(today).restStarted, 'the climb and its rest')
  assert.equal(rest(), 30000)
  await page.click(`${exercise('Plank')}.querySelector('.hold-btn')`)
  await page.see(`document.querySelector('.rt.on')?.innerText.includes('Plank')`, 'the time on in the bar')
  await until(() => logSets(today).find((s) => s.exercise === 1 && s.position === 0).done === 1, 'the set to tick itself')
  assert.equal(rest(), 45000)
  await page.see(`!!document.querySelector('.rt.rest') && !document.querySelector('.rt.on')`)
  noErrors(page)
})

test('a plan with a climb, saved from the editor by the names on screen', async () => {
  const page = await open('#/workouts/plans')
  await page.click(button('New plan'))
  await page.fill(`document.querySelector('.pe-name input')`, 'Limit')
  await page.click(`${button('Climb', `document.querySelector('.pe-row')`)}`)
  await page.fill(`document.querySelector('.pe-row .pe-ex')`, 'Board 40')
  await page.fill(`document.querySelector('.pe-row select[aria-label*="target grade"]')`, 'V17')
  await page.click(`document.querySelector('.pe button[type=submit]')`)
  const saved = await until(() => app.row("SELECT id FROM plans WHERE name = 'Limit'"), 'the plan')
  assert.deepEqual(app.rows('SELECT exercise, doneFor, sets, problems, targetGrade, restSecs FROM plan_exercises WHERE planId = ?', saved.id), [{ exercise: 'Board 40', doneFor: 'climb', sets: null, problems: 3, targetGrade: 'V17', restSecs: 90 }])
  noErrors(page)
})

test('the Pomodoro: lengths and start follow on another device, and the chime is there', async () => {
  const here = await open('#/')
  const there = await open('#/')
  await here.fill(`document.querySelectorAll('.pomo-len input')[0]`, 50)
  await there.see(`document.querySelectorAll('.pomo-len input')[0]?.value === '50'`, 'the length on the other device')
  await here.click(`document.querySelector('.pomo-btn.play')`)
  await there.see(`/^(50:00|49:[0-5]\\d)$/.test(document.querySelector('.pomo-clock')?.innerText)`, 'the countdown on the other device')
  assert.equal(await here.run(`fetch('/sounds/chime.wav').then((r) => r.ok && r.headers.get('content-type'))`), 'audio/wav')
  noErrors(here)
  noErrors(there)
})

test('many tabs open at once all load and save, and all hear about a change', async () => {
  const tabs = []
  for (let i = 0; i < 9; i++) tabs.push(await open('#/'))
  const last = tabs.at(-1)
  await last.click(`${row('Vitamins')}.querySelector('.glance-box')`)
  await until(() => ticked('vit', today), 'the tick from the ninth tab to be saved')
  for (const tab of tabs) await tab.see(`${row('Vitamins')}.querySelector('.glance-box').getAttribute('aria-checked') === 'true'`, 'the tick in every tab')
  // closing the first tab (the one that opened the connection) leaves the others listening
  await tabs[0].close()
  pages = pages.filter((p) => p !== tabs[0])
  await last.fill(`document.querySelectorAll('.pomo-len input')[0]`, 40)
  await tabs[1].see(`document.querySelectorAll('.pomo-len input')[0]?.value === '40'`, 'a change after the first tab closed')
  for (const tab of tabs.slice(1)) noErrors(tab)
})

test('without shared workers only tabs on screen hold a connection, and a hidden one asks before it chimes', async () => {
  const setup = `delete window.SharedWorker; window.chimes = 0; window.Audio = class { play() { window.chimes++; return Promise.resolve() } }`
  const hide = `Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))`
  // a one-minute focus with a few seconds left
  const nearlyBreak = () => ({ focusMins: 1, breakMins: 5, runningSince: Date.now() - 54000, elapsedMs: 0 })
  const hidden = async () => {
    const page = await open('#/', undefined, setup)
    await page.see(`!!document.querySelector('.pomo-clock')`, 'the running timer')
    await page.run(hide)
    return page
  }
  await app.api('pomodoro', nearlyBreak())
  const tabs = []
  for (let i = 0; i < 8; i++) tabs.push(await hidden()) // more than a browser's connections to one server
  await tabs.at(-1).see(`window.chimes > 0`, 'a hidden tab to chime at the break', 15000)
  await closeAll()

  await app.api('pomodoro', nearlyBreak())
  const page = await hidden()
  await app.api('pomodoro', { focusMins: 1, breakMins: 5, runningSince: null, elapsedMs: 1000 }) // paused on another device
  await page.see(`document.querySelector('.pomo-label').innerText.toLowerCase() === 'break'`, 'the hidden tab, not told, to reach its break', 15000)
  await wait(1500)
  assert.equal(await page.run(`window.chimes`), 0)
  noErrors(page)
})

const vitTick = () => ticked('vit', today)
const tickVitamins = (page) => page.click(`${row('Vitamins')}.querySelector('.glance-box')`)
const saveText = (page, text) => page.see(`document.querySelector('.save-state')?.innerText.includes('${text}')`, `the header to say "${text}"`, 20000)
const waiting = `Object.keys(localStorage).filter((k) => k.startsWith('unsaved:'))`

test('a change made while the server is away is saved once it is back, without touching anything', async () => {
  const page = await open('#/')
  await page.see(`!!${row('Vitamins')}`)
  await app.down()
  try {
    await tickVitamins(page)
    await saveText(page, 'Not saved yet')
  } finally {
    await app.up()
  }
  await until(vitTick, 'the tick to be saved', 45000)
  await page.see(`${waiting}.length === 0`, 'nothing left waiting')
  assert.deepEqual(page.errors, [])
})

test('an unsaved change survives closing the page, and joins what was saved meanwhile', async () => {
  const page = await open('#/')
  await page.see(`!!${row('Vitamins')}`)
  await app.down()
  try {
    await tickVitamins(page)
    await saveText(page, 'Not saved yet')
    await closeAll()
  } finally {
    await app.up()
  }
  assert.equal(vitTick(), undefined)
  // another device adds a habit to the same store
  const { items } = await app.api('checklist')
  await app.api('checklist', { items: [...items, { id: 'floss', name: 'Floss', color: 'pink', checks: {}, notes: {} }] })
  const again = await open('#/')
  await until(vitTick, 'the kept tick to be saved')
  assert.equal(habitName('floss'), 'Floss')
  await again.see(`!!${row('Floss')} && ${row('Vitamins')}.querySelector('.glance-box').getAttribute('aria-checked') === 'true'`)
  await again.see(`${waiting}.length === 0`, 'nothing left waiting')
  noErrors(again)
})

// a page whose next save reaches the server but whose reply never arrives; from then on it is cut off until window.cut = false
const losesReply = `(() => { const real = window.fetch.bind(window); window.fetch = async (url, options) => { if (window.cut) throw new TypeError('offline'); const r = await real(url, options); if (window.lose && options?.method === 'POST') { window.lose = false; window.cut = true; throw new TypeError('reply lost') } return r } })()`
const box = `${row('Vitamins')}.querySelector('.glance-box')`
// ticks Vitamins on a page that loses the reply, then unticks it on "another device", leaving the file as it began
async function tickedThenUndoneElsewhere() {
  const page = await open('#/', undefined, losesReply)
  await page.see(`!!${row('Vitamins')}`)
  const { items } = await app.api('checklist')
  await page.run(`window.lose = true`)
  await tickVitamins(page)
  await until(vitTick, 'the server to receive the tick')
  await saveText(page, 'Not saved yet')
  await app.api('checklist', { items })
  assert.equal(vitTick(), undefined)
  return page
}

test('a change that arrived, though its reply didn’t, stays undone once undone elsewhere', async () => {
  const page = await tickedThenUndoneElsewhere()
  await page.run(`window.cut = false; window.dispatchEvent(new Event('online'))`)
  await page.see(`${box}.getAttribute('aria-checked') === 'false' && ${waiting}.length === 0`, 'the page to take the untick', 20000)
  await wait(1000)
  assert.equal(vitTick(), undefined)
  noErrors(page)
})

test('…also when the page was closed before it could ask', async () => {
  await tickedThenUndoneElsewhere()
  await closeAll()
  const again = await open('#/')
  await again.see(`!!${row('Vitamins')} && ${waiting}.length === 0`, 'nothing left waiting')
  await wait(1000)
  assert.equal(vitTick(), undefined)
  assert.equal(await again.run(`${box}.getAttribute('aria-checked')`), 'false')
  noErrors(again)
})

test('if the server refuses combined changes, the page shows what is saved and can save again', async () => {
  const page = await open('#/', undefined, `(() => { const real = window.fetch.bind(window); window.fetch = async (url, options) => { if (window.cut) throw new TypeError('offline'); if (window.refuse && options?.method === 'POST') return new Response(null, { status: 400 }); return real(url, options) } })()`)
  await page.see(`!!${row('Vitamins')}`)
  await page.run(`window.cut = true`)
  await tickVitamins(page)
  await saveText(page, 'Not saved yet')
  const { items } = await app.api('checklist') // another device adds a habit
  await app.api('checklist', { items: [...items, { id: 'floss', name: 'Floss', color: 'pink', checks: {}, notes: {} }] })
  await page.run(`window.refuse = true; window.cut = false; window.dispatchEvent(new Event('online'))`)
  await saveText(page, 'save a change')
  await page.see(`!!${row('Floss')} && ${box}.getAttribute('aria-checked') === 'false' && ${waiting}.length === 0`, 'the saved version', 20000)
  await page.run(`window.refuse = false`)
  await page.click(`${row('Floss')}.querySelector('.glance-box')`)
  await until(() => ticked('floss', today), 'the next change to be saved')
  assert.deepEqual(page.errors, [])
})

test('past midnight the app moves on to the new day, even with the server away', async () => {
  const page = await open('#/')
  await page.see(`!!${row('Vitamins')}`)
  const heading = () => page.run(`document.querySelector('header').innerText`)
  const before = await heading()
  const tomorrowKey = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  await app.down()
  try {
    await tickVitamins(page)
    await saveText(page, 'Not saved yet')
    // the clock passes midnight; the first touch afterwards must already count for the new day
    await page.run(`(() => { const Real = Date; const later = () => Real.now() + 86400000; window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(later()) } static now() { return later() } }; window.marker = 1; ${box}.dispatchEvent(new Event('pointerdown', { bubbles: true })) })()`)
    await page.see(`${box}.getAttribute('aria-checked') === 'false'`, 'the new day, not yet ticked')
    await tickVitamins(page)
    await page.see(`${box}.getAttribute('aria-checked') === 'true'`)
    assert.notEqual(await heading(), before)
    assert.equal(await page.run(`window.marker`), 1) // no reload
  } finally {
    await app.up()
  }
  await until(() => ticked('vit', tomorrowKey) && vitTick(), 'both days’ ticks to be saved', 45000)
})

test('a workout still being timed at midnight can be finished, and stays on the day it began', async () => {
  const page = await open('#/workouts')
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime()
  const tomorrowKey = iso(new Date(midnight))
  // the page's clock, set to so many seconds from midnight
  await page.run(`(() => { const Real = Date; window.shift = 0; const at = () => Real.now() + window.shift; window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(at()) } static now() { return at() } } })()`)
  const clock = (seconds) => page.run(`window.shift = ${midnight} + ${seconds * 1000} - (Date.now() - window.shift); window.dispatchEvent(new Event('focus'))`)
  await clock(-60)
  await page.click(button('Start workout'))
  await until(runningTimer, 'the workout timer')
  await clock(120)
  await page.see(`document.querySelector('.diary-today').innerText.toLowerCase().includes('started before midnight')`)
  assert.equal(await page.run(`!!(${button('Change plan')} || ${button('Clear')})`), false)
  // At a glance still shows it, and Plans won't start another over it
  await page.run(`location.hash = '#/'`)
  await page.see(`document.querySelector('.glance-workout strong')?.innerText === 'Climb'`)
  await page.run(`location.hash = '#/workouts/plans'`)
  await page.see(`${button('Do today')}?.disabled === true`)
  await page.run(`location.hash = '#/workouts'`)
  for (const n of [0, 1]) await page.click(`${exercise('Board')}.querySelectorAll('.climb-btn.sent')[${n}]`)
  for (const n of [0, 1]) await page.click(`${exercise('Plank')}.querySelectorAll('.wl-ok')[${n}]`)
  // the last set stops the timer: the workout is filed where it began, and the app moves to the new day
  await until(() => app.rows('SELECT * FROM log_sessions WHERE date = ?', today).length === 1, 'the time, filed on the day it began')
  await until(() => !runningTimer(), 'the timer to stop')
  assert.deepEqual(logSets(today).map((s) => s.done), [1, 1, 1, 1])
  assert.equal(logDay(tomorrowKey), undefined)
  await page.see(`!!document.querySelector('.diary-today .wc-title') && !document.querySelector('.wl-ex')`, 'the new day’s chooser')
  noErrors(page)
})

test('only what changed is kept on the device while a save waits', async () => {
  const log = {}
  for (let i = 1; i <= 300; i++) log[iso(new Date(now.getFullYear() - 2, 0, i))] = { name: 'Climb', plan: 'p1', cycle: null, entries: [{ exercise: 'Board', sets: [{ grade: 'V3', sent: true, done: true }] }] }
  const w = await app.api('workouts')
  await app.api('workouts', { plans: w.plans, cycles: [], active: null, log: { ...w.log, ...log } })
  const page = await open('#/workouts')
  await page.see(`!!document.querySelector('.quick-note')`)
  await app.down()
  try {
    await page.fill(`document.querySelector('.quick-note')`, 'kept on the device')
    await saveText(page, 'Not saved yet')
    const size = await page.run(`${waiting}.reduce((n, k) => n + localStorage.getItem(k).length, 0)`)
    assert.ok(size > 0 && size < 2000, `${size} characters`)
    await closeAll()
  } finally {
    await app.up()
  }
  const again = await open('#/workouts')
  await until(() => logDay(today).note === 'kept on the device', 'the note to be saved')
  assert.equal(app.row('SELECT count(*) AS n FROM log_days').n, 301)
  noErrors(again)
})

test('on a phone nothing scrolls sideways, and no month name shows cut off on a year graph', async () => {
  for (const hash of [...PAGES, '#/timeline', '#/habits/dashboard', '#/workouts/graphs']) {
    await closeAll()
    const page = await open(hash, { width: 390, height: 844 })
    assert.equal(await page.run(`document.documentElement.scrollWidth <= innerWidth`), true, hash)
    // scroll each year graph so a month name sits partly under the weekday column: it hides, and the ones clear of it show
    const graphs = await page.run(`document.querySelectorAll('.graph').length`)
    for (let i = 0; i < graphs; i++) {
      const g = `document.querySelectorAll('.graph')[${i}]`
      const label = `[...${g}.querySelectorAll('.months span')].filter((m) => m.textContent)[5]`
      const moved = await page.run(`(() => { if (!${g}.offsetParent) return false; ${g}.querySelector('.scroll').scrollLeft += ${label}.getBoundingClientRect().left - (${g}.querySelector('.days').getBoundingClientRect().right - 8); return true })()`)
      if (!moved) continue
      const next = `[...${g}.querySelectorAll('.months span')].filter((m) => m.textContent)[6]`
      const shows = (m) => `getComputedStyle(${m}).visibility`
      await page.see(`${shows(next)} === 'visible' && ${shows(label)} === 'hidden'`, `${hash}: the covered month name hidden, the next one showing`, 3000)
    }
    noErrors(page)
  }
})
