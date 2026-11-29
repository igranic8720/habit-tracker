// editing today's session in the set editor
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newDay } from '../../src/lib/dates.js'
import { changeSet, nextSet, openCount, prIndexes, workoutDay } from '../../src/lib/session.js'

const S = (weight, reps, done = false) => ({ weight, reps, done })

test('changing a set: later sets not done yet follow, when they still had the old value', () => {
  const sets = [S(135, 8), S(135, 8), S(135, 8)]
  assert.deepEqual(changeSet(sets, 0, { weight: 140 }).map((s) => s.weight), [140, 140, 140])
  assert.deepEqual(changeSet(sets, 1, { reps: 6 }).map((s) => s.reps), [8, 6, 6]) // earlier sets never change
  const mixed = [S(135, 8), S(135, 8, true), S(130, 8)]
  assert.deepEqual(changeSet(mixed, 0, { weight: 140 }).map((s) => s.weight), [140, 135, 130]) // done, or different: left alone
  assert.deepEqual(changeSet(sets, 0, { done: true }).map((s) => s.done), [true, false, false]) // a tick never spreads
})

test('the set you are on, and how many are left', () => {
  const e = [{ exercise: 'a', sets: [S(1, 1, true), S(1, 1)] }, { exercise: 'b', sets: [S(1, 1)] }]
  assert.deepEqual(nextSet(e), { i: 0, j: 1 })
  assert.equal(openCount(e), 2)
  assert.equal(nextSet([{ exercise: 'a', sets: [S(1, 1, true)] }]), null)
})

test('PRs: today’s heaviest ticked set of an exercise, when it beats every earlier session', () => {
  const entries = [
    { exercise: 'Squat', sets: [S(140, 8, true), S(145, 5, true), S(150, 3)] },
    { exercise: 'Row', sets: [S(95, 8, true)] },
  ]
  const best = { Squat: { weight: 140, reps: 8, done: true }, Row: { weight: 95, reps: 8, done: true } }
  assert.deepEqual(prIndexes(entries, (name) => best[name]), [1, -1])
})

test('climbs: a grade change carries to the problems not logged yet; whether one was sent never does', () => {
  const C = (grade, sent, done) => ({ grade, sent, done })
  const sets = [C('V5', false, false), C('V5', false, false), C('V5', false, false)]
  assert.deepEqual(changeSet(sets, 0, { grade: 'V6' }).map((s) => s.grade), ['V6', 'V6', 'V6'])
  const logged = changeSet(sets, 0, { sent: true, done: true })
  assert.deepEqual(logged.map((s) => [s.sent, s.done]), [[true, true], [false, false], [false, false]])
})

test('the workout in hand: today’s, or one still being timed that began before midnight', () => {
  newDay(new Date(2027, 0, 1, 0, 30))
  const started = new Date(2026, 11, 31, 23, 30).getTime()
  const now = new Date(2027, 0, 1, 0, 30).getTime()
  const log = { '2026-12-31': {} }
  const timer = { kind: 'workout', start: started }
  assert.equal(workoutDay(log, timer, now), '2026-12-31')
  assert.equal(workoutDay(log, null, now), '2027-01-01') // stopped
  assert.equal(workoutDay(log, { ...timer, kind: 'habit' }, now), '2027-01-01')
  assert.equal(workoutDay({}, timer, now), '2027-01-01') // no workout on that day
  assert.equal(workoutDay(log, timer, started + 7 * 3600000), '2027-01-01') // forgotten
})
