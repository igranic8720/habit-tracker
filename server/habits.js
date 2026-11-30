import { all, groupBy, run } from './db.js'
import { byDay, dayMap, writeItems } from './items.js'
import { DATE, ID, dataApi, validSessions } from './storage.js'

// Timed habits (the habits table), each with its tracked time (sessions: [{ id, start, end }]), notes and daily target in
// minutes. The days it is done are not stored: the app works them out from its time and target (any `days` sent is dropped).
// Checklist habits are a store of their own (checklist.js); one sent here with kind: 'check' is refused.
function isValid(habits) {
  return (
    Array.isArray(habits) &&
    new Set(habits.map((h) => h?.id)).size === habits.length &&
    habits.every(
      (h) =>
        h &&
        typeof h.id === 'string' && ID.test(h.id) &&
        typeof h.name === 'string' && h.name.length <= 60 &&
        (h.color === undefined || (typeof h.color === 'string' && h.color.length <= 20)) &&
        (h.archived === undefined || typeof h.archived === 'boolean') &&
        (h.notes === undefined ||
          (h.notes !== null &&
            typeof h.notes === 'object' &&
            Object.entries(h.notes).every(([k, v]) => DATE.test(k) && typeof v === 'string' && v.length <= 2000))) &&
        (h.target === undefined || h.target === null || (Number.isInteger(h.target) && h.target > 0 && h.target <= 1440)) &&
        (h.kind === undefined || h.kind === 'timed') &&
        (h.sessions === undefined || validSessions(h.sessions, 5000)) &&
        (h.days === undefined || (Array.isArray(h.days) && h.days.length <= 40000 && h.days.every((d) => DATE.test(d)))),
    )
  )
}

const tidy = (h, order) => ({
  id: h.id,
  name: h.name,
  ...(h.color === undefined ? {} : { color: h.color }),
  ...(h.archived ? { archived: true } : {}),
  order,
  target: h.target ?? null,
  ...(h.sessions?.length ? { sessions: h.sessions.map((s) => ({ id: s.id, start: s.start, end: s.end })).sort((a, b) => a.start - b.start) } : {}),
  notes: byDay(h.notes),
})

function load() {
  const sessions = groupBy(all('SELECT * FROM habit_sessions ORDER BY habitId, position'), 'habitId')
  const notes = groupBy(all('SELECT * FROM habit_notes ORDER BY habitId, date'), 'habitId')
  return all('SELECT * FROM habits ORDER BY position').map((h) => ({
    id: h.id,
    name: h.name,
    ...(h.colour === null ? {} : { color: h.colour }),
    ...(h.archived ? { archived: true } : {}),
    order: h.position,
    target: h.dailyTargetMins,
    ...(sessions.has(h.id) ? { sessions: sessions.get(h.id).map((s) => ({ id: s.id, start: s.started, end: s.finished })) } : {}),
    notes: dayMap(notes.get(h.id), 'note'),
  }))
}

function insert(h) {
  run('INSERT INTO habits (id, position, name, colour, archived, dailyTargetMins) VALUES (?, ?, ?, ?, ?, ?)', h.id, h.order, h.name, h.color ?? null, h.archived ? 1 : 0, h.target)
  ;(h.sessions ?? []).forEach((s, i) => run('INSERT INTO habit_sessions (habitId, position, id, started, finished) VALUES (?, ?, ?, ?, ?)', h.id, i, s.id, s.start, s.end))
  for (const [date, note] of Object.entries(h.notes)) run('INSERT INTO habit_notes (habitId, date, note) VALUES (?, ?, ?)', h.id, date, note)
}

export const habitStore = {
  name: 'habit',
  load: () => ({ habits: load() }),
  isValid: (d) => isValid(d.habits),
  tidy: (d) => ({ habits: d.habits.map(tidy) }),
  write: (next, before) => writeItems('habits', next.habits, before.habits, insert),
  backup: true,
}

// GET /api/habit -> { habits, version }   POST /api/habit { habits, version } -> saves them (see dataApi)
export const habitApi = dataApi(habitStore)
