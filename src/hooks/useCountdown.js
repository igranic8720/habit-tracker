import { todayKey } from '../lib/dates.js'
import { adjustRest, finishOn, shownRest, startOn, startRest, stopOn, stopRest } from '../lib/countdown.js'
import { openCount } from '../lib/session.js'
import { useNow } from './useNow.js'

// today's countdowns (lib/countdown.js): what is showing, and what its buttons and a ticked set do. The workout's timer stops
// by itself with the last set.
export function useCountdown(w, time) {
  const session = w.log[todayKey]
  const timing = time?.running?.kind === 'workout'
  const now = useNow(!!session?.rest, 2000)
  const change = (fn, ...args) => w.patchDay(todayKey, (day) => fn(day, ...args))

  return {
    on: session?.on ?? null,
    resting: shownRest(session, now),
    startOn: (i, j) => change(startOn, i, j, Date.now()),
    stopOn: () => change(stopOn),
    finishOn: () => {
      if (!session?.on) return
      const at = Date.now()
      change(finishOn, at)
      if (timing && openCount(finishOn(session, at).entries) === 0) time.stop()
    },
    stopRest: () => change(stopRest),
    adjustRest: (seconds) => change(adjustRest, seconds, Date.now()),
    // a set of exercise i was ticked, with `left` sets still open: its rest begins, or the workout is over
    ticked: (left, i) => {
      if (left > 0) {
        const seconds = session.entries[i]?.rest
        if (seconds) change(startRest, seconds, Date.now())
        return
      }
      if (session.rest) change(stopRest)
      if (timing) time.stop()
    },
  }
}
