// opening the database, and changing its shape when a new version needs to: server/upgrade.js and server/db.js
import assert from 'node:assert/strict'
import path from 'node:path'
import { beforeEach, test } from 'node:test'
import { dbFile, ls, query, tempDataDir } from '../helpers.js'
import { close, db, run } from '../../server/db.js'
import { STEPS } from '../../server/upgrade.js'

let DATA
beforeEach(() => {
  close()
  STEPS.length = 1
  DATA = tempDataDir()
})

const version = () => query(dbFile(DATA), 'PRAGMA user_version')[0].user_version
const words = (file = dbFile(DATA)) => query(file, 'SELECT word FROM words').map((r) => r.word)
const first = (db) => db.exec("CREATE TABLE words (word TEXT) STRICT; INSERT INTO words VALUES ('one')")
const append = (word) => (db) => db.prepare('INSERT INTO words VALUES (?)').run(word)
// opens the database as an app with these steps would
const start = (...steps) => {
  close()
  STEPS.splice(1, Infinity, ...steps)
  db()
}
const quietly = (fn) => {
  const log = console.log
  console.log = () => {}
  try {
    fn()
  } finally {
    console.log = log
  }
}

test('a new database is made in a new folder, at the current version, with nothing to keep', () => {
  DATA = path.join(DATA, 'not', 'there', 'yet')
  process.env.HABIT_DATA_DIR = DATA
  db()
  assert.equal(version(), 1)
  assert.deepEqual(ls(DATA), ['habit-tracker.db'])
})

test('opening it again keeps what is in it', () => {
  run("INSERT INTO habits (id, position, name, archived) VALUES ('a', 0, 'A', 0)")
  start()
  assert.equal(query(dbFile(DATA), 'SELECT name FROM habits')[0].name, 'A')
  assert.deepEqual(ls(DATA), ['habit-tracker.db'])
})

test('the steps still needed run in order, once, and the database as it was is kept, without the calendar sign-in', () => {
  run("INSERT INTO calendar_auth (one, refreshToken) VALUES (1, 'SECRET')")
  quietly(() => {
    start(first)
    start(first)
    start(first, append('two'))
  })
  assert.deepEqual(words(), ['one', 'two'])
  assert.equal(version(), 3)
  const backups = path.join(DATA, 'backups')
  const kept = ls(backups)
  assert.deepEqual(kept.map((k) => k.replace(/\d+\.db$/, '')), ['version-1-', 'version-2-'])
  assert.deepEqual(words(path.join(backups, kept[1])), ['one']) // as it was before step three
  for (const k of kept) assert.deepEqual(query(path.join(backups, k), 'SELECT * FROM calendar_auth'), [], k)
  assert.equal(query(dbFile(DATA), 'SELECT refreshToken FROM calendar_auth')[0].refreshToken, 'SECRET')
})

test('if a step fails nothing changes, and it can be run again', () => {
  db()
  const broken = () => {
    throw new Error('broken step')
  }
  assert.throws(() => start(first, broken), /broken step/)
  assert.equal(version(), 1)
  assert.deepEqual(query(dbFile(DATA), "SELECT name FROM sqlite_master WHERE name = 'words'"), [])
  quietly(() => start(first, append('two')))
  assert.deepEqual(words(), ['one', 'two'])
})

test('a database from a newer version is refused, and left alone', () => {
  quietly(() => start(first))
  assert.throws(() => start(), /newer version/)
  assert.equal(version(), 2)
  assert.deepEqual(words(), ['one'])
})
