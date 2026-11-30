// the habit store: its tables, soft delete, validation and the version check
import assert from 'node:assert/strict'
import http from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { dbFile, dump, query, serve, tempDataDir } from '../helpers.js'

const DATA = tempDataDir()
const FILE = dbFile(DATA)
const { habitApi, habitStore } = await import('../../server/habits.js')
const { dataApi } = await import('../../server/storage.js')
const api = await serve(habitApi)
after(() => api.close())

const habit = (id, extra = {}) => ({ id, name: id, color: 'red', days: [], notes: {}, ...extra })
const save = async (habits) => {
  const { version } = await api.get('/api/habit')
  return api.post('/api/habit', { version, habits })
}

test('saving writes the habits in order, by the names on screen, and returns the new version', async () => {
  const { version } = await api.get('/api/habit')
  const r = await api.post('/api/habit', { version, habits: [habit('b', { target: 30, days: ['2026-03-02', '2026-03-01'], notes: { '2026-03-02': 'later', '2026-03-01': 'hi' } }), habit('a', { archived: true })] })
  assert.equal(r.status, 200)
  assert.notEqual(r.body.version, version)
  assert.deepEqual(query(FILE, 'SELECT * FROM habits ORDER BY position'), [
    { id: 'b', position: 0, name: 'b', colour: 'red', archived: 0, dailyTargetMins: 30 },
    { id: 'a', position: 1, name: 'a', colour: 'red', archived: 1, dailyTargetMins: null },
  ])
  assert.deepEqual(query(FILE, 'SELECT * FROM habit_notes ORDER BY date').map((n) => n.note), ['hi', 'later'])
  const back = await api.get('/api/habit')
  assert.equal(back.version, r.body.version)
  assert.deepEqual(back.habits, [
    { id: 'b', name: 'b', color: 'red', order: 0, target: 30, notes: { '2026-03-01': 'hi', '2026-03-02': 'later' } }, // days sent are dropped
    { id: 'a', name: 'a', color: 'red', archived: true, order: 1, target: null, notes: {} },
  ])
})

test('text comes back exactly as sent, whatever is in it', async () => {
  const notes = { '2026-01-01': `it's "quoted"; DROP TABLE habits; -- \n tab\t nul\u0000 after 😀 čćž` }
  assert.equal((await save([habit('a', { name: "'); --", notes })])).status, 200)
  const [back] = (await api.get('/api/habit')).habits
  assert.deepEqual([back.name, back.notes], ["'); --", notes])
})

test('only the habits that changed are rewritten', async () => {
  await save([habit('a'), habit('b'), habit('c')])
  const rows = () => Object.fromEntries(query(FILE, 'SELECT id, rowid AS r FROM habits').map((h) => [h.id, h.r]))
  const before = rows()
  await save([habit('a', { target: 10 }), habit('b'), habit('c')])
  const now = rows()
  assert.deepEqual([now.b, now.c], [before.b, before.c])
  assert.notEqual(now.a, before.a)
})

test('a habit left out of a save is kept in the deleted table with all it had, never over an earlier copy', async () => {
  const gone = habit('gone', { notes: { '2026-01-01': 'keep me' }, sessions: [{ id: 's', start: 1, end: 2 }] })
  for (let k = 0; k < 2; k++) {
    await save([habit('a'), gone])
    assert.equal((await save([habit('a')])).status, 200)
  }
  const kept = query(FILE, "SELECT * FROM deleted WHERE id = 'gone'")
  assert.equal(kept.length, 2)
  assert.equal(kept[0].store, 'habits')
  assert.ok(Math.abs(Date.now() - kept[0].deletedAt) < 60000)
  const data = JSON.parse(kept[0].data)
  assert.deepEqual([data.notes, data.sessions], [gone.notes, gone.sessions])
  // nothing of it is left behind among the live ones
  for (const table of ['habit_notes', 'habit_sessions']) assert.deepEqual(query(FILE, `SELECT * FROM ${table} WHERE habitId = 'gone'`), [], table)
})

