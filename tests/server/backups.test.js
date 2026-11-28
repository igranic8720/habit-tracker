// habits and checklist habits: a daily copy of each changed file, kept beside it
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { ls, serve, tempDataDir } from '../helpers.js'

const DATA = tempDataDir()
const { checklistApi } = await import('../../server/checklist.js')
const { habitApi } = await import('../../server/habits.js')
const api = await serve((req, res) => (req.url.startsWith('/api/checklist') ? checklistApi : habitApi)(req, res))
after(() => api.close())

const today = new Date().toISOString().slice(0, 10)
const STORES = [
  { url: '/api/habit', key: 'habits', dir: 'habits' },
  { url: '/api/checklist', key: 'items', dir: 'checklist' },
]

for (const { url, key, dir } of STORES) {
  const folder = path.join(DATA, dir)
  const backups = path.join(folder, 'backups')
  const save = async (note) => {
    const { version } = await api.get(url)
    assert.equal((await api.post(url, { version, [key]: [{ id: 'a', name: 'A', color: 'red', notes: { '2026-01-01': note } }] })).status, 200)
  }
  const noteIn = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).notes['2026-01-01']

  test(`${dir}: the file as it was before today's first change is kept, and only the last 14 days`, async () => {
    await save('first')
    assert.deepEqual(ls(backups), []) // nothing to keep for a new file
    await save('first') // unchanged
    assert.deepEqual(ls(backups), [])
    fs.mkdirSync(backups, { recursive: true })
    for (let d = 1; d <= 14; d++) fs.writeFileSync(path.join(backups, `a.2020-01-${String(d).padStart(2, '0')}.json`), '{}')
    await save('second')
    await save('third')
    assert.equal(noteIn(path.join(backups, `a.${today}.json`)), 'first')
    assert.equal(noteIn(path.join(folder, 'a.json')), 'third')
    assert.equal(ls(backups).length, 14)
    assert.equal(ls(backups)[0], 'a.2020-01-02.json')
    assert.equal((await api.get(url))[key].length, 1) // the copies aren't read back as habits
  })
}
