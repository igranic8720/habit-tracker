// combining unsaved changes with what another device saved first
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { merge, mergeWhole, same } from '../../src/lib/merge.js'

const H = (id, extra = {}) => ({ id, name: id, notes: {}, ...extra })
const clashes = (...args) => {
  let n = 0
  const out = merge(...args, { clash: () => n++ })
  return [out, n]
}

test('equal means the same content, whatever the key order or empty fields', () => {
  assert.ok(same({ a: 1, b: [{ c: 2 }] }, { b: [{ c: 2 }], a: 1, d: undefined }))
  assert.ok(!same({ a: 1 }, { a: 1, b: null }))
  assert.ok(!same([1], { 0: 1 }))
})

test('whatever only one side changed is taken from that side', () => {
  assert.equal(merge('a', 'b', 'a'), 'b')
  assert.equal(merge('a', 'a', 'c'), 'c')
})

test('habits: each side’s new, changed and removed ones are all kept', () => {
  const base = [H('a'), H('b'), H('c')]
  const mine = [H('a', { checks: { d1: 1 } }), H('b'), H('m')] // ticked a, removed c, added m
  const theirs = [H('a', { name: 'A', checks: { d2: 2 } }), H('c'), H('t')] // renamed and ticked a, removed b, added t
  const [out, n] = clashes(base, mine, theirs)
  assert.deepEqual(out, [H('a', { name: 'A', checks: { d1: 1, d2: 2 } }), H('t'), H('m')])
  assert.equal(n, 0)
})

test('the same thing changed on both: the saved one wins, and says so', () => {
  const [out, n] = clashes([H('a')], [H('a', { name: 'mine' })], [H('a', { name: 'theirs' })])
  assert.deepEqual([out[0].name, n], ['theirs', 1])
  const [gone, m] = clashes([H('a')], [H('a', { name: 'mine' })], [])
  assert.deepEqual([gone, m], [[], 1])
})

test('a workout: sets ticked on two devices both stay; days logged on each side both stay', () => {
  const day = (a, b) => ({ name: 'Climb', entries: [{ exercise: 'Board', sets: [{ done: a }, { done: b }] }] })
  const out = merge({ log: { mon: day(false, false) } }, { log: { mon: day(true, false), tue: day(true, true) } }, { log: { mon: day(false, true), wed: day(false, false) } })
  assert.deepEqual(out.log, { mon: day(true, true), tue: day(true, true), wed: day(false, false) })
})

test('exercises that no longer line up are not mixed', () => {
  const list = (...names) => names.map((exercise) => ({ exercise, reps: 1 }))
  const mine = list('b', 'a')
  mine[0].reps = 5
  const theirs = list('a', 'b')
  theirs[0].reps = 9
  assert.deepEqual(merge(list('a', 'b'), mine, theirs), theirs)
})

test('a plan’s exercise or a logged set changed on both sides is one side’s, never a mix', () => {
  const plan = (...exercises) => ({ exercises })
  const e = (extra, name = 'Plank') => ({ exercise: name, sets: 3, ...extra })
  const [base, mine, theirs] = [plan(e({ reps: 8 })), plan(e({ secs: 45 })), plan(e({ reps: 10 }))]
  assert.deepEqual(merge(base, mine, theirs), theirs)
  // different exercises changed on each side: both changes stay
  const two = (a, b) => plan(e(a), e(b, 'Row'))
  assert.deepEqual(merge(two({ reps: 8 }, { reps: 8 }), two({ secs: 45 }, { reps: 8 }), two({ reps: 8 }, { reps: 12 })), two({ secs: 45 }, { reps: 12 }))
  const sets = (...list) => ({ sets: list })
  assert.deepEqual(merge(sets({ weight: 0, reps: 8, done: false }), sets({ grade: 'V3', sent: false, done: false }), sets({ weight: 5, reps: 8, done: false })), sets({ weight: 5, reps: 8, done: false }))
  // a cycle's days reordered on one side and changed on the other: not shuffled together
  assert.deepEqual(merge({ steps: ['a', 'b', 'c'] }, { steps: ['b', 'a', 'c'] }, { steps: ['a', 'b', 'd'] }), { steps: ['a', 'b', 'd'] })
})

test('a timer is never half one and half another', () => {
  const run = (label, start) => ({ kind: 'other', label, start })
  assert.deepEqual(merge({ running: run('a', 1) }, { running: run('b', 1) }, { running: run('a', 2) }).running, run('a', 2))
  assert.deepEqual(merge({ running: null }, { running: run('a', 1) }, { running: run('b', 2) }).running, run('b', 2))
})

test('a list one side removed altogether and the other changed: the saved one wins', () => {
  const day = (sessions) => (sessions ? { name: 'a', sessions } : { name: 'a' })
  const s = (start) => [{ id: 's', start }]
  assert.deepEqual(merge(day(s(1)), day(), day(s(2))), day(s(2)))
  assert.deepEqual(merge(day(s(1)), day(s(2)), day()), day())
  const e = (sets) => (sets ? { exercise: 'a', sets } : { exercise: 'a' })
  assert.deepEqual(merge(e([1]), e(), e([2])), e([2]))
})

test('from a save that arrived, anything undone elsewhere stays undone', () => {
  const timer = { kind: 'other', label: 'Phone', start: 1 }
  assert.equal(merge({ running: timer }, { running: timer }, { running: null }).running, null)
  assert.deepEqual(merge([H('new')], [H('new')], []), [])
  // typed on after the save that arrived
  assert.equal(merge({ note: 'ab' }, { note: 'abc' }, { note: 'ab', order: 0 }).note, 'abc')
})

test('the Pomodoro is taken whole', () => {
  const p = (runningSince, elapsedMs) => ({ runningSince, elapsedMs })
  assert.deepEqual(mergeWhole(p(null, 0), p(5, 0), p(null, 0)), p(5, 0))
  assert.deepEqual(mergeWhole(p(1, 0), p(null, 9), p(2, 0)), p(2, 0))
})
