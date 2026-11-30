// the time store: sessions and the running timer; validation; versions
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { dbFile, query, serve, tempDataDir } from '../helpers.js'

const DATA = tempDataDir()
const FILE = dbFile(DATA)
const { timeApi } = await import('../../server/time.js')
const api = await serve(timeApi)
after(() => api.close())

const T = Date.UTC(2026, 10, 25, 14, 0)
const session = (over = {}) => ({ id: 's1', kind: 'habit', ref: 'read', label: 'Read', color: 'blue', start: T, end: T + 45 * 60000, ...over })

test('an empty store, then a round trip including the running timer', async () => {
  const first = await api.get('/api/time')
  assert.deepEqual([first.running, first.sessions], [null, []])
  const running = { kind: 'workout', ref: null, label: 'Push', color: 'orange', start: T + 3600000 }
  const r = await api.post('/api/time', { running, sessions: [session()], version: first.version })
  assert.equal(r.status, 200)
  const back = await api.get('/api/time')
  assert.deepEqual([back.running, back.sessions], [running, [session()]])
})

test('a stale version is refused and nothing is written', async () => {
  const cur = await api.get('/api/time')
  const r = await api.post('/api/time', { running: null, sessions: [], version: 'stale' })
  assert.equal(r.status, 409)
  assert.deepEqual((await api.get('/api/time')).sessions, cur.sessions)
})

test('bad data is rejected', async () => {
  const bad = [
    { running: null, sessions: [session({ end: T - 1 })] }, // ends before it starts
    { running: null, sessions: [session({ end: T + 8 * 86400000 })] }, // longer than a week
    { running: null, sessions: [session({ kind: 'nap' })] },
    { running: null, sessions: [session({ color: 'aqua' })] },
    { running: null, sessions: [session({ label: '' })] },
    { running: null, sessions: [session({ id: '../x' })] },
    { running: null, sessions: [session(), session()] }, // duplicate id
    { running: { kind: 'other', label: 'x', color: 'gray', start: 'now' }, sessions: [] },
    { running: null },
  ]
  for (const d of bad) {
    const { version } = await api.get('/api/time')
    assert.equal((await api.post('/api/time', { ...d, version })).status, 400, JSON.stringify(d))
  }
})

test('the tables use the names on screen; sessions come back in start order; stopping the timer clears it', async () => {
  const running = { kind: 'habit', ref: 'read', label: 'Read', color: 'blue', start: T + 3600000 }
  const sessions = [session({ id: 'late', start: T + 60000 }), session({ id: 'early', ref: null, kind: 'other', label: 'Admin', color: 'gray' })]
  let { version } = await api.get('/api/time')
  version = (await api.post('/api/time', { running, sessions, version })).body.version
  assert.deepEqual(query(FILE, 'SELECT * FROM running_timer'), [{ one: 1, kind: 'habit', habitId: 'read', what: 'Read', colour: 'blue', started: T + 3600000 }])
  assert.deepEqual(query(FILE, "SELECT * FROM tracked_sessions WHERE id = 'early'"), [{ id: 'early', kind: 'other', habitId: null, what: 'Admin', colour: 'gray', started: T, finished: T + 45 * 60000 }])
  assert.deepEqual((await api.get('/api/time')).sessions.map((s) => s.id), ['early', 'late'])
  assert.equal((await api.post('/api/time', { running: null, sessions: [sessions[0]], version })).status, 200)
  assert.deepEqual(query(FILE, 'SELECT * FROM running_timer'), [])
  assert.deepEqual(query(FILE, 'SELECT id FROM tracked_sessions'), [{ id: 'late' }])
})
