import { elapsedDays, getYear, iso, todayKey } from './dates.js'
import { habitName } from './habits.js'
import { currentStreak, longestStreak } from './streaks.js'

// headline numbers for the active habits in one year, counted from the day tracking started (since) when that is later than Jan 1
export function summarize(habits, year, since = null) {
  const list = habits.map((h) => ({ ...h, set: new Set(h.days) }))
  const N = list.length
  const inYear = (h) => h.days.filter((k) => k.startsWith(`${year}-`))
  const doneInYear = list.reduce((n, h) => n + inYear(h).length, 0)
  const from = since && since > `${year}-01-01` ? since : null
  const skipped = from ? Math.min(elapsedDays(year), Math.round((new Date(`${from}T12:00`) - new Date(year, 0, 1, 12)) / 86400000)) : 0
  const possible = N * Math.max(0, elapsedDays(year) - skipped)
  const top = (items) => items.reduce((a, b) => (b.n > a.n ? b : a), items[0])
  return {
    list,
    N,
    doneInYear,
    possible,
    rate: possible ? doneInYear / possible : 0,
    doneToday: list.filter((h) => h.set.has(todayKey)).length,
    topStreak: top(list.map((h) => ({ name: habitName(h), n: currentStreak(h.set) }))),
    bestInYear: top(list.map((h) => ({ name: habitName(h), n: longestStreak(inYear(h)) }))),
  }
}

// one row per week of the year, aligned to the habit grids (Sun–Sat); weeks that haven't happened (or came before since) have no rate
export function weekly(habits, year, since = null) {
  return getYear(year).grid.map((week) => {
    const days = week.filter((d) => d && iso(d) <= todayKey && (!since || iso(d) >= since))
    const possible = days.length * habits.length
    const done = days.reduce((n, d) => n + habits.filter((h) => h.set.has(iso(d))).length, 0)
    const real = week.filter(Boolean)
    return { from: real[0], to: real[real.length - 1], done, possible, rate: possible ? done / possible : null }
  })
}
