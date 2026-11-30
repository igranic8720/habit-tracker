// the Pomodoro store: one row, synced like the others; bad values are refused
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { dbFile, query, serve, tempDataDir } from '../helpers.js'

const DATA = tempDataDir()
const FILE = dbFile(DATA)
const { pomodoroApi } = await import('../../server/pomodoro.js')
const { db } = await import('../../server/db.js')
const api = await serve(pomodoroApi)
after(() => api.close())

const good = { focusMins: 25, breakMins: 5, runningSince: null, elapsedMs: 0 }
async function quietly(fn) {
  const log = console.error
  console.error = () => {}
  try {
    await fn()
  } finally {
    console.error = log
  }
}

test('starts at 25 / 5, not running; a press is saved and read back', async () => {
  const first = await api.get('/api/pomodoro')
  assert.deepEqual({ ...first, version: undefined }, { ...good, version: undefined })
  const r = await api.post('/api/pomodoro', { ...good, runningSince: 1000, version: first.version })
  assert.equal(r.status, 200)
  assert.deepEqual(query(FILE, 'SELECT * FROM pomodoro'), [{ one: 1, ...good, runningSince: 1000 }])
  assert.equal((await api.get('/api/pomodoro')).runningSince, 1000)
})

test('bad values and stale versions are refused', async () => {
  const { version } = await api.get('/api/pomodoro')
  for (const bad of [{ focusMins: 0 }, { breakMins: 61 }, { runningSince: -1 }, { runningSince: '1' }, { elapsedMs: -5 }, { focusMins: 2.5 }]) {
    assert.equal((await api.post('/api/pomodoro', { ...good, ...bad, version })).status, 400, JSON.stringify(bad))
  }
  assert.equal((await api.post('/api/pomodoro', { ...good, version: 'stale' })).status, 409)
})

test('a save the server can’t write is its own fault (500: the app tries again), not bad data', async () => {
  const { version } = await api.get('/api/pomodoro')
  db().exec('PRAGMA query_only = ON')
  try {
    await quietly(async () => assert.equal((await api.post('/api/pomodoro', { ...good, focusMins: 40, version })).status, 500))
  } finally {
    db().exec('PRAGMA query_only = OFF')
  }
  assert.equal((await api.post('/api/pomodoro', { ...good, focusMins: 40, version })).status, 200) // and it carries on after
})

test('a save and the note that it arrived happen together, or not at all', async () => {
  const { version } = await api.get('/api/pomodoro')
  db().exec("CREATE TEMP TRIGGER no_notes BEFORE INSERT ON received BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  try {
    await quietly(async () => assert.equal((await api.post('/api/pomodoro', { ...good, focusMins: 50, version, from: 'page', seq: 1 })).status, 500))
  } finally {
    db().exec('DROP TRIGGER no_notes')
  }
  assert.equal((await api.get('/api/pomodoro')).version, version) // the change was taken back with it
  assert.equal(db().isTransaction, false)
})

test('a database that can’t be read is a 500 too', async () => {
  const other = new DatabaseSync(FILE) // (changed by another program, so it is read afresh)
  other.exec('ALTER TABLE pomodoro RENAME TO elsewhere')
  try {
    await quietly(async () => {
      assert.equal((await fetch(api.base + '/api/pomodoro')).status, 500)
      assert.equal((await api.post('/api/pomodoro', { ...good, version: 'any' })).status, 500)
    })
  } finally {
    other.exec('ALTER TABLE elsewhere RENAME TO pomodoro')
    other.close()
  }
  assert.equal((await fetch(api.base + '/api/pomodoro')).status, 200)
})
