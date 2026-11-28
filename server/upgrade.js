// Changes to how data is saved. When a change needs existing files rewritten, add a step to STEPS (then update the examples
// in tests/fixtures/data). data/format.json says which format a data folder is in (no file: format 1). On start the steps it
// still needs run on a copy of the data, which only replaces the real files once every step has worked; the files as they
// were are kept in data/backups/. The calendar folder (a cache and the sign-in) is never touched.
import fs from 'node:fs'
import path from 'node:path'
import { DATA, writeAtomic } from './storage.js'

// STEPS[0] turns format 1 into 2, STEPS[1] turns 2 into 3, and so on. A step is (dir) => {…}: it rewrites the files under
// dir, and must cope with any of them being missing.
export const STEPS = []

const STORES = ['habits', 'checklist', 'time', 'pomodoro', 'workouts']

export function upgrade(dir = DATA, steps = STEPS) {
  const marker = path.join(dir, 'format.json')
  const have = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, 'utf8')).format : 1
  const want = steps.length + 1
  if (!Number.isInteger(have) || have < 1 || have > want) throw new Error(`${marker}: format ${have} is not one this version knows (up to ${want}); run a newer version`)
  if (have === want) return

  const copy = path.join(dir, '.upgrade')
  fs.rmSync(copy, { recursive: true, force: true }) // (left by a run that failed)
  fs.mkdirSync(copy, { recursive: true })
  const stores = STORES.filter((s) => fs.existsSync(path.join(dir, s)))
  for (const s of stores) fs.cpSync(path.join(dir, s), path.join(copy, s), { recursive: true })
  for (const step of steps.slice(have - 1)) step(copy)

  const kept = path.join(dir, 'backups', `format-${have}-${Date.now()}`)
  for (const s of stores) {
    fs.mkdirSync(kept, { recursive: true })
    fs.renameSync(path.join(dir, s), path.join(kept, s))
  }
  for (const s of fs.readdirSync(copy)) fs.renameSync(path.join(copy, s), path.join(dir, s))
  writeAtomic(marker, JSON.stringify({ format: want }) + '\n')
  fs.rmSync(copy, { recursive: true, force: true })
  console.log(`data converted from format ${have} to ${want}; the files as they were are in ${kept}`)
}
