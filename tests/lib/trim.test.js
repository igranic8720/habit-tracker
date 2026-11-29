// what the device keeps of unsaved changes: only where the versions differ, and merging from that gives the same result
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { merge, trim } from '../../src/lib/merge.js'

// a year of training, four workouts a week
const year = () => {
  const log = {}
  for (let i = 0; i < 208; i++) {
    const key = new Date(Date.UTC(2027, 0, 1 + Math.floor((i * 7) / 4))).toISOString().slice(0, 10)
    log[key] = { name: 'Push', plan: 'p', cycle: null, entries: [{ exercise: 'Bench', rest: 90, sets: [{ weight: 135, reps: 8, done: true }] }], sessions: [{ id: `s${i}`, start: 1, end: 2 }] }
  }
  return { plans: [{ id: 'p', name: 'Push', exercises: [] }], cycles: [], active: null, log }
}

test('one change to a year of workouts keeps just that day, however much else there is', () => {
  const base = year()
  const mine = structuredClone(base)
  mine.log['2027-01-01'].note = 'good'
  const [b, m, s] = trim([base, mine, mine])
  assert.deepEqual(m, { log: { '2027-01-01': { note: 'good' } } })
  assert.ok(JSON.stringify([b, m, s]).length < 300)
  assert.deepEqual(merge(b, m, base), mine)
})

test('what was added or removed is kept whole, so it can still be told apart', () => {
  const H = (id) => ({ id, name: id, notes: {} })
  const [b, m] = trim([[H('a'), H('gone')], [H('a'), H('new')]])
  assert.deepEqual([b, m], [[H('gone')], [H('new')]])
  assert.deepEqual(merge(b, m, [H('a'), H('gone'), H('theirs')]), [H('a'), H('theirs'), H('new')])
})

// random documents, changed at random on both sides: merging from the trimmed copies must come out as from the whole ones
test('trimmed and whole copies merge the same', () => {
  let seed = 7
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n
  const pick = (list) => list[rnd(list.length)]
  const sets = () => Array.from({ length: 1 + rnd(2) }, () => ({ reps: rnd(3), done: !rnd(2) }))
  const day = () => ({
    name: pick(['a', 'b']),
    entries: Array.from({ length: rnd(3) }, (_, i) => ({ exercise: `e${i}`, sets: sets() })),
    ...(rnd(2) ? { note: pick(['x', 'y']) } : {}),
    ...(rnd(2) ? { rest: { start: rnd(2), end: rnd(3) } } : {}),
    ...(rnd(2) ? { sessions: [{ id: pick(['s1', 's2']), start: rnd(2) }] } : {}),
  })
  const habit = (id) => ({ id, name: pick(['a', 'b']), notes: rnd(2) ? { mon: pick(['x', 'y']) } : {}, ...(rnd(2) ? { checks: { tue: rnd(2) } } : {}), ...(rnd(2) ? { sessions: [{ id: pick(['s1', 's2']), start: rnd(2) }] } : {}) })
  const doc = () => ({
    habits: ['h1', 'h2', 'h3'].filter(() => rnd(3)).map(habit),
    log: Object.fromEntries(['mon', 'tue'].filter(() => rnd(2)).map((k) => [k, day()])),
    running: rnd(2) ? { label: pick(['a', 'b']), start: rnd(2) } : null,
    steps: Array.from({ length: rnd(3) }, () => pick(['p', 'q'])),
  })
  // some parts as they were, some replaced
  const change = (from) => {
    const next = doc()
    const out = {}
    for (const k of Object.keys(from)) {
      if (k === 'log') out.log = Object.fromEntries(['mon', 'tue'].map((d) => [d, rnd(3) ? from.log[d] : next.log[d]]).filter(([, v]) => v))
      else if (k === 'habits') out.habits = ['h1', 'h2', 'h3'].map((id) => (rnd(3) ? from.habits : next.habits).find((h) => h.id === id)).filter(Boolean)
      else out[k] = rnd(3) ? from[k] : next[k]
    }
    return structuredClone(out)
  }
  const tidy = (d) => ({ ...d, habits: [...d.habits].sort((a, b) => a.id.localeCompare(b.id)) }) // (the order habits come in isn't the point)
  for (let i = 0; i < 20000; i++) {
    const base = doc()
    const sent = change(base)
    const mine = change(sent)
    const theirs = change(rnd(2) ? base : sent)
    const slim = trim([base, mine, sent])
    for (const [which, whole] of [[0, base], [2, sent]]) {
      let a = 0
      let b = 0
      const full = merge(whole, mine, theirs, { clash: () => a++ })
      const cut = merge(slim[which], slim[1], theirs, { clash: () => b++ })
      assert.deepStrictEqual(tidy(cut), tidy(full), `case ${i}: ${JSON.stringify({ whole, mine, theirs })}`)
      assert.equal(!!b, !!a, `case ${i} clash`)
    }
  }
})
