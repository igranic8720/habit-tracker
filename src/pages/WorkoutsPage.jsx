import Panel from '../components/shared/Panel.jsx'
import CyclesView from '../components/workouts/cycles/CyclesView.jsx'
import PlansView from '../components/workouts/plans/PlansView.jsx'
import WorkoutCharts from '../components/workouts/charts/WorkoutCharts.jsx'
import WorkoutDiary from '../components/workouts/today/WorkoutDiary.jsx'
import WorkoutTabs from '../components/workouts/WorkoutTabs.jsx'
import { todayKey } from '../lib/dates.js'
import { newSession } from '../lib/plans.js'
import { workoutDay } from '../lib/session.js'
import { exerciseNames } from '../lib/workouts.js'

// the Workouts page: your own graphs pinned left; on the right Today / Plans / Cycles. Phones (one column): the graphs are a
// fourth tab, Graphs
export default function WorkoutsPage({ w, diary, time, year, sub, taken, since }) {
  if (w.status === 'loading') return null
  if (w.status === 'failed') {
    return (
      <div className="workspace">
        <Panel title="Couldn’t load your workouts">
          <p>Nothing is shown, and nothing will be saved over your data. Reload the page to try again.</p>
        </Panel>
      </div>
    )
  }
  // why a plan can't be started today, if it can't
  const blocked = workoutDay(w.log, time?.running) !== todayKey ? 'Finish the workout that is running first' : w.log[todayKey] ? 'Today already has a workout: change it on the Today tab first' : null
  const doToday = (plan) => {
    w.setDay(todayKey, newSession(plan, w, diary, todayKey))
    location.hash = '#/workouts'
  }
  return (
    <div className={`workspace two show-${sub === 'graphs' ? 'side' : 'main'}`}>
      <aside className="side" aria-label="Workout graphs">
        <WorkoutCharts habit={diary} year={year} />
      </aside>
      <div className="habits-pane">
        <WorkoutTabs sub={sub} />
        {sub === 'plans' ? (
          <PlansView w={w} taken={taken} names={exerciseNames(diary)} blocked={blocked} onDo={doToday} />
        ) : sub === 'cycles' ? (
          <CyclesView w={w} />
        ) : (
          <WorkoutDiary w={w} diary={diary} time={time} year={year} since={since} />
        )}
      </div>
    </div>
  )
}
