// Which saves have arrived. A device that sent a change and heard nothing back asks before trying again: without this it
// couldn't tell a change that never arrived from one that arrived and was then undone on another device.
// data/received.json: { page: seq }, the latest save taken from each open copy of the app (the newest 2000 are kept).
import fs from 'node:fs'
import path from 'node:path'
import { DATA, writeAtomic } from './storage.js'

const file = () => path.join(DATA, 'received.json') // (worked out when used: storage.js and this module import each other)
const KEPT = 2000

function read() {
  try {
    return new Map(Object.entries(JSON.parse(fs.readFileSync(file(), 'utf8'))))
  } catch {
    return new Map()
  }
}

// the number of the latest save taken from that page (0: none)
export const lastReceived = (page) => read().get(page) ?? 0

export function noteReceived(page, seq) {
  const all = read()
  all.delete(page) // (so it goes to the end: the oldest are dropped first)
  all.set(page, seq)
  fs.mkdirSync(DATA, { recursive: true })
  writeAtomic(file(), JSON.stringify(Object.fromEntries([...all].slice(-KEPT))) + '\n')
}
