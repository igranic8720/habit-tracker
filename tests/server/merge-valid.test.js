// combining two devices' changes must give something the server takes: random changes to workouts and tracked time
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { merge, trim } from '../../src/lib/merge.js'
import { tempDataDir } from '../helpers.js'

tempDataDir()
const workouts = await import('../../server/workouts.js')
const time = await import('../../server/time.js')

let seed = 11
const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n
const pick = (list) => list[rnd(list.length)]
const some = (list) => list.filter(() => rnd(3))
const many = (n, make) => Array.from({ length: rnd(n + 1) }, (_, i) => make(i))

const names = ['Plank', 'Row']
const exercise = (i) => ({ exercise: names[i], sets: 1 + rnd(3), rest: pick([30, 90]), ...pick([{ reps: 1 + rnd(9) }, { reps: 8, weight: rnd(100) }, { secs: 5 + rnd(60) }, { secs: 30, weight: 5 }, { grade: pick(['V1', 'V5']) }]) })
const set = (kind) => ({ ...(kind === 'climb' ? { grade: pick(['V1', 'V5']), sent: !rnd(2) } : kind === 'hold' ? { weight: rnd(9), reps: 0, secs: 5 + rnd(60) } : { weight: rnd(9), reps: rnd(12) }), done: !rnd(2) })
const entry = (i) => {
  const kind = pick(['climb', 'hold', 'lift'])
  return { exercise: names[i], ...(rnd(2) ? { rest: pick([30, 90]) } : {}), sets: many(2, () => set(kind)) }
}
const session = (id) => ({ id, start: rnd(100), end: 100 + rnd(100) })
const timer = () => ({ start: rnd(100), end: 100 + rnd(100) })
const day = () => ({
  name: pick(['a', 'b']),
  plan: pick(['p1', null]),
  ...(rnd(2) ? { cycle: 'c1', step: rnd(2) } : { cycle: null }),
  entries: many(2, entry),
  ...(rnd(2) ? { note: pick(['x', 'y']) } : {}),
  ...(rnd(2) ? { sessions: some(['s1', 's2']).map(session) } : {}),
  ...(rnd(2) ? { rest: timer() } : {}),
  ...(rnd(2) ? { on: { ...timer(), i: rnd(2), j: rnd(2) } } : {}),
})
const doc = () => ({
  plans: some(['p1', 'p2']).map((id) => ({ id, name: pick(['a', 'b']), color: pick(['red', 'blue']), exercises: many(2, exercise) })),
  cycles: some(['c1']).map((id) => ({ id, name: 'c', steps: many(3, () => pick(['p1', 'p2'])) })),
  active: pick(['c1', null]),
  log: Object.fromEntries(some(['2026-01-01', '2026-01-02']).map((k) => [k, day()])),
})
const running = () => pick([null, { kind: 'workout', ref: null, label: pick(['a', 'b']), color: 'red', start: rnd(100) }, { kind: 'habit', ref: 'h', label: 'h', color: 'blue', start: rnd(100) }])
const tracked = () => ({ running: running(), sessions: some(['t1', 't2']).map((id) => ({ ...session(id), kind: 'other', ref: null, label: 'x', color: 'gray' })) })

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

for (const [name, make, isValid] of [['workouts', doc, workouts.isValid], ['tracked time', tracked, time.isValid]]) {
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
