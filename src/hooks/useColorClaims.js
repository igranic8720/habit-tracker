import { useEffect, useMemo } from 'react'
import { claimColors, habitName } from '../lib/habits.js'

// every habit and plan has its own colour: each picker has everyone else's colours crossed out (claims: colour -> who has it), and
// duplicates (older data, another device) are given free colours. views: every habit as shown; habits: useAllHabits; w: useWorkouts
export function useColorClaims(views, habits, w) {
  const claims = useMemo(
    () => new Map([...views.map((h) => [h.color, `used by the habit “${habitName(h)}”`]), ...w.plans.map((p) => [p.color, `used by the plan “${p.name || 'Untitled'}”`])]),
    [views, w.plans],
  )
  const { stored, checklist, patchTimed, patchCheck } = habits
  const { savePlan } = w
  const ready = habits.status === 'ready' && w.status === 'ready'
  useEffect(() => {
    if (!ready) return
    const all = [...stored, ...checklist]
    const fixed = claimColors(all, w.plans)
    fixed.habits.forEach((h, i) => h !== all[i] && (i < stored.length ? patchTimed : patchCheck)(h.id, { color: h.color }))
    fixed.plans.forEach((p, i) => p !== w.plans[i] && savePlan(p))
  }, [ready, stored, checklist, w.plans, savePlan, patchTimed, patchCheck])
  return claims
}
