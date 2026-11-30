// What the two habit stores share: a list of items, each with an id, saved in the list's order.
// Used by the habit store (habits) and the checklist store (checklist).
import { isDeepStrictEqual } from 'node:util'
import { run } from './db.js'

export const byDay = (o) => Object.fromEntries(Object.entries(o ?? {}).sort(([a], [b]) => a.localeCompare(b)))

// rows of one item that are a day -> value each
export const dayMap = (rows, column) => Object.fromEntries((rows ?? []).map((r) => [r.date, r[column]]))

// brings the table from before to next, touching only the items that changed. An item gone from the list is copied to the
// deleted table first, never just erased. insert(item) writes one item; the rows that belong to it go when it does
export function writeItems(table, next, before, insert) {
  const old = new Map(before.map((item) => [item.id, item]))
  const keep = new Set(next.map((item) => item.id))
  for (const item of before) {
    if (keep.has(item.id)) continue
    run('INSERT INTO deleted (store, id, deletedAt, data) VALUES (?, ?, ?, ?)', table, item.id, Date.now(), JSON.stringify(item))
    run(`DELETE FROM ${table} WHERE id = ?`, item.id)
  }
  for (const item of next) {
    if (isDeepStrictEqual(item, old.get(item.id))) continue
    run(`DELETE FROM ${table} WHERE id = ?`, item.id)
    insert(item)
  }
}
