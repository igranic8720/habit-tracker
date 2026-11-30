// The database's shape is locked: tests/fixtures/database.sql is a database as the app saves it today, holding a bit of
// everything. Each store must read it with nothing lost, and saving the same things must make exactly the same database.
// If this fails, a change would break data people already have. Don't just regenerate the fixture: add a step to
// server/upgrade.js that converts an existing database (or decide on purpose to drop the data), then update the fixture.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { dbFile, dump, serve, tempDataDir } from '../helpers.js'
import { calendarApi, readAuth, writeAuth, writeCache } from '../../server/calendar.js'
import { checklistApi } from '../../server/checklist.js'
import { close } from '../../server/db.js'
import { habitApi } from '../../server/habits.js'
import { pomodoroApi } from '../../server/pomodoro.js'
import { lastReceived, noteReceived } from '../../server/received.js'
import { timeApi } from '../../server/time.js'
import { workoutApi } from '../../server/workouts.js'

const FIXTURE = fs.readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'database.sql'), 'utf8')
const stores = { habit: habitApi, checklist: checklistApi, time: timeApi, pomodoro: pomodoroApi, workouts: workoutApi, calendar: calendarApi }
const api = await serve((req, res) => stores[req.url.split(/[/?]/)[2]](req, res))
after(() => api.close())

// the same things, as the app sends and receives them
const SAVED = {
  habit: {
    habits: [
      { id: 'read', name: 'Read', color: 'blue', order: 0, target: 30, sessions: [{ id: 's1', start: 1772355600000, end: 1772359200000 }], notes: { '2026-03-01': 'a note' } },
      { id: 'old', name: 'Put away', color: 'red', archived: true, order: 1, target: null, notes: {} },
    ],
  },
  checklist: { items: [{ id: 'vit', name: 'Vitamins', color: 'yellow', order: 0, checks: { '2026-03-01': 1772352000000, '2026-03-02': 1772438400000 }, notes: { '2026-03-02': 'late' } }] },
  time: {
    running: { kind: 'habit', ref: 'read', label: 'Read', color: 'blue', start: 1772528400000 },
    sessions: [{ id: 'x1', kind: 'other', ref: null, label: 'Admin', color: 'gray', start: 1772366400000, end: 1772370000000 }],
  },
  pomodoro: { focusMins: 50, breakMins: 10, runningSince: 1772528400000, elapsedMs: 60000 },
  workouts: {
    plans: [
      {
        id: 'p1', name: 'Mixed', color: 'green',
        exercises: [
          { exercise: 'Bench press', sets: 3, reps: 8, weight: 82.5, rest: 90 },
          { exercise: 'Plank', sets: 2, secs: 45, rest: 60 },
          { exercise: 'Board', sets: 4, grade: 'V17', rest: 180 },
        ],
      },
    ],
    cycles: [{ id: 'c1', name: 'Week', steps: ['p1'] }],
    active: 'c1',
    log: {
      '2026-03-01': {
        name: 'Mixed', plan: 'p1', cycle: 'c1', step: 0,
        entries: [
          { exercise: 'Bench press', rest: 90, sets: [{ weight: 82.5, reps: 8, done: true }] },
          { exercise: 'Plank', rest: 60, sets: [{ weight: 0, reps: 0, secs: 45, done: false }] },
          { exercise: 'Board', rest: 180, sets: [{ grade: 'V5', sent: true, done: true }] },
        ],
        note: 'ok',
        sessions: [{ id: 'w1', start: 1772384400000, end: 1772388000000 }],
        rest: { start: 1772384400000, end: 1772384490000 },
        on: { start: 1772384400000, end: 1772384445000, i: 1, j: 0 },
      },
      '2026-03-02': { name: 'Workout', plan: null, cycle: null, entries: [{ exercise: 'Row', sets: [{ weight: 40, reps: 5 }] }], sessions: [] },
    },
  },
}
const AUTH = { accessToken: 'access', refreshToken: 'refresh', expiresAt: 1772532000000 }
const EVENT = { id: 'e1', title: 'Standup', start: 1772442000000, end: 1772443800000, allDay: false }

test('every store reads today’s database with nothing lost', async () => {
  const dir = tempDataDir()
  const made = new DatabaseSync(dbFile(dir))
  made.exec(FIXTURE)
  made.close()
  close()
  for (const [name, data] of Object.entries(SAVED)) {
    const { version: _version, ...back } = await api.get(`/api/${name}`)
    assert.deepEqual(back, data, name)
  }
  assert.deepEqual(readAuth(), AUTH)
  assert.deepEqual((await api.get('/api/calendar?from=1772409600000&to=1772496000000')).events, [EVENT])
  assert.equal(lastReceived('page-a'), 3)
  assert.equal(dump(dbFile(dir)), FIXTURE) // (reading changes nothing)
})

test('saving the same things in a new database makes the same database', async () => {
  const dir = tempDataDir()
  close()
  const versions = {}
  for (const [name, data] of Object.entries(SAVED)) {
    const { version } = await api.get(`/api/${name}`)
    const r = await api.post(`/api/${name}`, { ...data, version })
    assert.equal(r.status, 200, name)
    versions[name] = r.body.version
  }
  writeAuth(AUTH)
  writeCache({ syncedAt: 1772528400000, events: [EVENT] })
  noteReceived('page-a', 3)
  assert.equal(dump(dbFile(dir)), FIXTURE)
  close() // as after a restart: read from the database again, the versions are the ones the saves replied with
  for (const [name, version] of Object.entries(versions)) assert.equal((await api.get(`/api/${name}`)).version, version, name)
})
