// saving to the database loses nothing: one random document after another, each written over the last (so things are added,
// changed, moved and removed), and each read back exactly as the app would send it
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tempDataDir } from '../helpers.js'
import { checklistStore } from '../../server/checklist.js'
import { transaction } from '../../server/db.js'
import { habitStore } from '../../server/habits.js'
import { pomodoroStore } from '../../server/pomodoro.js'
import { timeStore } from '../../server/time.js'
import { workoutStore } from '../../server/workouts.js'
import { checklistDoc, habitDoc, pomodoroDoc, timeDoc, workoutDoc } from './random.js'

tempDataDir()

const STORES = [
  [habitStore, habitDoc],
  [checklistStore, checklistDoc],
  [timeStore, timeDoc],
  [pomodoroStore, pomodoroDoc],
  [workoutStore, workoutDoc],
]

for (const [{ name, load, isValid, tidy, write }, make] of STORES) {
  test(`${name}: every save reads back unchanged`, () => {
    let checked = 0
    for (let i = 0; checked < 1000 && i < 20000; i++) {
      const doc = make()
      if (!isValid(doc)) continue // (only real documents)
      checked++
      const next = tidy(doc)
      transaction(() => write(next, load()))
      const back = load()
      assert.deepStrictEqual(back, next, `case ${i}: ${JSON.stringify(doc)}`)
      // key order too: the version of what was saved must be the version of what is read back after a restart
      assert.equal(JSON.stringify(back), JSON.stringify(next), `case ${i}: ${JSON.stringify(doc)}`)
      assert.deepStrictEqual(tidy(back), back, `case ${i}: saving what was read changes nothing`)
    }
    assert.equal(checked, 1000)
  })
}
