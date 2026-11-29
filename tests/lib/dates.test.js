// today moves on with the clock
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as dates from '../../src/lib/dates.js'

test('a new day, and a new year, change today for everyone who reads it', () => {
  dates.newDay(new Date(2026, 11, 31, 23, 59))
  assert.deepEqual([dates.todayKey, dates.YEAR, dates.today.getHours()], ['2026-12-31', 2026, 0])
  dates.newDay(new Date(2027, 0, 1, 0, 0, 1))
  assert.deepEqual([dates.todayKey, dates.YEAR, dates.today.getDate()], ['2027-01-01', 2027, 1])
  assert.equal(dates.elapsedDays(2027), 1)
})
