PRAGMA user_version = 1;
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
CREATE TABLE deleted (
  n INTEGER PRIMARY KEY,
  store TEXT NOT NULL,
  id TEXT NOT NULL,
  deletedAt INTEGER NOT NULL,
  data TEXT NOT NULL
) STRICT;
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
CREATE TABLE received (
  n INTEGER PRIMARY KEY,
  page TEXT NOT NULL UNIQUE,
  seq INTEGER NOT NULL
) STRICT;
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
INSERT INTO habits (id, position, name, colour, archived, dailyTargetMins) VALUES ('old', 1, 'Put away', 'red', 1, NULL);
INSERT INTO habits (id, position, name, colour, archived, dailyTargetMins) VALUES ('read', 0, 'Read', 'blue', 0, 30);
INSERT INTO habit_sessions (habitId, position, id, started, finished) VALUES ('read', 0, 's1', 1772355600000, 1772359200000);
INSERT INTO habit_notes (habitId, date, note) VALUES ('read', '2026-03-01', 'a note');
INSERT INTO checklist (id, position, name, colour, archived) VALUES ('vit', 0, 'Vitamins', 'yellow', 0);
INSERT INTO checklist_done (habitId, date, doneAt) VALUES ('vit', '2026-03-01', 1772352000000);
INSERT INTO checklist_done (habitId, date, doneAt) VALUES ('vit', '2026-03-02', 1772438400000);
INSERT INTO checklist_notes (habitId, date, note) VALUES ('vit', '2026-03-02', 'late');
INSERT INTO tracked_sessions (id, kind, habitId, what, colour, started, finished) VALUES ('x1', 'other', NULL, 'Admin', 'gray', 1772366400000, 1772370000000);
INSERT INTO running_timer (one, kind, habitId, what, colour, started) VALUES (1, 'habit', 'read', 'Read', 'blue', 1772528400000);
INSERT INTO pomodoro (one, focusMins, breakMins, runningSince, elapsedMs) VALUES (1, 50, 10, 1772528400000, 60000);
INSERT INTO plans (id, position, name, colour) VALUES ('p1', 0, 'Mixed', 'green');
INSERT INTO plan_exercises (planId, position, exercise, doneFor, sets, reps, timeOnSecs, problems, targetGrade, startLb, restSecs) VALUES ('p1', 0, 'Bench press', 'reps', 3, 8, NULL, NULL, NULL, 82.5, 90);
INSERT INTO plan_exercises (planId, position, exercise, doneFor, sets, reps, timeOnSecs, problems, targetGrade, startLb, restSecs) VALUES ('p1', 1, 'Plank', 'time', 2, NULL, 45, NULL, NULL, NULL, 60);
INSERT INTO plan_exercises (planId, position, exercise, doneFor, sets, reps, timeOnSecs, problems, targetGrade, startLb, restSecs) VALUES ('p1', 2, 'Board', 'climb', NULL, NULL, NULL, 4, 'V17', NULL, 180);
INSERT INTO cycles (id, position, name) VALUES ('c1', 0, 'Week');
INSERT INTO cycle_days (cycleId, position, planId) VALUES ('c1', 0, 'p1');
INSERT INTO active_cycle (one, cycleId) VALUES (1, 'c1');
INSERT INTO log_days (date, name, planId, cycleId, cycleDay, note, hasSessions, restStarted, restEnds, timeOnStarted, timeOnEnds, timeOnExercise, timeOnSet) VALUES ('2026-03-01', 'Mixed', 'p1', 'c1', 1, 'ok', 1, 1772384400000, 1772384490000, 1772384400000, 1772384445000, 1, 0);
INSERT INTO log_days (date, name, planId, cycleId, cycleDay, note, hasSessions, restStarted, restEnds, timeOnStarted, timeOnEnds, timeOnExercise, timeOnSet) VALUES ('2026-03-02', 'Workout', NULL, NULL, NULL, NULL, 1, NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO log_exercises (date, position, exercise, restSecs) VALUES ('2026-03-01', 0, 'Bench press', 90);
INSERT INTO log_exercises (date, position, exercise, restSecs) VALUES ('2026-03-01', 1, 'Plank', 60);
INSERT INTO log_exercises (date, position, exercise, restSecs) VALUES ('2026-03-01', 2, 'Board', 180);
INSERT INTO log_exercises (date, position, exercise, restSecs) VALUES ('2026-03-02', 0, 'Row', NULL);
INSERT INTO log_sets (date, exercise, position, lb, reps, timeOnSecs, grade, sent, done) VALUES ('2026-03-01', 0, 0, 82.5, 8, NULL, NULL, NULL, 1);
INSERT INTO log_sets (date, exercise, position, lb, reps, timeOnSecs, grade, sent, done) VALUES ('2026-03-01', 1, 0, 0.0, NULL, 45, NULL, NULL, 0);
INSERT INTO log_sets (date, exercise, position, lb, reps, timeOnSecs, grade, sent, done) VALUES ('2026-03-01', 2, 0, NULL, NULL, NULL, 'V5', 1, 1);
INSERT INTO log_sets (date, exercise, position, lb, reps, timeOnSecs, grade, sent, done) VALUES ('2026-03-02', 0, 0, 40.0, 5, NULL, NULL, NULL, NULL);
INSERT INTO log_sessions (date, position, id, started, finished) VALUES ('2026-03-01', 0, 'w1', 1772384400000, 1772388000000);
INSERT INTO received (n, page, seq) VALUES (1, 'page-a', 3);
INSERT INTO calendar_auth (one, accessToken, refreshToken, expiresAt) VALUES (1, 'access', 'refresh', 1772532000000);
INSERT INTO calendar_events (one, syncedAt, events) VALUES (1, 1772528400000, '[{"id":"e1","title":"Standup","start":1772442000000,"end":1772443800000,"allDay":false}]');
