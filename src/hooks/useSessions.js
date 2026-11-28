import { useEffect, useMemo } from 'react'
import { newId } from '../lib/habits.js'
import { byDay, collect, dayKeyOf } from '../lib/time.js'
import { useNow } from './useNow.js'

// tracked time, wherever it is kept: with its timed habit, with its workout day, or loose in the time store. habits: useAllHabits;
// w: useWorkouts; t: useTime. Returns the time split by day, the clock it was worked out at, and `time`: the timer and the list as
// the pages use them (stopping or adding files the session in the right place; removing takes it from where it is).
export function useSessions(habits, w, t) {
  const { stored, recordSession, removeSession: removeHabitSession } = habits
  const now = useNow(!!t.running, 30000) // with a timer running, refreshed every 30 s so the totals keep up
  const sessions = useMemo(() => collect(stored, w.log, w.plans, t.sessions), [stored, w.log, w.plans, t.sessions])
  const timeByDay = useMemo(() => byDay(sessions, t.running, now), [sessions, t.running, now])

  // file a finished session with the timed habit or the workout it belongs to; anything else stays in the time store (checklist
  // habits are never timed: time naming one stays loose rather than being lost)
  const place = (s) => {
    const piece = { id: s.id ?? newId(), start: s.start, end: s.end }
    if (s.kind === 'habit' && stored.some((h) => h.id === s.ref)) recordSession(s.ref, piece)
    else if (s.kind === 'workout' && w.log[dayKeyOf(s.start)]) w.addSession(dayKeyOf(s.start), piece)
    else t.add({ ...s, ...piece })
  }
  const time = {
    ...t,
    stop: () => {
      const s = t.finish()
      if (s) place(s)
      return s
    },
    add: (s) => place(s),
    remove: (s) => {
      if (s.src.type === 'habit') removeHabitSession(s.src.id, s.id)
      else if (s.src.type === 'workout') w.removeSession(s.src.day, s.id)
      else t.remove(s.id)
    },
  }

  // loose time whose habit / workout day exists moves there (once; the same id is never counted twice)
  const ready = habits.status === 'ready' && w.status === 'ready' && t.status === 'ready'
  const { removeMany } = t
  const { addSession } = w
  useEffect(() => {
    if (!ready) return
    const moved = []
    for (const s of t.sessions) {
      const piece = { id: s.id, start: s.start, end: s.end }
      if (s.kind === 'habit' && stored.some((h) => h.id === s.ref)) recordSession(s.ref, piece)
      else if (s.kind === 'workout' && w.log[dayKeyOf(s.start)]) addSession(dayKeyOf(s.start), piece)
      else continue
      moved.push(s.id)
    }
    if (moved.length) removeMany(moved)
  }, [ready, t.sessions, stored, w.log, recordSession, addSession, removeMany])

  return { timeByDay, now, time }
}
