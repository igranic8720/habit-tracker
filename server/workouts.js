import { isDeepStrictEqual } from 'node:util'
import { all, get, groupBy, run } from './db.js'
import { DATE, ID, dataApi, validSessions } from './storage.js'

// Workouts live apart from habits:
//   plans    named workout plans:   [{ id, name, color, exercises: [{ exercise, sets, reps | secs (a timed hold) | grade (a climb: sets = problems), weight?, rest (seconds between sets) }] }]
//   cycles   groups of plans:       [{ id, name, steps: [planId, ...] }], and active: the cycle you are on
//   log      what you actually did: { 'YYYY-MM-DD': { name, plan, cycle, step?, entries: [{ exercise, rest?, sets: [{ weight, reps, secs?, done? } or, a climb, { grade, sent, done? }] }], note?, sessions?: [{ id, start, end }], rest?: { start, end }, on?: { start, end, i, j } } }  (rest: the rest timer running now, on: a set's time on running now, so every device shows them)
// Weights are pounds. That is the shape the app sends and receives; the tables use the names on screen instead (Done for,
// Problems, Target grade, Time on, Rest, lb, cycleDay…: see upgrade.js).
const COLORS = ['red', 'orange', 'yellow', 'blue', 'violet', 'white', 'pink', 'cyan', 'brown', 'magenta', 'sky', 'navy', 'wine', 'peach', 'green', 'lime', 'teal', 'mint', 'olive', 'forest', 'lavender', 'plum', 'slate', 'maroon', 'sand', 'rust', 'steel', 'salmon'] // must match COLORS in src/lib/habits.js
const str = (v, max) => typeof v === 'string' && v.length <= max
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi
const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
const id = (v) => typeof v === 'string' && ID.test(v)
const unique = (list) => new Set(list.map((x) => x.id)).size === list.length

const GRADES = Array.from({ length: 18 }, (_, i) => `V${i}`) // V0–V17: must match GRADES in src/lib/workouts.js
const validDone = (s) => s.done === undefined || typeof s.done === 'boolean'
const validClimb = (s) => GRADES.includes(s.grade) && typeof s.sent === 'boolean' && validDone(s) && Object.keys(s).every((k) => ['grade', 'sent', 'done'].includes(k))
const validLift = (s) => num(s.weight, 0, 5000) && int(s.reps, 0, 1000) && (s.secs === undefined || int(s.secs, 0, 3600)) && validDone(s)
const validSet = (s) => s && typeof s === 'object' && (s.grade !== undefined ? validClimb(s) : validLift(s))
const validRest = (r) => r === undefined || int(r, 5, 900)
const validEntries = (entries) =>
  Array.isArray(entries) &&
  entries.length <= 50 &&
  entries.every((e) => e && str(e.exercise, 80) && validRest(e.rest) && Array.isArray(e.sets) && e.sets.length <= 50 && e.sets.every(validSet))
const validPlan = (p) =>
  p && id(p.id) && str(p.name, 60) && (p.color === undefined || COLORS.includes(p.color)) && p.rest === undefined && Array.isArray(p.exercises) && p.exercises.length <= 40 &&
  p.exercises.every(
    (e) =>
      e && str(e.exercise, 80) && int(e.sets, 1, 20) && int(e.rest, 5, 900) &&
      // exactly one of: reps, a hold (secs), a climb's target grade (no weight)
      (e.grade !== undefined
        ? GRADES.includes(e.grade) && e.reps === undefined && e.secs === undefined && e.weight === undefined
        : (e.secs === undefined ? int(e.reps, 1, 100) : int(e.secs, 5, 3600) && e.reps === undefined) && (e.weight === undefined || num(e.weight, 0, 5000))),
  )
const validCycle = (c) => c && id(c.id) && str(c.name, 60) && Array.isArray(c.steps) && c.steps.length <= 30 && c.steps.every(id)
const validLog = (log) =>
  log !== null &&
  typeof log === 'object' &&
  !Array.isArray(log) &&
  Object.entries(log).every(
    ([k, d]) =>
      DATE.test(k) && d && str(d.name, 80) && (d.plan == null || id(d.plan)) && (d.cycle == null || id(d.cycle)) &&
      (d.step === undefined || int(d.step, 0, 100)) && validEntries(d.entries) && (d.note === undefined || str(d.note, 2000)) && (d.sessions === undefined || validSessions(d.sessions, 50)) &&
      (d.rest === undefined || (d.rest && int(d.rest.start, 0, 4102444800000) && int(d.rest.end, d.rest.start, d.rest.start + 3600000))) &&
      // a timed set's time on, running now (like the rest: so every device shows it): which exercise and set
      (d.on === undefined || (d.on && int(d.on.start, 0, 4102444800000) && int(d.on.end, d.on.start, d.on.start + 3600000) && int(d.on.i, 0, 49) && int(d.on.j, 0, 49))),
  )

