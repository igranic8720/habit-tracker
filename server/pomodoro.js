import { get, run } from './db.js'
import { dataApi } from './storage.js'

// The Pomodoro timer on At a glance, synced across devices: the one row of the pomodoro table
//   { focusMins, breakMins, runningSince (ms since 1970, or null while paused / stopped), elapsedMs (time done before the current run) }
// The phase and the time left are worked out from these (src/lib/pomodoro.js), so nothing is saved when focus turns into a break.
const DEFAULT = { focusMins: 25, breakMins: 5, runningSince: null, elapsedMs: 0 }
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi
export const isValid = (d) =>
  d !== null && typeof d === 'object' &&
  int(d.focusMins, 1, 180) && int(d.breakMins, 1, 60) &&
  (d.runningSince === null || int(d.runningSince, 0, 4102444800000)) &&
  int(d.elapsedMs, 0, 365 * 24 * 3600000)

const tidy = (d) => ({ focusMins: d.focusMins, breakMins: d.breakMins, runningSince: d.runningSince, elapsedMs: d.elapsedMs })

function load() {
  const row = get('SELECT * FROM pomodoro')
  return row && isValid(row) ? tidy(row) : DEFAULT
}

const write = (d) => run('INSERT OR REPLACE INTO pomodoro (one, focusMins, breakMins, runningSince, elapsedMs) VALUES (1, ?, ?, ?, ?)', d.focusMins, d.breakMins, d.runningSince, d.elapsedMs)

export const pomodoroStore = { name: 'pomodoro', load, isValid, tidy, write }

// GET /api/pomodoro -> { focusMins, breakMins, runningSince, elapsedMs, version }   POST the same -> saves it (see dataApi)
export const pomodoroApi = dataApi(pomodoroStore)
