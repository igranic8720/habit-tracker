// The shape of the database, and changes to it. The columns use the names you see in the app (Daily target, Done for,
// Problems, Target grade, Time on, Rest, lb, Started / Finished…). Times stay plain numbers, with their unit in the name where
// it isn't a timestamp: dailyTargetMins, restSecs, timeOnSecs; started / finished / doneAt are milliseconds since 1970.
// position keeps a list in its order.
//
// To change the shape, add a step to STEPS (never edit an earlier one), then update tests/fixtures/database.sql. The
// database remembers how many steps it has had (PRAGMA user_version). When it is opened the ones it still needs run in one
// transaction, so they all happen or none do, after a copy of it as it was is kept in <data folder>/backups/.

const SCHEMA = `
-- timed habits, their tracked time and notes
CREATE TABLE habits (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  colour TEXT,
  archived INTEGER NOT NULL,
  dailyTargetMins INTEGER
) STRICT;
CREATE TABLE habit_sessions (
  habitId TEXT NOT NULL REFERENCES habits (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  id TEXT NOT NULL,
  started INTEGER NOT NULL,
  finished INTEGER NOT NULL,
  PRIMARY KEY (habitId, position)
) STRICT;
CREATE TABLE habit_notes (
  habitId TEXT NOT NULL REFERENCES habits (id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  note TEXT NOT NULL,
  PRIMARY KEY (habitId, date)
) STRICT;

-- checklist habits: ticked off by hand
CREATE TABLE checklist (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  colour TEXT,
  archived INTEGER NOT NULL
) STRICT;
CREATE TABLE checklist_done (
  habitId TEXT NOT NULL REFERENCES checklist (id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  doneAt INTEGER NOT NULL,
  PRIMARY KEY (habitId, date)
) STRICT;
CREATE TABLE checklist_notes (
  habitId TEXT NOT NULL REFERENCES checklist (id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  note TEXT NOT NULL,
  PRIMARY KEY (habitId, date)
) STRICT;

-- habits and checklist habits you deleted, as they were (data: JSON). Nothing is ever removed from here
CREATE TABLE deleted (
  n INTEGER PRIMARY KEY,
  store TEXT NOT NULL,
  id TEXT NOT NULL,
  deletedAt INTEGER NOT NULL,
  data TEXT NOT NULL
) STRICT;

-- time tracking: loose sessions, and the timer running now (at most one)
CREATE TABLE tracked_sessions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  habitId TEXT,
  what TEXT NOT NULL,
  colour TEXT NOT NULL,
  started INTEGER NOT NULL,
  finished INTEGER NOT NULL
) STRICT;
CREATE TABLE running_timer (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  kind TEXT NOT NULL,
  habitId TEXT,
  what TEXT NOT NULL,
  colour TEXT NOT NULL,
  started INTEGER NOT NULL
) STRICT;

CREATE TABLE pomodoro (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  focusMins INTEGER NOT NULL,
  breakMins INTEGER NOT NULL,
  runningSince INTEGER,
  elapsedMs INTEGER NOT NULL
) STRICT;

-- workout plans. doneFor 'reps': sets + reps; 'time': sets + timeOnSecs; 'climb': problems + targetGrade
CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  colour TEXT
) STRICT;
CREATE TABLE plan_exercises (
  planId TEXT NOT NULL REFERENCES plans (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  exercise TEXT NOT NULL,
  doneFor TEXT NOT NULL CHECK (doneFor IN ('reps', 'time', 'climb')),
  sets INTEGER,
  reps INTEGER,
  timeOnSecs INTEGER,
  problems INTEGER,
  targetGrade TEXT,
  startLb REAL,
  restSecs INTEGER NOT NULL,
  PRIMARY KEY (planId, position)
) STRICT;

-- cycles: plans in turn. A day may name a plan that has since been deleted
CREATE TABLE cycles (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  name TEXT NOT NULL
) STRICT;
CREATE TABLE cycle_days (
  cycleId TEXT NOT NULL REFERENCES cycles (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  planId TEXT NOT NULL,
  PRIMARY KEY (cycleId, position)
) STRICT;
CREATE TABLE active_cycle (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  cycleId TEXT NOT NULL
) STRICT;

-- the training log: what you actually did. cycleDay: 1 = the cycle's first day. rest… and timeOn…: the rest timer and the
-- time on running now (timeOnExercise / timeOnSet say which exercise and set, counting from 0). hasSessions: the day carries
-- a list of tracked time, even an empty one
CREATE TABLE log_days (
  date TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  planId TEXT,
  cycleId TEXT,
  cycleDay INTEGER,
  note TEXT,
  hasSessions INTEGER NOT NULL,
  restStarted INTEGER,
  restEnds INTEGER,
  timeOnStarted INTEGER,
  timeOnEnds INTEGER,
  timeOnExercise INTEGER,
  timeOnSet INTEGER
) STRICT;
CREATE TABLE log_exercises (
  date TEXT NOT NULL REFERENCES log_days (date) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  exercise TEXT NOT NULL,
  restSecs INTEGER,
  PRIMARY KEY (date, position)
) STRICT;
-- a set is lb + reps, or lb + timeOnSecs, or (a climb) grade + sent. done is empty on sets from before sets were ticked
CREATE TABLE log_sets (
  date TEXT NOT NULL,
  exercise INTEGER NOT NULL,
  position INTEGER NOT NULL,
  lb REAL,
  reps INTEGER,
  timeOnSecs INTEGER,
  grade TEXT,
  sent INTEGER,
  done INTEGER,
  PRIMARY KEY (date, exercise, position),
  FOREIGN KEY (date, exercise) REFERENCES log_exercises (date, position) ON DELETE CASCADE
) STRICT;
CREATE TABLE log_sessions (
  date TEXT NOT NULL REFERENCES log_days (date) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  id TEXT NOT NULL,
  started INTEGER NOT NULL,
  finished INTEGER NOT NULL,
  PRIMARY KEY (date, position)
) STRICT;

-- which saves have arrived: the latest taken from each open copy of the app, oldest first (see received.js)
CREATE TABLE received (
  n INTEGER PRIMARY KEY,
  page TEXT NOT NULL UNIQUE,
  seq INTEGER NOT NULL
) STRICT;

-- the Microsoft calendar: the sign-in (treat it like a password) and a cache of events (events: JSON)
CREATE TABLE calendar_auth (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  accessToken TEXT,
  refreshToken TEXT,
  expiresAt INTEGER
) STRICT;
CREATE TABLE calendar_events (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  syncedAt INTEGER,
  events TEXT NOT NULL
) STRICT;
`

// STEPS[0] creates version 1, STEPS[1] turns 1 into 2, and so on. A step is (connection) => {…}
export const STEPS = [(db) => db.exec(SCHEMA)]

// keep(version) copies the database somewhere safe before it is changed, and returns where
export function upgrade(db, { steps = STEPS, keep } = {}) {
  const have = db.prepare('PRAGMA user_version').get().user_version
  const want = steps.length
  if (have < 0 || have > want) throw new Error(`the database is version ${have}, which this version of the app doesn't know (up to ${want}); run a newer version`)
  if (have === want) return
  const kept = have > 0 ? keep?.(have) : undefined
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const step of steps.slice(have)) step(db)
    db.exec(`PRAGMA user_version = ${want}`)
    db.exec('COMMIT')
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw err
  }
  if (have > 0) console.log(`database converted from version ${have} to ${want}${kept ? `; as it was: ${kept}` : ''}`)
}
