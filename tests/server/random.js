// random workouts and tracked time, for the tests that try many combinations (the same ones every run)
let seed = 11
export const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n
export const pick = (list) => list[rnd(list.length)]
export const some = (list) => list.filter(() => rnd(3))
export const many = (n, make) => Array.from({ length: rnd(n + 1) }, (_, i) => make(i))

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
export const workoutDoc = () => ({
  plans: some(['p1', 'p2']).map((id) => ({ id, name: pick(['a', 'b']), color: pick(['red', 'blue']), exercises: many(2, exercise) })),
  cycles: some(['c1']).map((id) => ({ id, name: 'c', steps: many(3, () => pick(['p1', 'p2'])) })),
  active: pick(['c1', null]),
  log: Object.fromEntries(some(['2026-01-01', '2026-01-02']).map((k) => [k, day()])),
})
const running = () => pick([null, { kind: 'workout', ref: null, label: pick(['a', 'b']), color: 'red', start: rnd(100) }, { kind: 'habit', ref: 'h', label: 'h', color: 'blue', start: rnd(100) }])
export const timeDoc = () => ({ running: running(), sessions: some(['t1', 't2']).map((id) => ({ ...session(id), kind: 'other', ref: null, label: 'x', color: 'gray' })) })

const days = (make) => Object.fromEntries(some(['2026-01-01', '2026-01-02', '2026-01-03']).map((k) => [k, make()]))
// habits in any order, each with some of what a habit can have
const shuffled = (list) => list.map((x) => [rnd(1000), x]).sort(([a], [b]) => a - b).map(([, x]) => x)
const common = (id) => ({ id, name: pick(['a', 'b']), ...(rnd(4) ? { color: pick(['red', 'blue']) } : {}), ...(rnd(3) ? {} : { archived: true }), ...(rnd(2) ? { notes: days(() => pick(['x', 'y', ''])) } : {}) })
export const habitDoc = () => ({
  habits: shuffled(some(['h1', 'h2', 'h3'])).map((id) => ({ ...common(id), ...pick([{}, { target: null }, { target: 1 + rnd(90) }]), ...(rnd(2) ? { sessions: some(['s1', 's2']).map(session) } : {}) })),
})
export const checklistDoc = () => ({ items: shuffled(some(['c1', 'c2', 'c3'])).map((id) => ({ ...common(id), ...(rnd(2) ? { checks: days(() => rnd(1000)) } : {}) })) })
export const pomodoroDoc = () => ({ focusMins: 1 + rnd(180), breakMins: 1 + rnd(60), runningSince: pick([null, rnd(1000)]), elapsedMs: rnd(1000) })
