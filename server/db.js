// The database: one SQLite file, <data folder>/habit-tracker.db, opened the first time something needs it. Node's own SQLite
// (node:sqlite), so there is nothing to install. Everything here is synchronous: a request checks the version and writes
// without anything else running in between.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { upgrade } from './upgrade.js'

const KEPT = 14 // daily copies
// never copied into a backup: the calendar's sign-in and its cache
const PRIVATE = ['calendar_auth', 'calendar_events']

export const dataDir = () => path.resolve(process.env.HABIT_DATA_DIR ?? 'data')

let open = null // { connection, dir, statements, number }
let opened = 0 // how many times a database has been opened

function connect() {
  if (open) return open
  const dir = dataDir()
  const file = path.join(dir, 'habit-tracker.db')
  fs.mkdirSync(dir, { recursive: true })
  ownerOnly(file) // it holds the calendar sign-in
  const connection = new DatabaseSync(file)
  try {
    // the default rollback journal: at rest the data is the one file. secure_delete: a forgotten sign-in is really gone
    connection.exec('PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON')
    upgrade(connection, {
      keep: (version) => {
        const to = path.join(dir, 'backups', `version-${version}-${Date.now()}.db`)
        snapshot(connection, to)
        return to
      },
    })
  } catch (err) {
    connection.close()
    throw err
  }
  open = { connection, dir, statements: new Map(), number: ++opened }
  return open
}

// create the file if it is missing, readable by this user only
function ownerOnly(file) {
  fs.closeSync(fs.openSync(file, 'a', 0o600))
  try {
    fs.chmodSync(file, 0o600)
  } catch {
    /* someone else's file that we may still write to */
  }
}

export const db = () => connect().connection

export function close() {
  open?.connection.close()
  open = null
}

function statement(sql) {
  const { connection, statements } = connect()
  let s = statements.get(sql)
  if (!s) statements.set(sql, (s = connection.prepare(sql)))
  return s
}
export const all = (sql, ...params) => statement(sql).all(...params)
export const get = (sql, ...params) => statement(sql).get(...params)
export const run = (sql, ...params) => statement(sql).run(...params)

// a mark that stays the same until the database is changed by anything but this connection (another program), or is opened
// again: what was read under the same mark, and not written here since, is still what is stored
export function changeMark() {
  const { data_version: outside } = get('PRAGMA data_version')
  return `${open.number}:${outside}`
}

// every change fn makes, or (if it throws) none of them. Inside another transaction it is simply part of that one
export function transaction(fn) {
  const c = db()
  if (c.isTransaction) return fn()
  c.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    c.exec('COMMIT')
    return result
  } catch (err) {
    if (c.isTransaction) c.exec('ROLLBACK')
    throw err
  }
}

// rows -> Map of that column's value to its rows, in the order given
export function groupBy(rows, column) {
  const map = new Map()
  for (const row of rows) {
    if (!map.has(row[column])) map.set(row[column], [])
    map.get(row[column]).push(row)
  }
  return map
}

// anything of yours saved yet?
export const hasData = () =>
  !!get(`SELECT 1 WHERE EXISTS (SELECT 1 FROM habits) OR EXISTS (SELECT 1 FROM checklist) OR EXISTS (SELECT 1 FROM plans)
    OR EXISTS (SELECT 1 FROM cycles) OR EXISTS (SELECT 1 FROM log_days) OR EXISTS (SELECT 1 FROM tracked_sessions)
    OR EXISTS (SELECT 1 FROM running_timer) OR EXISTS (SELECT 1 FROM deleted)`)

// a whole, consistent copy of the database (without the calendar's sign-in), complete or not there at all
function snapshot(connection, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  const tmp = `${to}.tmp`
  fs.rmSync(tmp, { force: true })
  ownerOnly(tmp)
  connection.prepare('VACUUM INTO ?').run(tmp)
  const copy = new DatabaseSync(tmp)
  try {
    copy.exec('PRAGMA secure_delete = ON')
    const has = copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
    for (const table of PRIVATE) if (has.get(table)) copy.exec(`DELETE FROM ${table}`)
  } finally {
    copy.close()
  }
  fs.renameSync(tmp, to)
}

// call before changing your data: the first change of a day keeps the database as it was before it (so one bad save can never
// erase history) in <data folder>/backups/habit-tracker.YYYY-MM-DD.db, the newest 14 kept
export function dailyBackup() {
  const { connection, dir } = connect()
  const folder = path.join(dir, 'backups')
  const to = path.join(folder, `habit-tracker.${new Date().toISOString().slice(0, 10)}.db`)
  if (fs.existsSync(to) || !hasData()) return
  snapshot(connection, to)
  const daily = fs.readdirSync(folder).filter((f) => /^habit-tracker\.\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort()
  for (const old of daily.slice(0, -KEPT)) fs.rmSync(path.join(folder, old))
}
