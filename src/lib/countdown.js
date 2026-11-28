// the training log's countdowns, kept with today's workout so every device shows the same one, one at a time:
//   day.on:   a timed set's time on, { start, end, i, j } (exercise i, set j)
//   day.rest: the rest after a ticked set, { start, end }
// Each function takes the day and returns the day to save.
import { openCount } from './session.js'

const LINGER = 8000 // "rest over" stays this long
const MAX_REST = 3600000

const resting = (seconds, now) => (seconds ? { rest: { start: now, end: now + seconds * 1000 } } : {})

// the rest still to show: running, or only just over
export const shownRest = (day, now) => (day?.rest && now < day.rest.end + LINGER ? day.rest : null)

// a rest of that many seconds begins, ending any time on (an exercise with no rest: only the time on ends)
export function startRest(day, seconds, now) {
  const { on: _on, ...others } = day
  return { ...others, ...resting(seconds, now) }
}

export function stopRest(day) {
  const { rest: _rest, ...others } = day
  return others
}

// longer or shorter by that many seconds: never ending in the past, never over an hour from its start
export function adjustRest(day, seconds, now) {
  if (!day.rest) return day
  const end = Math.min(day.rest.start + MAX_REST, Math.max(now, day.rest.end + seconds * 1000))
  return { ...day, rest: { ...day.rest, end } }
}

// the time on of set j of exercise i begins, ending any rest (a set that isn't timed: nothing changes)
export function startOn(day, i, j, now) {
  const secs = day.entries[i]?.sets[j]?.secs
  if (!secs) return day
  return { ...stopRest(day), on: { start: now, end: now + secs * 1000, i, j } }
}

export function stopOn(day) {
  const { on: _on, ...others } = day
  return others
}

// the time on ran out: its set is ticked and, unless that was the last one, the exercise's rest begins
export function finishOn(day, now) {
  if (!day.on) return day // (another device finished it first)
  const { i, j } = day.on
  const entries = day.entries.map((e, x) => (x !== i ? e : { ...e, sets: e.sets.map((s, y) => (y === j ? { ...s, done: true } : s)) }))
  return { ...stopRest(stopOn(day)), entries, ...resting(openCount(entries) > 0 ? entries[i]?.rest : 0, now) }
}