test('a save from an out-of-date copy is refused (409) and writes nothing', async () => {
  const { version: v1 } = await api.get('/api/habit')
  const fresh = await api.post('/api/habit', { version: v1, habits: [habit('a', { target: 45 })] }) // another device saves first
  assert.equal(fresh.status, 200)
  const stale = await api.post('/api/habit', { version: v1, habits: [habit('a')] })
  assert.equal(stale.status, 409)
  assert.equal(query(FILE, "SELECT dailyTargetMins FROM habits WHERE id = 'a'")[0].dailyTargetMins, 45)
  assert.equal((await api.post('/api/habit', { habits: [habit('a')] })).status, 409) // no version at all: refused too
})

test('bad data is refused (400) and writes nothing', async () => {
  const before = dump(FILE)
  const { version } = await api.get('/api/habit')
  const bad = {
    'not a list': { habits: {} },
    'duplicate ids': { habits: [habit('a'), habit('a')] },
    'id with a slash': { habits: [habit('../x')] },
    'name too long': { habits: [habit('a', { name: 'x'.repeat(61) })] },
    'note too long': { habits: [habit('a', { notes: { '2026-01-01': 'x'.repeat(2001) } })] },
    'bad date': { habits: [habit('a', { days: ['yesterday'] })] },
    'bad note date': { habits: [habit('a', { notes: { '../x': 'hi' } })] },
    'colour not a string': { habits: [habit('a', { color: 5 })] },
    'target not whole minutes': { habits: [habit('a', { target: 2.5 })] },
    'target over a day': { habits: [habit('a', { target: 1441 })] },
    'target zero': { habits: [habit('a', { target: 0 })] },
    'unknown kind': { habits: [habit('a', { kind: 'weekly' })] },
    'a checklist habit (they have their own store)': { habits: [habit('a', { kind: 'check' })] },
  }
  for (const [name, body] of Object.entries(bad)) assert.equal((await api.post('/api/habit', { version, ...body })).status, 400, name)
  assert.equal((await api.post('/api/habit', '{not json')).status, 400)
  assert.equal(dump(FILE), before)
})

test('other methods are refused; responses are never cached', async () => {
  const r = await fetch(api.base + '/api/habit', { method: 'PUT' })
  assert.equal(r.status, 405)
  assert.equal((await fetch(api.base + '/api/habit')).headers.get('cache-control'), 'no-store')
})

test('an oversized request is cut off (413)', async () => {
  const status = await fetch(api.base + '/api/habit', { method: 'POST', body: 'x'.repeat(6 * 1024 * 1024) })
    .then((r) => r.status)
    .catch(() => 413) // the server may close the connection before the body is fully sent
  assert.equal(status, 413)
})

test('tracked time is saved with its habit, in start order, and read back', async () => {
  const sessions = [
    { id: 's2', start: 2000, end: 5000 },
    { id: 's1', start: 1000, end: 1500 },
  ]
  assert.equal((await save([habit('timed', { sessions })])).status, 200)
  assert.deepEqual(query(FILE, 'SELECT id, started, finished FROM habit_sessions ORDER BY position'), [{ id: 's1', started: 1000, finished: 1500 }, { id: 's2', started: 2000, finished: 5000 }])
  assert.deepEqual((await api.get('/api/habit')).habits[0].sessions.map((s) => s.id), ['s1', 's2'])
  // a habit without any time has no sessions at all
  await save([habit('timed')])
  assert.deepEqual(query(FILE, 'SELECT * FROM habit_sessions'), [])
  assert.ok(!('sessions' in (await api.get('/api/habit')).habits[0]))
})

