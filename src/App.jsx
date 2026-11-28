import { useCallback, useMemo, useState } from 'react'
import HeaderStats from './components/header/HeaderStats.jsx'
import PageHeader from './components/header/PageHeader.jsx'
import GlanceStats from './components/header/GlanceStats.jsx'
import Pomodoro from './components/header/Pomodoro.jsx'
import WorkoutStats from './components/header/WorkoutStats.jsx'
import Panel from './components/shared/Panel.jsx'
import { useAllHabits, worstSave } from './hooks/useAllHabits.js'
import { useColorClaims } from './hooks/useColorClaims.js'
import { useDayRollover } from './hooks/useDayRollover.js'
import { useLiveUpdates } from './hooks/useLiveUpdates.js'
import { useRoute } from './hooks/useRoute.js'
import { useSessions } from './hooks/useSessions.js'
import { useTime } from './hooks/useTime.js'
import { useWorkouts } from './hooks/useWorkouts.js'
import { YEAR, todayKey } from './lib/dates.js'
import { browsableYears } from './lib/habits.js'
import { startFrom } from './lib/shame.js'
import { habitViews } from './lib/time.js'
import { diaryOf } from './lib/workouts.js'
import HabitsPage from './pages/HabitsPage.jsx'
import GlancePage from './pages/GlancePage.jsx'
import WorkoutsPage from './pages/WorkoutsPage.jsx'

// three data sets (habits; workouts with their plans and cycles; tracked time) on three pages: At a glance (the home page), Habits,
// Workouts, switched from the header / tab bar. This puts them together; the work is in the hooks.
export default function App() {
  const hb = useAllHabits()
  const w = useWorkouts()
  const t = useTime()
  useLiveUpdates() // what another device saves shows up here straight away
  const { page, sub } = useRoute()
  const [year, setYear] = useState(YEAR)
  const { timeByDay, now, time } = useSessions(hb, w, t)
  const habits = useMemo(() => habitViews(hb.stored, hb.checklist, t.running, now), [hb.stored, hb.checklist, t.running, now])
  const claims = useColorClaims(habits, hb, w)
  const diary = useMemo(() => diaryOf(w.log), [w.log])
  // the day tracking started: nothing before it is counted, or clickable
  const since = useMemo(() => startFrom(timeByDay, hb.checklist, w.log), [timeByDay, hb.checklist, w.log])

  // past midnight with the app still open: save what is pending, then reload so "today" is today
  const { flush: flushHabits } = hb
  const { flush: flushWorkouts } = w
  const { flush: flushTime } = t
  useDayRollover(
    useCallback(async () => {
      await Promise.all([flushHabits(), flushWorkouts(), flushTime()])
      location.reload()
    }, [flushHabits, flushWorkouts, flushTime]),
  )

  if (hb.status === 'loading') return null
  if (hb.status === 'failed') {
    return (
      <main>
        <Panel title="Couldn’t load your habits">
          <p>The server didn’t answer. Nothing is shown, so nothing can be saved over your data. Reload the page to try again.</p>
        </Panel>
      </main>
    )
  }

  const active = habits.filter((h) => !h.archived)
  const saveState = worstSave(hb.saveState, w.saveState, t.saveState) // one status for all the stores
  // years you can browse: the years with a habit day, note, workout or tracked time in them (and this year)
  const { years } = browsableYears([...habits, { days: diary.days, notes: diary.notes }, { days: [...timeByDay.keys()], notes: {} }])

  return (
    <main>
      <PageHeader page={page} year={year} years={years} onYear={setYear} saveState={saveState}>
        {page === 'workouts' ? (
          <WorkoutStats log={w.status === 'ready' ? diary : null} year={year} />
        ) : page === 'glance' ? (
          <>
            <Pomodoro />
            <GlanceStats map={timeByDay} habits={active} workout={w.log[todayKey]} />
          </>
        ) : (
          <HeaderStats habits={active} year={year} since={since} />
        )}
      </PageHeader>
      {page === 'workouts' ? (
        <WorkoutsPage w={w} diary={diary} time={time} year={year} sub={sub} taken={claims} since={since} />
      ) : page === 'glance' ? (
        <GlancePage
          sub={sub}
          firstDay={`${years.at(-1)}-01-01`}
          t={time}
          map={timeByDay}
          habits={active}
          w={w}
          since={since}
          onHabitNote={hb.noteToday}
          onHabitCheck={hb.toggleToday}
        />
      ) : (
        <HabitsPage
          habits={habits}
          year={year}
          sub={sub}
          time={time}
          taken={claims}
          since={since}
          change={hb.change}
          patch={hb.patch}
          remove={hb.remove}
          add={() => hb.add([...claims.keys()])}
          addCheck={() => hb.addCheck([...claims.keys()])}
        />
      )}
    </main>
  )
}
