// signing in to Microsoft (device code), refreshing the token, syncing events: against a stand-in for Microsoft
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { after, test } from 'node:test'
import { dbFile, query, serve, tempDataDir } from '../helpers.js'

const DATA = tempDataDir()
process.env.MS_CLIENT_ID = 'test-client'
process.env.CALENDAR_POLL_MS = '30'
const { toEvent } = await import('../../server/graph.js')
const { calendarApi, readAuth, writeAuth } = await import('../../server/calendar.js')
const api = await serve(calendarApi)
const realFetch = globalThis.fetch

// the stand-in: answers Microsoft's addresses, passes everything else (our own server) through
const log = []
let approved = false
let tokenAnswer = null // overrides the refresh answer
const holds = [] // requests to keep waiting for an answer (see holdNext)
globalThis.fetch = async (url, init) => {
  url = String(url)
  if (!/microsoftonline|graph\.microsoft/.test(url)) return realFetch(url, init)
  const json = (status, body) => new Response(JSON.stringify(body), { status })
  const params = init?.body ? Object.fromEntries(new URLSearchParams(init.body)) : {}
  log.push({ url, params, auth: init?.headers?.Authorization })
  const held = holds.findIndex((h) => h.match(url, params))
  if (held >= 0) {
    const [h] = holds.splice(held, 1)
    h.arrived()
    await h.gate
  }
  if (url.endsWith('/devicecode')) return json(200, { device_code: 'dev', user_code: 'ABCD1234', verification_uri: 'https://www.microsoft.com/link', expires_in: 900, interval: 5 })
  if (url.endsWith('/token') && params.grant_type.includes('device_code')) {
    return approved ? json(200, { access_token: 'A1', refresh_token: 'R1', expires_in: 3600 }) : json(400, { error: 'authorization_pending' })
  }
  if (url.endsWith('/token')) return tokenAnswer ?? json(200, { access_token: 'A2', refresh_token: 'R2', expires_in: 3600 })
  if (url.includes('/me/calendarView')) {
    return json(200, {
      value: [
        { id: 'e1', subject: 'Standup', start: { dateTime: '2026-11-25T14:00:00.0000000' }, end: { dateTime: '2026-11-25T14:30:00.0000000' }, isAllDay: false },
        { id: 'e2', subject: 'Cancelled', start: { dateTime: '2026-11-25T15:00:00.0000000' }, end: { dateTime: '2026-11-25T16:00:00.0000000' }, isCancelled: true },
      ],
    })
  }
  return json(404, {})
}
after(async () => {
  globalThis.fetch = realFetch
  await api.close()
})
const post = (p) => realFetch(api.base + p, { method: 'POST' }).then(async (r) => [r.status, await r.json()])
const range = `?from=${Date.UTC(2026, 10, 25)}&to=${Date.UTC(2026, 10, 26)}`
const FILE = dbFile(DATA)
const stored = (table) => query(FILE, `SELECT * FROM ${table}`)
const until = async (fn) => {
  for (let i = 0; i < 100; i++) {
    const v = await fn()
    if (v) return v
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('timed out')
}

test('Graph events become app events: UTC times, cancelled skipped, all-day kept as whole days', () => {
  assert.deepEqual(toEvent({ id: 'a', subject: 'X', start: { dateTime: '2026-11-25T14:00:00.0000000' }, end: { dateTime: '2026-11-25T15:00:00.0000000' } }), { id: 'a', title: 'X', start: Date.UTC(2026, 10, 25, 14), end: Date.UTC(2026, 10, 25, 15), allDay: false })
  assert.equal(toEvent({ id: 'b', isCancelled: true, start: { dateTime: '2026-11-25T14:00:00' }, end: { dateTime: '2026-11-25T15:00:00' } }), null)
  assert.equal(toEvent({ id: 'c', start: { dateTime: 'nope' }, end: { dateTime: 'nope' } }), null)
  const day = { id: 'd', subject: 'Holiday', isAllDay: true, start: { dateTime: '2026-11-25T00:00:00.0000000' }, end: { dateTime: '2026-11-26T00:00:00.0000000' } }
  assert.deepEqual(toEvent(day), { id: 'd', title: 'Holiday', start: Date.UTC(2026, 10, 25), end: Date.UTC(2026, 10, 26), allDay: true })
  // a time-zone shift of a few hours either way still lands on the same dates
  const shifted = { ...day, start: { dateTime: '2026-11-24T22:00:00' }, end: { dateTime: '2026-11-25T22:00:00' } }
  assert.equal(toEvent(shifted).start, Date.UTC(2026, 10, 25))
  assert.equal(toEvent({ ...day, subject: '' }).title, '(no title)')
})

test('not signed in: configured, but no calendar', async () => {
  const r = await (await realFetch(api.base + '/api/calendar' + range)).json()
  assert.deepEqual([r.configured, r.connected, r.events], [true, false, []])
})

test('signing in: a code to enter, then connected once you approve it, and the events are synced', async () => {
  const [status, flow] = await post('/api/calendar/connect')
  assert.equal(status, 200)
  assert.deepEqual([flow.state, flow.userCode, flow.verificationUri], ['pending', 'ABCD1234', 'https://www.microsoft.com/link'])
  assert.equal(readAuth(), null) // nothing stored before you approve
  await new Promise((r) => setTimeout(r, 150)) // still pending after several checks
  assert.equal((await (await realFetch(api.base + '/api/calendar/connect')).json()).state, 'pending')
  approved = true
  await until(async () => (await (await realFetch(api.base + '/api/calendar/connect')).json()).state === 'done')
  assert.equal(stored('calendar_auth')[0].refreshToken, 'R1')
  assert.equal(fs.statSync(FILE).mode & 0o077, 0) // only this user can read the sign-in
  const r = await until(async () => {
    const x = await (await realFetch(api.base + '/api/calendar' + range)).json()
    return x.events.length ? x : null
  })
  assert.deepEqual(r.events.map((e) => [e.id, e.title, e.start, e.allDay]), [['e1', 'Standup', Date.UTC(2026, 10, 25, 14), false]]) // the cancelled one is not shown
  assert.equal(r.connected, true)
  assert.equal(log.find((l) => l.url.includes('calendarView')).auth, 'Bearer A1')
})

test('an old token is refreshed (and the new refresh token kept); an expired sign-in is reported', async () => {
  const old = readAuth()
  writeAuth({ ...old, expiresAt: 0 })
  const [, ok] = await post('/api/calendar/sync')
  assert.equal(ok.ok, true)
  assert.equal(stored('calendar_auth')[0].refreshToken, 'R2')
  assert.equal(log.filter((l) => l.url.includes('calendarView')).at(-1).auth, 'Bearer A2')

  writeAuth({ ...old, expiresAt: 0 })
  tokenAnswer = new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
  const [, bad] = await post('/api/calendar/sync')
  assert.deepEqual([bad.ok, bad.error], [false, 'signin-expired'])
  assert.equal((await (await realFetch(api.base + '/api/calendar' + range)).json()).error, 'signin-expired')
})

test('disconnecting forgets the sign-in and the cached events', async () => {
  assert.deepEqual((await post('/api/calendar/disconnect'))[1], { ok: true })
  assert.deepEqual([stored('calendar_auth'), stored('calendar_events')], [[], []])
  assert.ok(!fs.readFileSync(FILE).includes('R2')) // overwritten, not just unlisted
  const r = await (await realFetch(api.base + '/api/calendar' + range)).json()
  assert.deepEqual([r.connected, r.events, r.error], [false, [], null])
})

test('wrong methods are refused', async () => {
  assert.equal((await realFetch(api.base + '/api/calendar/sync')).status, 405)
  assert.equal((await realFetch(api.base + '/api/calendar/nope')).status, 404)
})

test('event details: place, people, your answer, notes, an online-meeting link and the Outlook link', async () => {
  const { meetingOf, safeUrl } = await import('../../server/graph.js')
  const g = {
    id: 'm', subject: 'Sprint review', start: { dateTime: '2026-11-25T14:00:00' }, end: { dateTime: '2026-11-25T15:00:00' },
    location: { displayName: 'Room 4' }, organizer: { emailAddress: { name: 'Sam Lee', address: 'sam@example.com' } },
    attendees: [{ emailAddress: { name: 'Ana' } }, { emailAddress: { address: 'bo@example.com' } }, {}],
    bodyPreview: '  Agenda:\n demo  ', body: { content: 'Join here: https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=x.' },
    webLink: 'https://outlook.live.com/owa/?itemid=abc', showAs: 'tentative', responseStatus: { response: 'accepted' },
  }
  assert.deepEqual(toEvent(g), {
    id: 'm', title: 'Sprint review', start: Date.UTC(2026, 10, 25, 14), end: Date.UTC(2026, 10, 25, 15), allDay: false,
    location: 'Room 4', organizer: 'Sam Lee', attendees: ['Ana', 'bo@example.com'], notes: 'Agenda: demo',
    join: { url: 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=x', app: 'Teams' },
    link: 'https://outlook.live.com/owa/?itemid=abc', showAs: 'tentative', response: 'accepted',
  })
  // your own meeting: no "from"; the meeting link Graph gives directly wins
  assert.equal(toEvent({ ...g, isOrganizer: true }).organizer, undefined)
  assert.equal(meetingOf({ onlineMeeting: { joinUrl: 'https://teams.live.com/meet/123' } }).url, 'https://teams.live.com/meet/123')
  assert.deepEqual(meetingOf({ location: { displayName: 'https://meet.google.com/abc-defg-hij' } }), { url: 'https://meet.google.com/abc-defg-hij', app: 'Google Meet' })
  assert.equal(meetingOf({ bodyPreview: 'no link' }), null)
  // only plain https links are ever kept
  assert.equal(toEvent({ ...g, webLink: 'javascript:alert(1)', body: {}, onlineMeeting: { joinUrl: 'http://teams.microsoft.com/x' } }).link, undefined)
  assert.equal(toEvent({ ...g, webLink: 'javascript:alert(1)', body: {}, onlineMeeting: { joinUrl: 'http://teams.microsoft.com/x' } }).join, undefined)
  assert.equal(safeUrl('data:text/html,hi'), null)
})

// keeps Microsoft's answer to the next matching request waiting: asked resolves once it has been made, answer() lets it go
function holdNext(match) {
  let arrived
  let answer
  const asked = new Promise((r) => (arrived = r))
  const gate = new Promise((r) => (answer = r))
  holds.push({ match, arrived, gate })
  return { asked, answer }
}
const isRefresh = (url, params) => url.endsWith('/token') && params.grant_type === 'refresh_token'
const isPoll = (url, params) => url.endsWith('/token') && params.grant_type.includes('device_code')
const isEvents = (url) => url.includes('/me/calendarView')
const signedIn = (over = {}) => writeAuth({ accessToken: 'A', refreshToken: 'R', expiresAt: Date.now() + 3600000, ...over })
const nothingStored = () => assert.deepEqual([stored('calendar_auth'), stored('calendar_events')], [[], []])
const settle = () => new Promise((r) => setTimeout(r, 100))

test('asking to sync while not signed in doesn’t stop later syncs', async () => {
  await post('/api/calendar/disconnect')
  await post('/api/calendar/sync')
  signedIn()
  await post('/api/calendar/sync')
  assert.equal(stored('calendar_events').length, 1)
})

for (const [what, match, tokens] of [['the token is being refreshed', isRefresh, { expiresAt: 0 }], ['events are being fetched', isEvents, {}]]) {
  test(`disconnecting while ${what} stays disconnected, and the next sign-in syncs at once`, async () => {
    await post('/api/calendar/disconnect')
    tokenAnswer = null
    signedIn(tokens)
    const held = holdNext(match)
    const old = post('/api/calendar/sync')
    await held.asked
    await post('/api/calendar/disconnect')
    held.answer()
    await old
    await settle()
    nothingStored()
    // again, this time signing in before the old request has been answered
    signedIn(tokens)
    const slow = holdNext(match)
    const stale = post('/api/calendar/sync')
    await slow.asked
    await post('/api/calendar/disconnect')
    signedIn()
    await post('/api/calendar/sync')
    assert.equal(stored('calendar_events').length, 1)
    slow.answer()
    await stale
    await settle()
    assert.equal(stored('calendar_auth')[0].refreshToken, 'R') // not replaced by what the old one got
  })
}

test('disconnecting while a sign-in is being checked doesn’t sign you in', async () => {
  await post('/api/calendar/disconnect')
  approved = true
  const held = holdNext(isPoll)
  await post('/api/calendar/connect')
  await held.asked
  await post('/api/calendar/disconnect')
  held.answer()
  await settle()
  nothingStored()
})

test('an old sync that fails after you have signed in again says nothing about the new sign-in', async () => {
  await post('/api/calendar/disconnect')
  approved = true
  signedIn({ expiresAt: 0 })
  tokenAnswer = new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
  const held = holdNext(isRefresh)
  const old = post('/api/calendar/sync')
  await held.asked
  await post('/api/calendar/connect')
  await until(() => stored('calendar_events').length === 1) // the new sign-in synced, without waiting for the old one
  held.answer()
  await old
  await settle()
  assert.equal((await (await realFetch(api.base + '/api/calendar' + range)).json()).error, null)
  assert.equal(stored('calendar_auth')[0].refreshToken, 'R1')
})