test('bad tracked time is refused', async () => {
  const bad = [
    [{ id: 'a', start: 5, end: 1 }], // ends before it starts
    [{ id: 'a', start: 0, end: 8 * 86400000 }], // over a week
    [{ id: 'a', start: 1, end: 2 }, { id: 'a', start: 3, end: 4 }], // duplicate id
    [{ id: '../x', start: 1, end: 2 }],
    [{ id: 'a', start: 'now', end: 2 }],
    'lots',
  ]
  for (const sessions of bad) assert.equal((await save([habit('bad', { sessions })])).status, 400, JSON.stringify(sessions))
})

test('a character split between two pieces of a request arrives whole', async () => {
  const { version } = await api.get('/api/habit')
  const body = Buffer.from(JSON.stringify({ version, habits: [habit('a', { name: '40° 😀', notes: { '2026-01-01': 'čćž' } })] }))
  const cuts = [body.indexOf('°') + 1, body.indexOf('😀') + 2, body.indexOf('ć') + 1] // each inside a character
  const status = await new Promise((resolve, reject) => {
    const req = http.request(api.base + '/api/habit', { method: 'POST', headers: { 'Content-Length': body.length } }, (r) => r.resume().on('end', () => resolve(r.statusCode)))
    req.on('error', reject)
    const send = async () => {
      let from = 0
      for (const to of cuts) {
        req.write(body.subarray(from, to))
        from = to
        await new Promise((r) => setTimeout(r, 30)) // so that they arrive apart
      }
      req.end(body.subarray(from))
    }
    send()
  })
  assert.equal(status, 200)
  const [a] = (await api.get('/api/habit')).habits
  assert.deepEqual([a.name, a.notes['2026-01-01']], ['40° 😀', 'čćž'])
})

test('half of a two-part character is saved as �, once: sending it again changes nothing', async () => {
  const half = [habit('a', { name: 'cut \ud83d', notes: { '2026-01-01': '\ude00 cut' } }), habit('b')]
  assert.equal((await save(half)).status, 200)
  const [a] = (await api.get('/api/habit')).habits
  assert.deepEqual([a.name, a.notes['2026-01-01']], ['cut \ufffd', '\ufffd cut'])
  const rows = () => query(FILE, 'SELECT id, rowid AS r FROM habits ORDER BY id')
  const before = rows()
  assert.equal((await save(half)).status, 200)
  assert.deepEqual(rows(), before)
  // the same however the escape is written
  const { version } = await api.get('/api/habit')
  assert.equal((await api.post('/api/habit', `{"version":"${version}","habits":[{"id":"a","name":"upper \\uD83D"}]}`)).status, 200)
  assert.equal((await api.get('/api/habit')).habits[0].name, 'upper \ufffd')
})

test('saved data is read from the database once, however often it is asked for or saved over', async () => {
  let reads = 0
  const counted = await serve(dataApi({ ...habitStore, load: () => (reads++, habitStore.load()) }))
  try {
    for (let i = 0; i < 3; i++) {
      const { version } = await counted.get('/api/habit')
      const r = await counted.post('/api/habit', { version, habits: [habit('a', { target: i + 1 })] })
      assert.equal(r.status, 200)
      const back = await counted.get('/api/habit')
      assert.deepEqual([back.version, back.habits[0].target], [r.body.version, i + 1])
    }
    assert.equal(reads, 1)
  } finally {
    await counted.close()
  }
})

test('a change made by another program is seen, and a save from before it is refused', async () => {
  await save([habit('a')])
  const { version } = await api.get('/api/habit')
  const other = new DatabaseSync(FILE)
  other.exec("UPDATE habits SET name = 'renamed outside' WHERE id = 'a'")
  other.close()
  assert.equal((await api.post('/api/habit', { version, habits: [habit('a')] })).status, 409)
  const now = await api.get('/api/habit')
  assert.equal(now.habits[0].name, 'renamed outside')
  assert.notEqual(now.version, version)
  assert.equal((await api.post('/api/habit', { version: now.version, habits: [habit('a')] })).status, 200)
  assert.equal(query(FILE, "SELECT name FROM habits WHERE id = 'a'")[0].name, 'a')
})
