import { useCallback, useEffect, useRef, useState } from 'react'
import { newId } from '../lib/habits.js'
import { merge, same, trim } from '../lib/merge.js'
import { confirmedBase, forget, keep, keyOf, waiting } from '../lib/unsaved.js'
import { DATA_CHANGE } from './useLiveUpdates.js'

const FIRST_RETRY = 2000
const LAST_RETRY = 30000 // the longest wait between tries while the server can't be reached
const TIMEOUT = 15000

// Loads one document from the API, then saves it back after every change. The rules that keep your data safe:
//  - nothing is saved until a load has succeeded (a failed load can never overwrite what is on disk)
//  - changes are debounced, and only one request is on the wire at a time, so saves land in order
//  - every save names the version it started from; if another device or tab saved first the server refuses it (409), and the
//    two sets of changes are merged (lib/merge.js: where both changed the same thing, the one already saved wins)
//  - until the server confirms them, changes are also kept on this device (lib/unsaved.js). A save that doesn't get through
//    is tried again until it does, and if the page is closed first, the next visit merges the changes in and saves them
//  - saves are numbered, and after one with no answer the server is asked whether it arrived before anything else is sent,
//    so a change that did arrive and was then undone elsewhere stays undone
//  - if the server refuses the result of a merge, the saved version is loaded in its place, so the page is never left unable
//    to save
//  - pending changes are sent straight away when the app is hidden (switching apps on a phone can freeze the page)
//  - a change saved on another device is loaded as soon as the server announces it (live updates), unless this copy is in the
//    middle of saving its own change: that save is checked against the server's version, so it never overwrites the newer one
// fromServer(body) -> data;  toServer(data) -> body;  fix(data) -> [data, needsSave] tidies freshly loaded data
export function useAutosave(url, { fromServer, toServer, fix = (d) => [d, false], merge: combine = merge, trim: cut = trim, delay = 300 }) {
  const [data, setData] = useState(null)
  const [status, setStatus] = useState('loading') // loading | ready | failed
  const [saveState, setSaveState] = useState('idle') // idle | saving | saved | conflict | error (trying again) | rejected
  const [page] = useState(newId) // names this page's record of unsaved changes
  const version = useRef(null) // the server version our data is based on
  const base = useRef(null) // ...and the data of that version
  const sent = useRef([]) // saves with no answer yet: [{ seq, data }]
  const seq = useRef(0) // this page's saves, counted
  const dirty = useRef(false) // changes the server hasn't confirmed
  const latest = useRef(null) // the data to send
  const inFlight = useRef(null) // the request on the wire, if any
  const timer = useRef(null)
  const retry = useRef({ timer: null, wait: FIRST_RETRY, failing: false })
  const refused = useRef(false) // the server won't take this data: trying again is no use
  const clashed = useRef(false) // a merge had to drop one of our changes
  const combined = useRef(false) // what is waiting to be sent came out of a merge
  const opts = useRef({ fromServer, toServer, fix, combine, cut })
  const missed = useRef(false) // a change was announced while the first load was still on its way
  const name = url.split('/').pop() // '/api/habit' -> 'habit'

  // keeps the changes on this device (only the parts that differ from what the server had)
  const remember = useCallback(() => {
    const [from, mine, ...data] = opts.current.cut([base.current, latest.current, ...sent.current.map((s) => s.data)])
    return keep(name, page, { base: from, mine, sent: sent.current.map((s, i) => ({ seq: s.seq, data: data[i] })) })
  }, [name, page])

  // from: pages whose latest received save the server should tell us
  const get = useCallback(async (from = []) => {
    const r = await fetch(from.length ? `${url}?from=${from.join(',')}` : url, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT) })
    if (!r.ok) throw new Error(r.status)
    return r.json()
  }, [url])

  // fresh: a live update, which gives way to anything changed (or saved) here while it was loading
  const load = useCallback(async (fresh = false) => {
    try {
      const before = version.current
      let body
      let kept // changes an earlier visit couldn't save
      do {
        missed.current = false
        kept = fresh ? [] : waiting(name)
        body = await get(kept.map((k) => k.page))
      } while (missed.current && version.current === null) // (what arrived may already be out of date: ask again)
      if (fresh && (version.current !== before || dirty.current || inFlight.current)) return
      const theirs = opts.current.fromServer(body)
      const clash = () => (clashed.current = true)
      const merged = kept.reduce((now, k) => opts.current.combine(confirmedBase(k, body.received?.[k.page]), k.mine, now, { clash }), theirs)
      const [fixed, needsSave] = opts.current.fix(merged)
      const ours = !same(merged, theirs)
      version.current = body.version
      base.current = theirs
      latest.current = fixed
      dirty.current = needsSave || ours
      combined.current = kept.length > 0 && ours
      // this page's record takes over from the ones just merged
      if (kept.length && (!ours || remember())) forget(kept.map((k) => k.key).filter((key) => !ours || key !== keyOf(name, page)))
      setData(fixed)
      setStatus('ready')
      if (clashed.current && !dirty.current) setSaveState('conflict') // (with changes still to send, said once they are)
    } catch {
      setStatus((s) => (s === 'ready' ? s : 'failed'))
    }
  }, [get, name, page, remember])

  // the server may have moved on (another device saved, or a save of ours with no answer arrived after all): put what we
  // still have to say on top of what it has now
  const catchUp = useCallback(async () => {
    const body = await get([page])
    const upTo = body.received?.[page] ?? 0
    const theirs = opts.current.fromServer(body)
    const from = confirmedBase({ base: base.current, sent: sent.current }, upTo)
    const merged = opts.current.combine(from, latest.current, theirs, { clash: () => (clashed.current = true) })
    version.current = body.version
    base.current = theirs
    sent.current = sent.current.filter((s) => s.seq > upTo) // (a later one could still be on its way)
    latest.current = merged
    dirty.current = !same(merged, theirs)
    combined.current = dirty.current && (combined.current || !same(theirs, from))
    setData(merged)
  }, [get, page])

  // send what is pending: waits for any request already on the wire, so saves never overtake each other
  const flush = useCallback(async function send() {
    clearTimeout(timer.current)
    while (inFlight.current) await inFlight.current
    if (!dirty.current || version.current === null) return !dirty.current
    refused.current = false
    if (!retry.current.failing) setSaveState('saving')
    const reached = () => {
      clearTimeout(retry.current.timer)
      retry.current = { timer: null, wait: FIRST_RETRY, failing: false }
    }
    // the server has everything
    const settled = () => {
      combined.current = false
      sent.current = []
      reached()
      forget([keyOf(name, page)])
      setSaveState(clashed.current ? 'conflict' : 'saved')
      clashed.current = false
    }
    inFlight.current = (async () => {
      try {
        if (sent.current.length) {
          await catchUp() // something sent earlier got no answer: find out what became of it before sending more
          if (!dirty.current) return settled()
        }
        dirty.current = false
        const sending = latest.current
        seq.current += 1
        const body = JSON.stringify({ ...opts.current.toServer(sending), version: version.current, from: page, seq: seq.current })
        sent.current = [...sent.current.slice(-9), { seq: seq.current, data: sending }]
        remember()
        const r = await fetch(url, { method: 'POST', body, keepalive: body.length < 60000, signal: AbortSignal.timeout(TIMEOUT) }) // keepalive: survives the page closing
        if (r.ok) {
          version.current = (await r.json()).version
          base.current = sending
          combined.current = false
          if (!dirty.current) return settled()
          sent.current = []
          reached()
          remember()
          setSaveState('saving')
        } else if (r.status === 409) {
          // another device saved first: merge, and save the result
          dirty.current = true
          sent.current = sent.current.filter((s) => s.data !== sending) // (answered: it was not taken)
          await catchUp()
          if (!dirty.current) return settled()
          reached()
          remember()
          timer.current = setTimeout(send, delay)
        } else if ((r.status === 400 || r.status === 413) && combined.current) {
          // the two sets of changes don't make something the server will take: show what is saved, and carry on from there
          const fresh = await get()
          const theirs = opts.current.fromServer(fresh)
          version.current = fresh.version
          base.current = theirs
          latest.current = theirs
          combined.current = false
          dirty.current = false
          sent.current = []
          reached()
          forget([keyOf(name, page)])
          setData(theirs)
          setSaveState('rejected')
        } else if (r.status === 400 || r.status === 413) {
          dirty.current = true // (still in the page; the next change sends it again)
          refused.current = true
          sent.current = []
          reached()
          forget([keyOf(name, page)]) // or every later visit would be stuck on it
          setSaveState('rejected')
        } else {
          throw new Error(r.status)
        }
      } catch {
        // not reached, or the server couldn't write it: kept, and tried again
        dirty.current = true
        remember()
        setSaveState('error')
        clearTimeout(retry.current.timer)
        retry.current = { timer: setTimeout(send, retry.current.wait), wait: Math.min(retry.current.wait * 2, LAST_RETRY), failing: true }
      } finally {
        inFlight.current = null
      }
    })()
    await inFlight.current
    return !dirty.current || refused.current
  }, [url, name, page, delay, get, catchUp, remember])

  useEffect(() => {
    load()
  }, [load])
  useEffect(() => {
    const state = retry
    return () => clearTimeout(state.current.timer)
  }, [])

  // live updates: another device (or tab) saved this store -> load it, unless it's our own save or we have changes on the way
  useEffect(() => {
    const onChange = (e) => {
      const { store, version: v } = e.detail ?? {}
      if (store !== name && store !== '*') return
      if (version.current === null) {
        missed.current = true // not loaded yet: the load under way asks again
        return
      }
      if (v && v === version.current) return // we already have it
      if (dirty.current || inFlight.current) {
        // ours is on its way; if it's out of date the server says so (409). One that failed is tried again now: the server
        // is evidently there
        if (retry.current.failing && !inFlight.current) flush()
        return
      }
      load(true)
    }
    const online = () => retry.current.failing && flush()
    window.addEventListener(DATA_CHANGE, onChange)
    window.addEventListener('online', online)
    return () => {
      window.removeEventListener(DATA_CHANGE, onChange)
      window.removeEventListener('online', online)
    }
  }, [name, load, flush])

  // save shortly after each change (debounced so typing a note isn't a request per key)
  useEffect(() => {
    if (!dirty.current || data === null) return
    latest.current = data
    remember()
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, delay)
  }, [data, delay, flush, remember])

  // leaving the app (switching apps, locking the phone, closing the tab): send pending changes now
  useEffect(() => {
    const away = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', away)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', away)
      window.removeEventListener('pagehide', flush)
    }
  }, [flush])

  const update = useCallback((fn) => {
    dirty.current = true
    setSaveState(retry.current.failing ? 'error' : 'saving')
    setData(fn)
  }, [])

  return { data, status, saveState, update, flush }
}
