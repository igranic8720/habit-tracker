import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { changeMark, dailyBackup, transaction } from './db.js'
import { announce } from './events.js'
import { lastReceived, noteReceived } from './received.js'

// pieces shared by the stores: what they accept, and the request handling around loading and saving
export const ID = /^[A-Za-z0-9_-]{1,64}$/ // ids are references between things, so keep them plain
export const DATE = /^\d{4}-\d{2}-\d{2}$/
const MAX_BODY = 5 * 1024 * 1024 // a year of notes is far below this; it just stops runaway requests

// tracked time stored with a habit or a workout day: [{ id, start, end }] in milliseconds (end after start, under a week long)
export function validSessions(list, max) {
  const ms = (v) => Number.isInteger(v) && v >= 0 && v <= 4102444800000
  return (
    Array.isArray(list) &&
    list.length <= max &&
    new Set(list.map((s) => s?.id)).size === list.length &&
    list.every((s) => s && typeof s.id === 'string' && ID.test(s.id) && ms(s.start) && ms(s.end) && s.end >= s.start && s.end - s.start <= 7 * 24 * 3600 * 1000)
  )
}

// a short fingerprint of a store's data: it changes whenever any of it does
export const versionOf = (data) => createHash('sha1').update(JSON.stringify(data)).digest('hex').slice(0, 16)

// text cut through a two-part character (an emoji) is made whole text, as the database would store it: half becomes �.
// Such a half can only arrive written as an escape (\ud83d), and checking every string is slow, so only when one is there
const wholeText = (_key, v) => (typeof v === 'string' ? v.toWellFormed() : v)
const parseBody = (body) => JSON.parse(body, /\\ud[89a-f]/i.test(body) ? wholeText : undefined)

// reads a (size-capped) JSON request body and replies with whatever handle(parsed) returns ({ ok: true } by default);
// 400 when the body is bad or handle throws, 413 when too big
export function withJsonBody(req, res, handle) {
  let body = ''
  let tooBig = false
  req.setEncoding('utf8') // a character split between two chunks is put back together
  req.on('data', (chunk) => {
    if (tooBig) return
    body += chunk
    if (body.length > MAX_BODY) {
      tooBig = true
      res.statusCode = 413
      res.setHeader('Connection', 'close')
      res.end('{"ok":false}')
    }
  })
  req.on('end', () => {
    if (tooBig) return
    try {
      res.end(JSON.stringify(handle(parseBody(body)) ?? { ok: true }))
    } catch {
      res.statusCode = 400
      res.end('{"ok":false}')
    }
  })
}

// GET -> { ...load(), version }    POST { ...data, version, from?, seq? } -> saves it, replies { ok, version }
// from names the open copy of the app that is saving and seq numbers its saves; GET ?from=a,b also answers
// received: { a: seq, b: seq }, the latest save taken from each (see received.js).
// The version is a fingerprint of what is saved. A save must name the version it started from: if the data changed since
// (another device or tab saved first), it is refused with 409 and nothing is written, so a stale copy can never overwrite
// newer data. The app then merges its changes into the newer data. Bad data is 400; failing to read or write is 500.
// A store is:
//   name                 its name in live updates ('habit', 'workouts', 'time')
//   load()               what is saved, as the app shows it
//   isValid(data)        whether a save is acceptable
//   tidy(data)           a save exactly as load() would give it back (the same keys, in the same order)
//   write(next, before)  stores it (next is tidied; before is what load() gave)
//   backup               true: the day's first change keeps a copy of the database first (see db.js)
// A plain (req, res) handler, used by both the Vite dev server (dev-plugin.js) and the production server (index.js).
export function dataApi({ name, load, isValid, tidy, write, backup = false }) {
  const failed = (res, what, err) => {
    console.error(`[${name}] could not ${what}: ${err.message}`)
    res.statusCode = 500
    return { ok: false }
  }
  // what is saved and its version, kept between requests so that a long history isn't read from the database every time
  let kept = null // { mark, data, version }
  const saved = () => {
    const mark = changeMark()
    if (kept?.mark !== mark) {
      const data = load()
      kept = { mark, data, version: versionOf(data) }
    }
    return kept
  }
  return (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'GET') {
      try {
        const asked = new URL(req.url, 'http://localhost').searchParams.get('from')?.split(',').filter((p) => ID.test(p)).slice(0, 20)
        const received = asked && Object.fromEntries(asked.map((p) => [p, lastReceived(p)]))
        const { data, version } = saved()
        res.end(JSON.stringify({ ...data, version, ...(received ? { received } : {}) }))
      } catch (err) {
        res.end(JSON.stringify(failed(res, 'load', err)))
      }
    } else if (req.method === 'POST') {
      withJsonBody(req, res, ({ version: base, from, seq, ...data }) => {
        const numbered = typeof from === 'string' && ID.test(from) && Number.isInteger(seq) && seq > 0
        let before
        let stale
        try {
          before = saved()
          // out of date, or a save that was held up until a later one from the same page had been taken
          stale = base !== before.version || (numbered && seq <= lastReceived(from))
        } catch (err) {
          return failed(res, 'load', err)
        }
        if (stale) {
          res.statusCode = 409
          return { ok: false, conflict: true }
        }
        if (!isValid(data)) throw new Error('invalid data')
        const next = tidy(data)
        try {
          if (backup && !isDeepStrictEqual(next, before.data)) dailyBackup()
          // the data and the note that it arrived: both, or neither
          transaction(() => {
            write(next, before.data)
            if (numbered) noteReceived(from, seq)
          })
        } catch (err) {
          return failed(res, 'save', err)
        }
        // next is now what is stored, just as load() would read it
        kept = { mark: before.mark, data: next, version: versionOf(next) }
        announce(name, kept.version) // the other devices reload it (see events.js)
        return { ok: true, version: kept.version }
      })
    } else {
      res.statusCode = 405
      res.end()
    }
  }
}
