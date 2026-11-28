// habit numbers count from the day tracking started, and the app's combined views of habits and the start day
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { YEAR, iso, today, todayKey } from '../../src/lib/dates.js'
import { startFrom } from '../../src/lib/shame.js'
import { summarize, weekly } from '../../src/lib/stats.js'
import { byDay, habitViews, nextDay } from '../../src/lib/time.js'

test('completion counts only the days since tracking started', () => {
  // started two days ago (or today, in the first days of January) and done every day since
  const jan1 = `${YEAR}-01-01`
  const since = nextDay(todayKey, -2) < jan1 ? todayKey : nextDay(todayKey, -2)
  const days = []
  for (let k = since; k <= todayKey; k = nextDay(k)) days.push(k)
  const habits = [{ id: 'a', name: 'A', days }]
  const m = summarize(habits, YEAR, since)
  assert.equal(m.possible, days.length)
  assert.equal(m.rate, 1)
  // with no start day it counts from January 1, as a whole year does
  const dayOfYear = Math.round((today - new Date(YEAR, 0, 1)) / 86400000) + 1
  assert.equal(summarize(habits, YEAR).possible, dayOfYear)
  // a start in an earlier year changes nothing; one later than the year leaves nothing possible
  assert.equal(summarize(habits, YEAR, `${YEAR - 1}-06-01`).possible, dayOfYear)
  assert.equal(summarize(habits, YEAR - 1, since).possible, 0)
})

test('weeks before the start have no completion rate', () => {
  const rows = weekly([{ id: 'a', set: new Set([todayKey]) }], YEAR, todayKey)
  const counted = rows.filter((r) => r.possible > 0)
  assert.equal(counted.length, 1) // only the week with the start day in it
  assert.deepEqual([counted[0].done, counted[0].possible, counted[0].rate], [1, 1, 1])
  assert.ok(rows.filter((r) => iso(r.to) < todayKey).every((r) => r.rate === null))
})

test('both kinds of habit as the app shows them, and the day tracking started', () => {
  const at = (key, h) => new Date(`${key}T${String(h).padStart(2, '0')}:00`).getTime()
  const timed = [{ id: 't', target: 30, sessions: [{ id: 's', start: at('2026-03-05', 9), end: at('2026-03-05', 10) }] }]
  const check = [{ id: 'c', checks: { '2026-03-04': at('2026-03-04', 8) } }]
  assert.deepEqual(habitViews(timed, check).map((h) => [h.id, h.kind ?? 'timed', h.days]), [['t', 'timed', ['2026-03-05']], ['c', 'check', ['2026-03-04']]])
  const time = byDay(timed[0].sessions.map((s) => ({ ...s, kind: 'habit', ref: 't' })), null, 0)
  assert.equal(startFrom(time, check, {}), '2026-03-04') // the earliest of time, ticks and workout sets
  assert.equal(startFrom(time, check, { '2026-03-01': { entries: [{ sets: [{ weight: 0, reps: 5, done: true }] }] } }), '2026-03-01')
  assert.equal(startFrom(time, [], { '2026-03-01': { entries: [{ sets: [{ weight: 0, reps: 5, done: false }] }] } }), '2026-03-05') // an unticked set isn't a start
  assert.equal(startFrom(new Map(), [], {}), null)
})
