// combining two devices' changes must give something the server takes: random changes to workouts and tracked time
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { merge, trim } from '../../src/lib/merge.js'
import * as time from '../../server/time.js'
import * as workouts from '../../server/workouts.js'
import { rnd, timeDoc, workoutDoc } from './random.js'

// a copy with some parts replaced by those of another random document, at any depth where the shapes match
function change(from, other) {
  if (rnd(4) === 0) return structuredClone(other)
  if (Array.isArray(from) && Array.isArray(other)) {
    if (from.every((x) => x?.id) && other.every((x) => x?.id)) {
      const ids = [...new Set([...from, ...other].map((x) => x.id))]
      return ids.map((id) => {
        const a = from.find((x) => x.id === id)
        const b = other.find((x) => x.id === id)
        return a && b ? change(a, b) : rnd(2) ? a : b
      }).filter(Boolean).map((x) => structuredClone(x))
    }
    return from.map((x, i) => (i < other.length && x?.exercise !== undefined && x.exercise === other[i].exercise ? change(x, other[i]) : structuredClone(x)))
  }
  const record = (v) => v && typeof v === 'object' && !Array.isArray(v)
  // a day, a plan: change its parts. An exercise, set or timer only ever changes as a whole (as in the app)
  if (record(from) && record(other) && ['entries', 'plans', 'log', 'name', 'running', 'steps'].some((k) => k in from || /^\d{4}-/.test(Object.keys(from)[0] ?? ''))) {
    const out = {}
    for (const k of new Set([...Object.keys(from), ...Object.keys(other)])) {
      const value = k in from && k in other ? change(from[k], other[k]) : rnd(2) ? from[k] : other[k]
      if (value !== undefined) out[k] = structuredClone(value)
    }
    return out
  }
  return structuredClone(rnd(2) ? from : other)
}

for (const [name, make, isValid] of [['workouts', workoutDoc, workouts.isValid], ['tracked time', timeDoc, time.isValid]]) {
  test(`${name}: whatever two devices changed, the result is accepted`, () => {
    let checked = 0
    for (let i = 0; checked < 20000 && i < 200000; i++) {
      const base = make()
      const mine = change(base, make())
      const theirs = change(rnd(2) ? base : mine, make())
      if (![base, mine, theirs].every(isValid)) continue // (only real documents)
      checked++
      const out = merge(base, mine, theirs)
      assert.ok(isValid(out), `case ${i}: ${JSON.stringify({ base, mine, theirs, out })}`)
      const [b, m] = trim([base, mine])
      assert.ok(isValid(merge(b, m, theirs)), `case ${i}, from the kept parts: ${JSON.stringify({ base, mine, theirs })}`)
    }
    assert.ok(checked >= 5000, `only ${checked} real cases`)
  })
}
