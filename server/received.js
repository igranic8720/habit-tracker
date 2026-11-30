// Which saves have arrived. A device that sent a change and heard nothing back asks before trying again: without this it
// couldn't tell a change that never arrived from one that arrived and was then undone on another device.
// The received table: the latest save taken from each open copy of the app (the newest 2000 are kept).
import { get, run, transaction } from './db.js'

const KEPT = 2000

// the number of the latest save taken from that page (0: none)
export const lastReceived = (page) => get('SELECT seq FROM received WHERE page = ?', page)?.seq ?? 0

export function noteReceived(page, seq) {
  transaction(() => {
    run('DELETE FROM received WHERE page = ?', page) // (so it goes to the end: the oldest are dropped first)
    run('INSERT INTO received (page, seq) VALUES (?, ?)', page, seq)
    run('DELETE FROM received WHERE n NOT IN (SELECT n FROM received ORDER BY n DESC LIMIT ?)', KEPT)
  })
}