export const isValid = (d) =>
  d !== null && typeof d === 'object' &&
  Array.isArray(d.plans) && unique(d.plans) && d.plans.every(validPlan) &&
  Array.isArray(d.cycles) && unique(d.cycles) && d.cycles.every(validCycle) &&
  (d.active == null || id(d.active)) &&
  validLog(d.log)

const sortKeys = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))
const opt = (k, v) => (v === undefined || v === null ? {} : { [k]: v })
const flag = (v) => (v === undefined ? null : v ? 1 : 0)

// ---- a save, as load() would give it back (fields the app doesn't have are dropped)
function tidyExercise(e) {
  const base = { exercise: e.exercise, sets: e.sets }
  if (e.grade !== undefined) return { ...base, grade: e.grade, rest: e.rest }
  return { ...base, ...(e.secs !== undefined ? { secs: e.secs } : { reps: e.reps }), ...opt('weight', e.weight), rest: e.rest }
}
function tidySet(s) {
  if (s.grade !== undefined) return { grade: s.grade, sent: s.sent, ...opt('done', s.done) }
  if (s.secs !== undefined) return { weight: s.weight, reps: 0, secs: s.secs, ...opt('done', s.done) }
  return { weight: s.weight, reps: s.reps, ...opt('done', s.done) }
}
const tidyDay = (d) => ({
  name: d.name,
  plan: d.plan ?? null,
  cycle: d.cycle ?? null,
  ...opt('step', d.step),
  entries: d.entries.map((e) => ({ exercise: e.exercise, ...opt('rest', e.rest), sets: e.sets.map(tidySet) })),
  ...opt('note', d.note),
  ...(d.sessions ? { sessions: d.sessions.map((s) => ({ id: s.id, start: s.start, end: s.end })) } : {}),
  ...(d.rest ? { rest: { start: d.rest.start, end: d.rest.end } } : {}),
  ...(d.on ? { on: { start: d.on.start, end: d.on.end, i: d.on.i, j: d.on.j } } : {}),
})
const tidy = (d) => ({
  plans: d.plans.map((p) => ({ id: p.id, name: p.name, ...opt('color', p.color), exercises: p.exercises.map(tidyExercise) })),
  cycles: d.cycles.map((c) => ({ id: c.id, name: c.name, steps: [...c.steps] })),
  active: d.active ?? null,
  log: Object.fromEntries(Object.entries(sortKeys(d.log)).map(([date, day]) => [date, tidyDay(day)])),
})

// ---- reading
function loadPlans() {
  const exercises = groupBy(all('SELECT * FROM plan_exercises ORDER BY planId, position'), 'planId')
  return all('SELECT * FROM plans ORDER BY position').map((p) => ({
    id: p.id,
    name: p.name,
    ...opt('color', p.colour),
    exercises: (exercises.get(p.id) ?? []).map((e) => {
      if (e.doneFor === 'climb') return { exercise: e.exercise, sets: e.problems, grade: e.targetGrade, rest: e.restSecs }
      const what = e.doneFor === 'time' ? { secs: e.timeOnSecs } : { reps: e.reps }
      return { exercise: e.exercise, sets: e.sets, ...what, ...opt('weight', e.startLb), rest: e.restSecs }
    }),
  }))
}

function loadCycles() {
  const days = groupBy(all('SELECT * FROM cycle_days ORDER BY cycleId, position'), 'cycleId')
  return all('SELECT * FROM cycles ORDER BY position').map((c) => ({ id: c.id, name: c.name, steps: (days.get(c.id) ?? []).map((d) => d.planId) }))
}

function setFromRow(r) {
  const done = r.done === null ? {} : { done: !!r.done }
  if (r.grade !== null) return { grade: r.grade, sent: !!r.sent, ...done }
  if (r.timeOnSecs !== null) return { weight: r.lb, reps: 0, secs: r.timeOnSecs, ...done }
  return { weight: r.lb, reps: r.reps, ...done }
}

