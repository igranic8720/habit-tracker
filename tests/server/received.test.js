// numbered saves: the server remembers the latest it took from each open copy of the app, and refuses overtaken ones
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { serve, tempDataDir } from '../helpers.js'

const DATA = tempDataDir()
const { pomodoroApi } = await import('../../server/pomodoro.js')
const { noteReceived, lastReceived } = await import('../../server/received.js')
const api = await serve(pomodoroApi)
after(() => api.close())

const state = (focusMins) => ({ focusMins, breakMins: 5, runningSince: null, elapsedMs: 0 })
const version = async () => (await api.get('/api/pomodoro')).version
const post = async (body) => (await api.post('/api/pomodoro', { version: await version(), ...body })).status

test('a taken save is noted, and a page can ask for it', async () => {
  assert.equal((await api.get('/api/pomodoro')).received, undefined)
  assert.equal(await post({ ...state(30), from: 'page-a', seq: 2 }), 200)
  assert.deepEqual((await api.get('/api/pomodoro?from=page-a,page-b,../x')).received, { 'page-a': 2, 'page-b': 0 })
})

test('refused saves are not noted', async () => {
  assert.equal((await api.post('/api/pomodoro', { ...state(31), version: 'stale', from: 'page-a', seq: 3 })).status, 409)
  assert.equal(await post({ ...state(0), from: 'page-a', seq: 4 }), 400)
  assert.equal(lastReceived('page-a'), 2)
})

test('a save held up until a later one from the same page was taken is refused, even with the file back as it was', async () => {
  const before = await version()
  assert.equal(await post({ ...state(40), from: 'page-c', seq: 2 }), 200)
  assert.equal(await post({ ...state(30), from: 'page-d', seq: 1 }), 200) // put back as it was
  assert.equal(await version(), before)
  assert.equal((await api.post('/api/pomodoro', { ...state(50), version: before, from: 'page-c', seq: 1 })).status, 409)
  assert.equal((await api.get('/api/pomodoro')).focusMins, 30)
})

test('it survives a restart, and only the newest are kept', () => {
  for (let i = 0; i < 2005; i++) noteReceived(`p${i}`, 1)
  const kept = JSON.parse(fs.readFileSync(path.join(DATA, 'received.json'), 'utf8'))
  assert.equal(Object.keys(kept).length, 2000)
  assert.deepEqual([lastReceived('p0'), lastReceived('p2004')], [0, 1])
})
