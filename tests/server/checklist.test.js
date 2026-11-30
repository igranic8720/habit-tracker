// the checklist store: checklist habits apart from the timed ones, each day ticked with the moment it was ticked; validation,
// soft delete and the version check
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { dbFile, dump, query, serve, tempDataDir } from '../helpers.js'

const DATA = tempDataDir()
const FILE = dbFile(DATA)
const { checklistApi } = await import('../../server/checklist.js')
const { habitApi } = await import('../../server/habits.js')
const api = await serve((req, res) => (req.url.startsWith('/api/checklist') ? checklistApi : habitApi)(req, res))
after(() => api.close())

const item = (id, extra = {}) => ({ id, name: id, color: 'red', checks: {}, notes: {}, ...extra })

test('saving writes each checklist habit with every day ticked and when, sorted by day', async () => {
  const { items, version } = await api.get('/api/checklist')
  assert.deepEqual(items, [])
  const r = await api.post('/api/checklist', { version, items: [item('a', { checks: { '2026-03-02': 2000, '2026-03-01': 1000 }, kind: 'check', days: ['x'] }), item('b', { archived: true })] })
  assert.equal(r.status, 200)
  assert.deepEqual(query(FILE, 'SELECT * FROM checklist ORDER BY position'), [
    { id: 'a', position: 0, name: 'a', colour: 'red', archived: 0 },
    { id: 'b', position: 1, name: 'b', colour: 'red', archived: 1 },
  ])
  assert.deepEqual(query(FILE, 'SELECT * FROM checklist_done ORDER BY date'), [
    { habitId: 'a', date: '2026-03-01', doneAt: 1000 },
    { habitId: 'a', date: '2026-03-02', doneAt: 2000 },
  ])
  const [a] = (await api.get('/api/checklist')).items
  assert.deepEqual(a, { id: 'a', name: 'a', color: 'red', order: 0, checks: { '2026-03-01': 1000, '2026-03-02': 2000 }, notes: {} }) // the app's kind / days marks aren't saved
  assert.equal(JSON.stringify(a.checks), '{"2026-03-01":1000,"2026-03-02":2000}')
})

test('unticking a day removes it', async () => {
  const { version } = await api.get('/api/checklist')
  assert.equal((await api.post('/api/checklist', { version, items: [item('a', { checks: { '2026-03-02': 2000 } }), item('b', { archived: true })] })).status, 200)
  assert.deepEqual(query(FILE, 'SELECT date FROM checklist_done'), [{ date: '2026-03-02' }])
})

test('a checklist habit left out of a save is kept as deleted; the timed habits are never touched', async () => {
  const timed = { id: 'b', name: 'Read', color: 'blue', target: 30, notes: {} } // (the same id as a checklist habit)
  assert.equal((await api.post('/api/habit', { version: (await api.get('/api/habit')).version, habits: [timed] })).status, 200)
  const before = (await api.get('/api/habit')).version
  const { version } = await api.get('/api/checklist')
  assert.equal((await api.post('/api/checklist', { version, items: [item('a')] })).status, 200)
  assert.deepEqual(query(FILE, 'SELECT store, id FROM deleted'), [{ store: 'checklist', id: 'b' }])
  assert.equal((await api.get('/api/habit')).version, before)
})

test('bad checklist data and stale versions are refused, and nothing is written', async () => {
  const { version } = await api.get('/api/checklist')
  const before = dump(FILE)
  const bad = {
    'not a list': { items: {} },
    'duplicate ids': { items: [item('a'), item('a')] },
    'id with a slash': { items: [item('../x')] },
    'name too long': { items: [item('a', { name: 'x'.repeat(61) })] },
    'ticks as a list (they are a map)': { items: [item('a', { checks: ['2026-01-01'] })] },
    'tick with a bad date': { items: [item('a', { checks: { today: 5 } })] },
    'tick moment not a number': { items: [item('a', { checks: { '2026-01-01': 'noon' } })] },
    'tick moment negative': { items: [item('a', { checks: { '2026-01-01': -1 } })] },
    'note too long': { items: [item('a', { notes: { '2026-01-01': 'x'.repeat(2001) } })] },
  }
  for (const [name, body] of Object.entries(bad)) assert.equal((await api.post('/api/checklist', { version, ...body })).status, 400, name)
  assert.equal((await api.post('/api/checklist', { version: 'stale', items: [] })).status, 409)
  assert.equal((await api.get('/api/checklist')).version, version)
  assert.equal(dump(FILE), before)
})
