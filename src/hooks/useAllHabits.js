import { useCallback } from 'react'
import { toggleCheck } from '../lib/habits.js'
import { todayKey } from '../lib/dates.js'
import { useChecklist } from './useChecklist.js'
import { useHabits } from './useHabits.js'

const RANK = { rejected: 5, error: 4, conflict: 3, saving: 2, saved: 1, idle: 0 }
// the most urgent of several save states (what the header shows)
export const worstSave = (...states) => states.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'idle')

// the two habit stores (timed: /api/habit; checklist: /api/checklist) as one, for the parts of the app that handle both: ready once
// both are, and every change goes to whichever store holds that habit
export function useAllHabits() {
  const timed = useHabits()
  const check = useChecklist()
  const status = timed.status === 'failed' || check.status === 'failed' ? 'failed' : timed.status === 'ready' && check.status === 'ready' ? 'ready' : 'loading'
  const { flush: flushTimed } = timed
  const { flush: flushCheck } = check
  const flush = useCallback(() => Promise.all([flushTimed(), flushCheck()]), [flushTimed, flushCheck])
  const storeOf = (id) => (check.items.some((c) => c.id === id) ? check : timed)
  const own = ({ days: _view, kind: _kind, ...h }) => h // what is saved (done days and the checklist mark are worked out)
  const patch = (id, changes) => storeOf(id).patch(id, changes)
  return {
    stored: timed.habits, // the timed habits as saved
    checklist: check.items,
    status,
    saveState: worstSave(timed.saveState, check.saveState),
    flush,
    change: (id, next) => storeOf(id).change(id, own(next)),
    patch,
    remove: (id) => storeOf(id).remove(id),
    add: timed.add, // (taken: the colours in use)
    addCheck: check.add,
    patchTimed: timed.patch,
    patchCheck: check.patch,
    recordSession: timed.recordSession,
    removeSession: timed.removeSession,
    // today's tick on a checklist habit, and today's note on any habit (an empty one is removed so the file stays tidy)
    toggleToday: (h) => check.patch(h.id, toggleCheck(h, todayKey)),
    noteToday: (h, text) => {
      const { [todayKey]: _old, ...others } = h.notes ?? {}
      patch(h.id, { notes: text.trim() ? { ...others, [todayKey]: text } : others })
    },
  }
}
