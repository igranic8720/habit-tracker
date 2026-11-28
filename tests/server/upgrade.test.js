// converting data saved by an earlier version: server/upgrade.js
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { ls, tempDataDir } from '../helpers.js'

tempDataDir()
const { upgrade } = await import('../../server/upgrade.js')

const folder = () => {
  const dir = tempDataDir()
  fs.mkdirSync(path.join(dir, 'habits'))
  fs.mkdirSync(path.join(dir, 'calendar'))
  fs.writeFileSync(path.join(dir, 'habits', 'a.json'), 'one')
  fs.writeFileSync(path.join(dir, 'calendar', 'auth.json'), 'secret')
  return dir
}
const text = (...p) => fs.readFileSync(path.join(...p), 'utf8')
const append = (word) => (dir) => {
  const file = path.join(dir, 'habits', 'a.json')
  if (fs.existsSync(file)) fs.writeFileSync(file, `${text(file)} ${word}`)
}

test('with no steps, nothing in the data folder is touched', () => {
  const dir = folder()
  upgrade(dir, [])
  assert.deepEqual(ls(dir), ['calendar', 'habits'])
})

test('the steps still needed run in order, once, and the files as they were are kept', () => {
  const dir = folder()
  upgrade(dir, [append('two')])
  upgrade(dir, [append('two')])
  assert.equal(text(dir, 'habits', 'a.json'), 'one two')
  upgrade(dir, [append('two'), append('three')])
  assert.equal(text(dir, 'habits', 'a.json'), 'one two three')
  assert.deepEqual(JSON.parse(text(dir, 'format.json')), { format: 3 })
  const kept = ls(path.join(dir, 'backups'))
  assert.deepEqual(kept.map((k) => text(dir, 'backups', k, 'habits', 'a.json')), ['one', 'one two'])
  assert.deepEqual(ls(dir), ['backups', 'calendar', 'format.json', 'habits'])
  assert.deepEqual(ls(path.join(dir, 'backups', kept[0])), ['habits']) // (the calendar sign-in is not copied)
  assert.equal(text(dir, 'calendar', 'auth.json'), 'secret')
})

test('a step that fails leaves the data as it was, and can be run again', () => {
  const dir = folder()
  const broken = () => {
    throw new Error('broken step')
  }
  assert.throws(() => upgrade(dir, [append('two'), broken]), /broken step/)
  assert.equal(text(dir, 'habits', 'a.json'), 'one')
  assert.equal(fs.existsSync(path.join(dir, 'format.json')), false)
  upgrade(dir, [append('two'), append('three')])
  assert.equal(text(dir, 'habits', 'a.json'), 'one two three')
})

test('a new, empty data folder is simply marked, and data from a newer version is refused', () => {
  const dir = tempDataDir()
  upgrade(dir, [append('two')])
  assert.deepEqual(ls(dir), ['format.json'])
  assert.throws(() => upgrade(dir, []), /newer version/)
})
