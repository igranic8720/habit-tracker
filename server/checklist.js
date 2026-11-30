import { all, groupBy, run } from './db.js'
import { byDay, dayMap, writeItems } from './items.js'
import { DATE, ID, dataApi } from './storage.js'

// Checklist habits: ticked off by hand, one day at a time (no timer, no target). Kept apart from the timed habits, in the
// checklist table: { id, name, color, archived?, order, checks: { 'YYYY-MM-DD': ms when it was ticked }, notes }.
// A habit is one kind or the other for good: there is no moving between the two stores.

const ms = (v) => Number.isInteger(v) && v >= 0 && v <= 4102444800000
const validDays = (o, ok) => o !== null && typeof o === 'object' && !Array.isArray(o) && Object.entries(o).every(([k, v]) => DATE.test(k) && ok(v))
export function isValid(items) {
  return (
    Array.isArray(items) &&
    new Set(items.map((h) => h?.id)).size === items.length &&
    items.every(
      (h) =>
        h &&
        typeof h.id === 'string' && ID.test(h.id) &&
        typeof h.name === 'string' && h.name.length <= 60 &&
        (h.color === undefined || (typeof h.color === 'string' && h.color.length <= 20)) &&
        (h.archived === undefined || typeof h.archived === 'boolean') &&
        (h.checks === undefined || (validDays(h.checks, ms) && Object.keys(h.checks).length <= 40000)) &&
        (h.notes === undefined || validDays(h.notes, (v) => typeof v === 'string' && v.length <= 2000)),
    )
  )
}

const tidy = (h, order) => ({
  id: h.id,
  name: h.name,
  ...(h.color === undefined ? {} : { color: h.color }),
  ...(h.archived ? { archived: true } : {}),
  order,
  checks: byDay(h.checks),
  notes: byDay(h.notes),
})

function load() {
  const done = groupBy(all('SELECT * FROM checklist_done ORDER BY habitId, date'), 'habitId')
  const notes = groupBy(all('SELECT * FROM checklist_notes ORDER BY habitId, date'), 'habitId')
  return all('SELECT * FROM checklist ORDER BY position').map((h) => ({
    id: h.id,
    name: h.name,
    ...(h.colour === null ? {} : { color: h.colour }),
    ...(h.archived ? { archived: true } : {}),
    order: h.position,
    checks: dayMap(done.get(h.id), 'doneAt'),
    notes: dayMap(notes.get(h.id), 'note'),
  }))
}

function insert(h) {
  run('INSERT INTO checklist (id, position, name, colour, archived) VALUES (?, ?, ?, ?, ?)', h.id, h.order, h.name, h.color ?? null, h.archived ? 1 : 0)
  for (const [date, at] of Object.entries(h.checks)) run('INSERT INTO checklist_done (habitId, date, doneAt) VALUES (?, ?, ?)', h.id, date, at)
  for (const [date, note] of Object.entries(h.notes)) run('INSERT INTO checklist_notes (habitId, date, note) VALUES (?, ?, ?)', h.id, date, note)
}

export const checklistStore = {
  name: 'checklist',
  load: () => ({ items: load() }),
  isValid: (d) => isValid(d.items),
  tidy: (d) => ({ items: d.items.map(tidy) }),
  write: (next, before) => writeItems('checklist', next.items, before.items, insert),
  backup: true,
}

// GET /api/checklist -> { items, version }   POST /api/checklist { items, version } -> saves them (see dataApi)
export const checklistApi = dataApi(checklistStore)