function loadLog() {
  const exercises = groupBy(all('SELECT * FROM log_exercises ORDER BY date, position'), 'date')
  const sets = groupBy(all('SELECT * FROM log_sets ORDER BY date, exercise, position'), 'date')
  const sessions = groupBy(all('SELECT * FROM log_sessions ORDER BY date, position'), 'date')
  return Object.fromEntries(
    all('SELECT * FROM log_days ORDER BY date').map((d) => {
      const mine = groupBy(sets.get(d.date) ?? [], 'exercise')
      return [d.date, {
        name: d.name,
        plan: d.planId,
        cycle: d.cycleId,
        ...(d.cycleDay === null ? {} : { step: d.cycleDay - 1 }),
        entries: (exercises.get(d.date) ?? []).map((e) => ({ exercise: e.exercise, ...opt('rest', e.restSecs), sets: (mine.get(e.position) ?? []).map(setFromRow) })),
        ...opt('note', d.note),
        ...(d.hasSessions ? { sessions: (sessions.get(d.date) ?? []).map((s) => ({ id: s.id, start: s.started, end: s.finished })) } : {}),
        ...(d.restStarted === null ? {} : { rest: { start: d.restStarted, end: d.restEnds } }),
        ...(d.timeOnStarted === null ? {} : { on: { start: d.timeOnStarted, end: d.timeOnEnds, i: d.timeOnExercise, j: d.timeOnSet } }),
      }]
    }),
  )
}

const load = () => ({ plans: loadPlans(), cycles: loadCycles(), active: get('SELECT cycleId FROM active_cycle')?.cycleId ?? null, log: loadLog() })

// ---- writing
function insertPlan(p, position) {
  run('INSERT INTO plans (id, position, name, colour) VALUES (?, ?, ?, ?)', p.id, position, p.name, p.color ?? null)
  p.exercises.forEach((e, i) => {
    const climb = e.grade !== undefined
    run(
      'INSERT INTO plan_exercises (planId, position, exercise, doneFor, sets, reps, timeOnSecs, problems, targetGrade, startLb, restSecs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      p.id, i, e.exercise, climb ? 'climb' : e.secs !== undefined ? 'time' : 'reps',
      climb ? null : e.sets, e.reps ?? null, e.secs ?? null, climb ? e.sets : null, e.grade ?? null, e.weight ?? null, e.rest,
    )
  })
}

function insertCycle(c, position) {
  run('INSERT INTO cycles (id, position, name) VALUES (?, ?, ?)', c.id, position, c.name)
  c.steps.forEach((planId, i) => run('INSERT INTO cycle_days (cycleId, position, planId) VALUES (?, ?, ?)', c.id, i, planId))
}

function insertDay(date, d) {
  run(
    'INSERT INTO log_days (date, name, planId, cycleId, cycleDay, note, hasSessions, restStarted, restEnds, timeOnStarted, timeOnEnds, timeOnExercise, timeOnSet) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    date, d.name, d.plan, d.cycle, d.step === undefined ? null : d.step + 1, d.note ?? null, d.sessions ? 1 : 0,
    d.rest?.start ?? null, d.rest?.end ?? null, d.on?.start ?? null, d.on?.end ?? null, d.on?.i ?? null, d.on?.j ?? null,
  )
  d.entries.forEach((e, i) => {
    run('INSERT INTO log_exercises (date, position, exercise, restSecs) VALUES (?, ?, ?, ?)', date, i, e.exercise, e.rest ?? null)
    e.sets.forEach((s, j) =>
      run(
        'INSERT INTO log_sets (date, exercise, position, lb, reps, timeOnSecs, grade, sent, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        date, i, j, s.weight ?? null, s.secs === undefined ? (s.reps ?? null) : null, s.secs ?? null, s.grade ?? null, flag(s.sent), flag(s.done),
      ),
    )
  })
  ;(d.sessions ?? []).forEach((s, i) => run('INSERT INTO log_sessions (date, position, id, started, finished) VALUES (?, ?, ?, ?, ?)', date, i, s.id, s.start, s.end))
}

// plans and cycles are small: rewritten whole when they change. The log grows for years: only the days that changed
function write(next, before) {
  if (!isDeepStrictEqual(next.plans, before.plans)) {
    run('DELETE FROM plans')
    next.plans.forEach(insertPlan)
  }
  if (!isDeepStrictEqual(next.cycles, before.cycles)) {
    run('DELETE FROM cycles')
    next.cycles.forEach(insertCycle)
  }
  if (next.active !== before.active) {
    run('DELETE FROM active_cycle')
    if (next.active !== null) run('INSERT INTO active_cycle (one, cycleId) VALUES (1, ?)', next.active)
  }
  for (const date of Object.keys(before.log)) if (!Object.hasOwn(next.log, date)) run('DELETE FROM log_days WHERE date = ?', date)
  for (const [date, day] of Object.entries(next.log)) {
    if (isDeepStrictEqual(day, before.log[date])) continue
    run('DELETE FROM log_days WHERE date = ?', date)
    insertDay(date, day)
  }
}

export const workoutStore = { name: 'workouts', load, isValid, tidy, write, backup: true }

// GET /api/workouts -> { plans, cycles, active, log, version }   POST the same -> saves them (see dataApi)
export const workoutApi = dataApi(workoutStore)
