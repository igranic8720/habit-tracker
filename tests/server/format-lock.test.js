// The saved data format is locked: tests/fixtures/data holds one example of every file as the app saves it today. Each store must
// read it with nothing lost, and saving what was read must write the same bytes back.
// If this fails, a change would break data people already have. Don't just regenerate the fixtures: add a step to
// server/upgrade.js that converts the old files (or decide on purpose to drop the data), then update the fixtures.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { serve, tempDataDir } from '../helpers.js'

const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures', 'data')
const DATA = tempDataDir()
fs.cpSync(FIXTURES, DATA, { recursive: true })
const stores = {
  habit: (await import('../../server/habits.js')).habitApi,
  checklist: (await import('../../server/checklist.js')).checklistApi,
  time: (await import('../../server/time.js')).timeApi,
  pomodoro: (await import('../../server/pomodoro.js')).pomodoroApi,
  workouts: (await import('../../server/workouts.js')).workoutApi,
}
const api = await serve((req, res) => stores[req.url.split('/')[2]](req, res))
after(() => api.close())

const files = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name))).sort()

test('every store reads today’s files with nothing lost', async () => {
  const get = async (name) => api.get(`/api/${name}`)
  const { habits } = await get('habit')
  assert.deepEqual(habits.map((h) => [h.id, h.color, h.target, h.archived ?? false, h.sessions?.length ?? 0]), [['read', 'blue', 30, false, 1], ['old', 'red', null, true, 0]])
  const [vit] = (await get('checklist')).items
  assert.deepEqual([vit.color, Object.keys(vit.checks).length, vit.notes['2026-03-02']], ['yellow', 2, 'late'])
  const time = await get('time')
  assert.deepEqual([time.running.ref, time.running.label, time.sessions[0].label], ['read', 'Read', 'Admin'])
  const pomo = await get('pomodoro')
  assert.deepEqual([pomo.focusMins, pomo.breakMins, pomo.elapsedMs], [50, 10, 60000])
  const w = await get('workouts')
  assert.deepEqual(w.plans[0].exercises.map((e) => [e.reps ?? e.secs ?? e.grade, e.rest]), [[8, 90], [45, 60], ['V17', 180]])
  assert.deepEqual([w.active, w.cycles[0].steps], ['c1', ['p1']])
  const day = w.log['2026-03-01']
  assert.deepEqual([day.step, day.entries.length, day.sessions.length, day.rest.end - day.rest.start, day.on.i, day.note], [0, 3, 1, 90000, 1, 'ok'])
  assert.deepEqual(day.entries.map((e) => e.sets[0].reps ?? e.sets[0].grade), [8, 0, 'V5'])
})

test('saving what was read writes the same files, byte for byte', async () => {
  for (const name of Object.keys(stores)) {
    const body = await api.get(`/api/${name}`)
    assert.equal((await api.post(`/api/${name}`, body)).status, 200, name)
  }
  assert.deepEqual(files(DATA), files(FIXTURES)) // nothing added, moved aside or removed
  for (const f of files(FIXTURES)) assert.equal(fs.readFileSync(path.join(DATA, f), 'utf8'), fs.readFileSync(path.join(FIXTURES, f), 'utf8'), f)
})
