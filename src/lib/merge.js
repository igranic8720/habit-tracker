// Combining two sets of changes to a saved document, for when another device saved first:
//   base    what this device last had from the server
//   mine    what it has changed that to
//   theirs  what the server has now
// What only one side changed is taken from that side: lists of items with ids item by item, objects key by key, and lists of
// sets and exercises position by position. Where both changed the same thing, theirs (already saved) wins, and clash() is told.
// Things whose fields depend on each other (a timer, a plan's exercise, a logged set) are never mixed: one side's or the
// other's, so that two good copies can't combine into one the server refuses.

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isIdList = (v) => Array.isArray(v) && v.every((x) => isRecord(x) && typeof x.id === 'string')
const keys = (o) => Object.keys(o).filter((k) => o[k] !== undefined)
// taken whole: timers, and a cycle's days (their order is the point)
const WHOLE = ['running', 'rest', 'on', 'steps']
// lists whose items are taken whole: a plan's exercises (reps, a hold or a climb: only one of them) and the logged sets
const WHOLE_ITEMS = ['exercises', 'sets']

export function same(a, b) {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]))
  if (!isRecord(a) || !isRecord(b)) return false
  const k = keys(a)
  return k.length === keys(b).length && k.every((key) => same(a[key], b[key]))
}

export function merge(base, mine, theirs, { clash = () => {}, key, whole = WHOLE.includes(key) } = {}) {
  if (same(mine, theirs) || same(theirs, base)) return mine
  if (same(mine, base)) return theirs
  const child = (k, find, how) => merge(find(base), find(mine), find(theirs), { clash, key: k, ...how })

  if (!whole) {
    if (isIdList(mine) && isIdList(theirs)) {
      // their order, then what only we added
      const ids = [...new Set([...theirs, ...mine].map((x) => x.id))]
      return ids.map((id) => child(id, (list) => list?.find((x) => x.id === id))).filter((x) => x !== undefined)
    }
    // the same exercises / sets in the same places
    if (Array.isArray(mine) && [base, theirs].every((l) => Array.isArray(l) && l.length === mine.length) && mine.every((x, i) => x?.exercise === base[i]?.exercise && x?.exercise === theirs[i]?.exercise)) {
      return mine.map((_, i) => child(i, (list) => list?.[i], WHOLE_ITEMS.includes(key) ? { whole: true } : {}))
    }
    if (isRecord(mine) && isRecord(theirs) && (base === undefined || isRecord(base))) {
      const out = {}
      for (const k of new Set([...keys(theirs), ...keys(mine)])) {
        const value = child(k, (o) => o?.[k])
        if (value !== undefined) out[k] = value
      }
      return out
    }
  }
  clash()
  return theirs
}

// What needs keeping to merge later: only where the versions (the data a device had, what it changed it to, and what it has
// sent) differ. Whatever is the same in all of them is left out of every one, and merge() then takes it from the server's
// copy. Returns the versions in the order given.
export function trim(versions, key) {
  if (WHOLE.includes(key)) return versions
  if (versions.every(isIdList)) {
    const byId = versions.map((list) => new Map(list.map((x) => [x.id, x])))
    const out = versions.map(() => [])
    for (const id of new Set(byId.flatMap((m) => [...m.keys()]))) {
      const items = byId.map((m) => m.get(id))
      if (items.some((x) => x === undefined)) items.forEach((x, v) => x !== undefined && out[v].push(x)) // added or removed: whole
      else if (!items.every((x) => same(x, items[0]))) trim(items).forEach((x, v) => out[v].push({ id, ...x }))
    }
    return out
  }
  if (versions.every(isRecord)) {
    const out = versions.map(() => ({}))
    for (const k of new Set(versions.flatMap(keys))) {
      const values = versions.map((o) => o[k])
      if (values.some((x) => x === undefined)) values.forEach((x, v) => x !== undefined && (out[v][k] = x))
      else if (!values.every((x) => same(x, values[0]))) trim(values, k).forEach((x, v) => (out[v][k] = x))
    }
    return out
  }
  return versions // a value, or a list of sets / exercises / days, which goes by position: whole
}

// for a document that only means something as a whole (the Pomodoro's state)
export function mergeWhole(base, mine, theirs, { clash = () => {} } = {}) {
  if (same(mine, theirs) || same(theirs, base)) return mine
  if (!same(mine, base)) clash()
  return theirs
}
