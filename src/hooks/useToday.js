import { useEffect, useState } from 'react'
import { newDay, todayKey } from '../lib/dates.js'

// "today" (lib/dates.js) moves on while the app is open: a tab, or the home-screen app on a phone, can stay open past
// midnight, and would otherwise tick yesterday's square. The date is checked every half minute, when the app comes back into
// view, and as a tap or key press begins (so even the first one after midnight counts for the new day). When it has changed,
// the component using this (the app) draws everything again; nothing is reloaded, so it works with the server out of reach.
export function useToday() {
  const [key, setKey] = useState(todayKey)
  useEffect(() => {
    const check = () => {
      newDay()
      setKey(todayKey)
    }
    const t = setInterval(check, 30000)
    const events = [[document, 'visibilitychange'], [window, 'focus'], [window, 'pointerdown'], [window, 'keydown']]
    for (const [on, name] of events) on.addEventListener(name, check, true)
    return () => {
      clearInterval(t)
      for (const [on, name] of events) on.removeEventListener(name, check, true)
    }
  }, [])
  return key
}
