import { isDeepStrictEqual } from 'node:util'
import { all, get, run } from './db.js'
import { ID, dataApi } from './storage.js'

// Time tracking: the tracked_sessions and running_timer tables. The app sends / receives
//   { running: null | { kind, ref, label, color, start }, sessions: [{ id, kind, ref, label, color, start, end }] }
// kind is 'habit' | 'workout' | 'other'; ref is the habit's id (or null); start/end are milliseconds since 1970 (UTC).
// The running timer is saved too, so it keeps counting if you close the app or switch device.
const COLORS = ['red', 'orange', 'yellow', 'blue', 'violet', 'white', 'pink', 'cyan', 'brown', 'magenta', 'sky', 'navy', 'wine', 'peach', 'green', 'lime', 'teal', 'mint', 'olive', 'forest', 'lavender', 'plum', 'slate', 'maroon', 'sand', 'rust', 'steel', 'salmon', 'gray'] // the palette in src/lib/habits.js, plus neutral gray
const KINDS = ['habit', 'workout', 'other']
const MAX_SESSION = 7 * 24 * 3600 * 1000
const MAX_MS = 4102444800000 // year 2100
const ms = (v) => Number.isInteger(v) && v >= 0 && v <= MAX_MS

const validBase = (s) =>
  s && KINDS.includes(s.kind) && (s.ref == null || (typeof s.ref === 'string' && ID.test(s.ref))) &&
  typeof s.label === 'string' && s.label.length >= 1 && s.label.length <= 80 && COLORS.includes(s.color) && ms(s.start)
const validSession = (s) => validBase(s) && typeof s.id === 'string' && ID.test(s.id) && ms(s.end) && s.end >= s.start && s.end - s.start <= MAX_SESSION

export const isValid = (d) =>
  d !== null && typeof d === 'object' &&
  (d.running == null || validBase(d.running)) &&
  Array.isArray(d.sessions) && d.sessions.length <= 50000 && d.sessions.every(validSession) &&
  new Set(d.sessions.map((s) => s.id)).size === d.sessions.length

const timed = (s) => ({ kind: s.kind, ref: s.ref ?? null, label: s.label, color: s.color, start: s.start })
const session = (s) => ({ id: s.id, ...timed(s), end: s.end })
const inOrder = (sessions) => sessions.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))
const tidy = (d) => ({ running: d.running ? timed(d.running) : null, sessions: inOrder(d.sessions.map(session)) })

const fromRow = (r) => ({ kind: r.kind, ref: r.habitId, label: r.what, color: r.colour, start: r.started })
function load() {
  const running = get('SELECT * FROM running_timer')
  return {
    running: running ? fromRow(running) : null,
    sessions: inOrder(all('SELECT * FROM tracked_sessions').map((r) => ({ id: r.id, ...fromRow(r), end: r.finished }))),
  }
}

function write(next, before) {
  if (!isDeepStrictEqual(next.running, before.running)) {
    run('DELETE FROM running_timer')
    const r = next.running
    if (r) run('INSERT INTO running_timer (one, kind, habitId, what, colour, started) VALUES (1, ?, ?, ?, ?, ?)', r.kind, r.ref, r.label, r.color, r.start)
  }
  // only the sessions that changed are touched
  const old = new Map(before.sessions.map((s) => [s.id, s]))
  const keep = new Set(next.sessions.map((s) => s.id))
  for (const s of before.sessions) if (!keep.has(s.id)) run('DELETE FROM tracked_sessions WHERE id = ?', s.id)
  for (const s of next.sessions) {
    if (isDeepStrictEqual(s, old.get(s.id))) continue
    run('INSERT OR REPLACE INTO tracked_sessions (id, kind, habitId, what, colour, started, finished) VALUES (?, ?, ?, ?, ?, ?, ?)', s.id, s.kind, s.ref, s.label, s.color, s.start, s.end)
  }
}

export const timeStore = { name: 'time', load, isValid, tidy, write, backup: true }

// GET /api/time -> { running, sessions, version }   POST the same -> saves it (see dataApi)
export const timeApi = dataApi(timeStore)
