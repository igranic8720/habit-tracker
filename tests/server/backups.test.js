// the day's first change keeps a copy of the database as it was before it, in backups/ (the newest 14)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { dbFile, ls, query, serve, tempDataDir } from '../helpers.js'

const DATA = tempDataDir()
const BACKUPS = path.join(DATA, 'backups')
const today = new Date().toISOString().slice(0, 10)
const TODAY = path.join(BACKUPS, `habit-tracker.${today}.db`)
const stores = {
  habit: (await import('../../server/habits.js')).habitApi,
  checklist: (await import('../../server/checklist.js')).checklistApi,
  time: (await import('../../server/time.js')).timeApi,
  pomodoro: (await import('../../server/pomodoro.js')).pomodoroApi,
  workouts: (await import('../../server/workouts.js')).workoutApi,
}
const { writeAuth, writeCache } = await import('../../server/calendar.js')
const api = await serve((req, res) => stores[req.url.split('/')[2]](req, res))
after(() => api.close())

const save = async (store, data) => {
  const { version } = await api.get(`/api/${store}`)
  assert.equal((await api.post(`/api/${store}`, { ...data, version })).status, 200, store)
}
const habits = (note) => ({ habits: [{ id: 'a', name: 'A', color: 'red', notes: { '2026-01-01': note } }] })
const noteIn = (file) => query(file, 'SELECT note FROM habit_notes')[0].note

test('the database as it was before today’s first change is kept, once', async () => {
  await save('habit', habits('first'))
  assert.deepEqual(ls(BACKUPS), []) // nothing to keep yet
  await save('habit', habits('first')) // unchanged
  assert.deepEqual(ls(BACKUPS), [])
  await save('habit', habits('second'))
  await save('habit', habits('third'))
  assert.deepEqual(ls(BACKUPS), [path.basename(TODAY)]) // (no half-written copy left behind either)
  assert.equal(noteIn(TODAY), 'first') // today's copy isn't replaced
  assert.equal(noteIn(dbFile(DATA)), 'third')
})

test('only the newest 14 days are kept; other copies are left alone', async () => {
  fs.rmSync(TODAY)
  for (let d = 1; d <= 14; d++) fs.writeFileSync(path.join(BACKUPS, `habit-tracker.2020-01-${String(d).padStart(2, '0')}.db`), '')
  fs.writeFileSync(path.join(BACKUPS, 'version-1-5.db'), '')
  await save('habit', habits('fourth'))
  const kept = ls(BACKUPS)
  assert.equal(kept.filter((f) => f.startsWith('habit-tracker.')).length, 14)
  assert.equal(kept[0], 'habit-tracker.2020-01-02.db')
  assert.ok(kept.includes('version-1-5.db'))
})

test('a change to habits, the checklist, time or workouts makes the copy; the Pomodoro doesn’t', async () => {
  const changes = {
    checklist: { items: [{ id: 'v', name: 'Vitamins', color: 'yellow' }] },
    time: { running: { kind: 'other', ref: null, label: 'x', color: 'gray', start: 1 }, sessions: [] },
    workouts: { plans: [], cycles: [{ id: 'c', name: 'Week', steps: [] }], active: null, log: {} },
    habit: habits('fifth'),
  }
  for (const [store, data] of Object.entries(changes)) {
    fs.rmSync(TODAY, { force: true })
    await save(store, data)
    assert.ok(fs.existsSync(TODAY), store)
    fs.rmSync(TODAY)
    await save(store, data) // the same again: nothing changed, nothing to keep
    assert.ok(!fs.existsSync(TODAY), `${store}, unchanged`)
  }
  await save('pomodoro', { focusMins: 50, breakMins: 10, runningSince: null, elapsedMs: 0 })
  assert.ok(!fs.existsSync(TODAY))
})

test('the calendar sign-in is not in the copy, and only this user can read the files', async () => {
  writeAuth({ accessToken: 'SECRET-ACCESS', refreshToken: 'SECRET-REFRESH', expiresAt: 5 })
  writeCache({ syncedAt: 1, events: [{ title: 'PRIVATE-MEETING' }] })
  fs.rmSync(TODAY, { force: true })
  await save('habit', habits('sixth'))
  for (const table of ['calendar_auth', 'calendar_events']) assert.deepEqual(query(TODAY, `SELECT * FROM ${table}`), [], table)
  const bytes = fs.readFileSync(TODAY)
  for (const secret of ['SECRET-ACCESS', 'SECRET-REFRESH', 'PRIVATE-MEETING']) assert.ok(!bytes.includes(secret), secret)
  for (const file of [TODAY, dbFile(DATA)]) assert.equal(fs.statSync(file).mode & 0o077, 0, file)
  assert.equal(query(dbFile(DATA), 'SELECT refreshToken FROM calendar_auth')[0].refreshToken, 'SECRET-REFRESH') // still signed in
})

test('if the copy can’t be made, nothing is changed (500: the app tries again)', async () => {
  fs.rmSync(BACKUPS, { recursive: true })
  fs.writeFileSync(BACKUPS, 'in the way')
  const log = console.error
  console.error = () => {}
  try {
    const { version } = await api.get('/api/habit')
    assert.equal((await api.post('/api/habit', { ...habits('lost'), version })).status, 500)
    assert.equal(noteIn(dbFile(DATA)), 'sixth')
  } finally {
    console.error = log
    fs.rmSync(BACKUPS)
  }
})
