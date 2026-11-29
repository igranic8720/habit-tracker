import { useRef, useState } from 'react'
import { YEAR, todayKey } from '../../../lib/dates.js'
import { cycleStatus, newSession, planColor, resolveStep } from '../../../lib/plans.js'
import { bestBefore, describe, hasSets, lastTime } from '../../../lib/workouts.js'
import DayDetail from '../../calendar/DayDetail.jsx'
import Heatmap from '../../calendar/Heatmap.jsx'
import NotesLog from '../../calendar/NotesLog.jsx'
import TodayNote from '../../shared/TodayNote.jsx'
import ExerciseProgress from '../ExerciseProgress.jsx'
import { useCountdown } from '../../../hooks/useCountdown.js'
import TimerBar from './TimerBar.jsx'
import { workoutDay } from '../../../lib/session.js'
import TimerButton from '../../time/TimerButton.jsx'
import WorkoutDay from '../WorkoutDay.jsx'
import WorkoutChooser from './WorkoutChooser.jsx'
import WorkoutLog from './WorkoutLog.jsx'
import './WorkoutDiary.css'
import { CaretDownOutlined, CaretRightOutlined } from '@ant-design/icons'

// the Today tab: choose today's workout (or carry on with it), tick off sets, then the year heatmap, progress and history
// since: the day tracking started (nothing recorded yet: today); the year's days before it are faded and can't be opened
export default function WorkoutDiary({ w, diary, time, year, since }) {
  const [logOpen, setLogOpen] = useState(false)
  const [selected, setSelected] = useState(null) // a clicked past day, opened read-only (past days are locked)
  const todayRef = useRef(null)
  const [choosing, setChoosing] = useState(false) // the plan picker, reopened from a loaded workout

  // the workout in hand: today's, or one still being timed that began before midnight (carried)
  const key = workoutDay(w.log, time?.running)
  const carried = key !== todayKey
  const session = w.log[key]
  const cycle = w.cycles.find((c) => c.id === w.active)
  const status = cycle ? cycleStatus(cycle, w.plans, w.log) : null
  const inYear = (k) => k.startsWith(`${year}-`)
  const total = diary.days.filter(inYear).length

  // the history lists every day with a ticked set or a note, newest first
  const keys = [...new Set([...diary.days, ...Object.keys(diary.notes)])].filter(inYear)
  const history = keys
    .filter((k) => !(year === YEAR && k === key))
    .sort((a, b) => b.localeCompare(a))
    .map((k) => {
      const d = w.log[k]
      return [k, [d.name, ...describe(d.entries).map((l) => `${l.exercise}: ${l.text}`), d.note].filter(Boolean).join('\n')]
    })
  const sel = selected && selected !== key && inYear(selected) && selected <= todayKey ? selected : null

  // loading a plan for today (its sets pre-filled, weights from last time) or a blank freestyle workout. It replaces whatever
  // today had; only ticked sets are worth a question first. Today's note is kept.
  const load = (plan, step) => {
    if (session && hasSets(session.entries) && !confirm(`Replace today’s workout with ${plan ? `“${plan.name}”` : 'a freestyle workout'}? The sets you ticked are cleared; your note is kept.`)) return
    const next = newSession(plan, w, diary, key, step)
    w.setDay(key, { ...next, ...(session?.note ? { note: session.note } : {}), ...(session?.sessions ? { sessions: session.sessions } : {}) }) // note and tracked time are kept
    setChoosing(false)
  }
  const setEntries = (entries) => w.patchDay(key, (d) => ({ ...d, entries }))
  const setNote = (text) =>
    w.patchDay(key, (d) => {
      const { note: _old, ...others } = d
      return text.trim() ? { ...others, note: text } : others
    })
  const clear = () => {
    if ((hasSets(session.entries) || session.note || session.sessions) && !confirm('Clear today’s workout? The sets you ticked, today’s note and the time tracked for it are removed.')) return
    w.setDay(key, null)
  }

  const pickDay = (picked) => {
    if (picked === key) {
      setSelected(null)
      todayRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    } else setSelected(picked === sel ? null : picked)
  }
  const sc = session && w.cycles.find((c) => c.id === session.cycle)
  // each day takes its plan's colour (freestyle days and deleted plans stay blue)
  const planOf = (key) => w.plans.find((p) => p.id === w.log[key]?.plan)
  const colorOf = (key) => (w.log[key] ? planColor(planOf(key)) : undefined)
  // sets can only be logged once the workout is started (its timer is running, or it has already been timed / has sets from before)
  const timing = time?.running?.kind === 'workout'
  const started = !!session && (timing || (session.sessions?.length ?? 0) > 0 || hasSets(session.entries))
  const busy = time?.running && !timing ? time.running.label : null // another timer is running
  const what = session && { kind: 'workout', ref: null, label: session.name || 'Workout', color: planColor(planOf(key)) }
  // the countdowns (time on, rest) shown in the one pinned bar
  const { on, resting, startOn, stopOn, finishOn, stopRest, adjustRest, ticked } = useCountdown(w, time)
  // the key under the heatmap: an empty square, then one coloured square per plan (and grey for freestyle days, when there are any)
  const freestyle = diary.days.some((k) => inYear(k) && !planOf(k))
  const legend = (
    <ul className="legend plan-legend" aria-label="Legend">
      <li>
        <i className="lg" /> No workout
      </li>
      {w.plans.map((p) => (
        <li key={p.id} data-color={planColor(p)}>
          <i className="lg on" /> {p.name || 'Untitled plan'}
        </li>
      ))}
      {freestyle && (
        <li data-color="gray">
          <i className="lg on" /> Freestyle
        </li>
      )}
    </ul>
  )

  return (
    <section className="card surface habit-color diary" data-color="blue">
      <div className="title">
        <h2 className="diary-name">Training log</h2>
        <button className="notes-toggle" aria-expanded={logOpen} onClick={() => setLogOpen(!logOpen)}>
          {logOpen ? <CaretDownOutlined /> : <CaretRightOutlined />} History{keys.length > 0 ? ` (${keys.length})` : ''}
        </button>
      </div>

      {year === YEAR && (
        <div ref={todayRef} className="diary-today">
          {(!session || (choosing && !carried)) && (
            <WorkoutChooser w={w} cycle={cycle} status={status} session={session} onLoad={load} onCancel={session ? () => setChoosing(false) : undefined} />
          )}
          {session && on ? (
            <TimerBar kind="on" timer={on} label={`${session.entries[on.i]?.exercise || 'Exercise'} · set ${on.j + 1}`} onStop={stopOn} onDone={finishOn} />
          ) : (
            session && resting && <TimerBar kind="rest" timer={resting} onAdjust={adjustRest} onStop={stopRest} />
          )}
          {session && (
            <>
              <WorkoutLog
                color={planColor(planOf(key))}
                title={session.name}
                tag={[sc ? `${sc.name} · day ${resolveStep(sc, session) + 1} of ${sc.steps.length}` : session.plan ? 'Plan' : 'Freestyle', carried && 'started before midnight'].filter(Boolean).join(' · ')}
                action={
                  <>
                    {started && <TimerButton t={time} what={what} label="Start workout" />}
                    {/* a workout carried past midnight is only to be finished */}
                    {!carried && !choosing && (
                      <button type="button" className="btn btn-sm" onClick={() => setChoosing(true)}>
                        Change plan
                      </button>
                    )}
                    {!carried && (
                      <button type="button" className="btn btn-sm" onClick={clear}>
                        Clear
                      </button>
                    )}
                  </>
                }
                entries={session.entries}
                lastTime={(name) => lastTime(diary, name, key)}
                bestBefore={(name) => bestBefore(diary, name, key)}
                onChange={setEntries}
                activeOn={on}
                onTimeOn={startOn}
                onStopOn={stopOn}
                onTicked={ticked}
                locked={!started}
                gate={
                  <div className="wl-gate">
                    <p>
                      {busy ? (
                        <>
                          Stop the <strong>{busy}</strong> timer first, then start your workout.
                        </>
                      ) : (
                        <>
                          <strong>Start your workout</strong> to log weights and tick off sets. Its time is tracked until you stop it.
                        </>
                      )}
                    </p>
                    <TimerButton t={time} what={what} label="Start workout" />
                  </div>
                }
              />
              <TodayNote note={session.note ?? ''} onNote={setNote} {...(carried ? { label: 'Note for this workout', placeholder: 'Add a note for this workout…' } : {})} />
            </>
          )}
        </div>
      )}

      <h3 className="summary">
        <strong>{total}</strong> {total === 1 ? 'workout' : 'workouts'} logged in {year}
      </h3>

      <Heatmap habit={diary} year={year} selected={sel} onPick={pickDay} colorOf={colorOf} legend={legend} openFrom={since ?? todayKey} />

      <ExerciseProgress habit={diary} />

      {sel && (
        <DayDetail dateKey={sel} done={diary.days.includes(sel)} note={diary.notes[sel]} name={w.log[sel]?.name} onClose={() => setSelected(null)}>
          {hasSets(diary.workouts[sel]) ? <WorkoutDay entries={diary.workouts[sel]} /> : null}
        </DayDetail>
      )}

      {logOpen && <NotesLog entries={history} onPick={setSelected} />}
    </section>
  )
}
