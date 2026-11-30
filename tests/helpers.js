// shared test helpers: a fresh data folder per test file, a look into its database, and a tiny HTTP server around an API handler
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// the database is opened in HABIT_DATA_DIR when first used, so call this before anything saves or loads
export function tempDataDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'habit-tracker-test-'))
  process.env.HABIT_DATA_DIR = dir
  return dir
}

export async function serve(handler) {
  const server = http.createServer(handler)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  return {
    base,
    get: async (p) => (await fetch(base + p)).json(),
    post: async (p, body) => {
      const r = await fetch(base + p, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })
      return { status: r.status, body: await r.json().catch(() => null) }
    },
    close: () => new Promise((r) => server.close(r)),
  }
}

export const ls = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [])
export const dbFile = (dir) => path.join(dir, 'habit-tracker.db')

// reads what is really stored, over a connection of its own: query(file, sql, ...values) -> rows
export function query(file, sql, ...values) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    return db.prepare(sql).all(...values).map((row) => ({ ...row }))
  } finally {
    db.close()
  }
}

// a whole database as SQL text: its version, tables and rows, in a settled order (it can be run to make the database again)
export function dump(file) {
  const [{ user_version }] = query(file, 'PRAGMA user_version')
  const tables = query(file, "SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY rowid")
  const out = [`PRAGMA user_version = ${user_version};`, ...tables.map((t) => `${t.sql};`)]
  for (const { name } of tables) {
    const columns = query(file, `PRAGMA table_info(${name})`).map((c) => c.name)
    const quoted = columns.map((c, i) => `quote(${c}) AS v${i}`).join(', ')
    for (const row of query(file, `SELECT ${quoted} FROM ${name} ORDER BY ${columns.join(', ')}`)) {
      out.push(`INSERT INTO ${name} (${columns.join(', ')}) VALUES (${Object.values(row).join(', ')});`)
    }
  }
  return out.join('\n') + '\n'
}
