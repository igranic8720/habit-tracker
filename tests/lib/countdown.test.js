// the training log's countdowns: time on and rest
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adjustRest, finishOn, shownRest, startOn, startRest, stopOn, stopRest } from '../../src/lib/countdown.js'

const day = (extra = {}) => ({
  name: 'Board',
  entries: [
    { exercise: 'Plank', rest: 45, sets: [{ secs: 20, done: false }, { secs: 20, done: false }] },
    { exercise: 'Row', rest: 90, sets: [{ weight: 95, reps: 8, done: false }] },
  ],
  ...extra,
})

test('one countdown at a time: a rest ends the time on, and a time on ends the rest', () => {
  const on = startOn(day({ rest: { start: 0, end: 1000 } }), 0, 1, 5000)
  assert.deepEqual([on.on, on.rest], [{ start: 5000, end: 25000, i: 0, j: 1 }, undefined])
  const rest = startRest(on, 45, 6000)
  assert.deepEqual([rest.rest, rest.on], [{ start: 6000, end: 51000 }, undefined])
  assert.deepEqual(stopRest(rest), day())
  assert.deepEqual(stopOn(on), day())
})

test('only a timed set has a time on', () => {
  const d = day()
  assert.equal(startOn(d, 1, 0, 5000), d)
  assert.equal(startOn(d, 9, 0, 5000), d)
})

test('a time on that runs out ticks its set and starts that exercise’s rest', () => {
  const done = finishOn(startOn(day(), 0, 0, 0), 20000)
  assert.deepEqual(done.entries[0].sets.map((s) => s.done), [true, false])
  assert.deepEqual([done.rest, done.on], [{ start: 20000, end: 65000 }, undefined])
  assert.equal(finishOn(done, 30000), done) // already finished (by another device)
})

test('the last set’s time on starts no rest', () => {
  const d = day()
  d.entries = [{ exercise: 'Plank', rest: 45, sets: [{ secs: 20, done: false }] }]
  const done = finishOn(startOn(d, 0, 0, 0), 20000)
  assert.deepEqual([done.entries[0].sets[0].done, done.rest, done.on], [true, undefined, undefined])
})

test('a rest can be lengthened or cut, but not into the past or beyond an hour', () => {
  const d = day({ rest: { start: 0, end: 60000 } })
  assert.equal(adjustRest(d, 15, 1000).rest.end, 75000)
  assert.equal(adjustRest(d, -90, 30000).rest.end, 30000)
  assert.equal(adjustRest(d, 7200, 1000).rest.end, 3600000)
  assert.equal(adjustRest(day(), 15, 0).rest, undefined)
})

test('a rest shows while it runs and for a moment after', () => {
  const d = day({ rest: { start: 0, end: 60000 } })
  assert.equal(shownRest(d, 67999), d.rest)
  assert.equal(shownRest(d, 68000), null)
  assert.equal(shownRest(undefined, 0), null)
})
