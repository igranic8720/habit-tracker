// unsaved changes kept on the device
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { confirmedBase, forget, keep, keyOf, waiting } from '../../src/lib/unsaved.js'

const storage = () => {
  const map = new Map()
  return {
    get length() {
      return map.size
    },
    key: (i) => [...map.keys()][i],
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

test('kept per store and page, newest first, until forgotten', (t) => {
  const s = storage()
  let now = 100
  t.mock.method(Date, 'now', () => now++)
  assert.ok(keep('habit', 'one', { base: [], sent: [], mine: [1] }, s))
  keep('habit', 'two', { base: [], sent: [], mine: [2] }, s)
  keep('habit', 'one', { base: [], sent: [], mine: [3] }, s) // replaces that page's record
  keep('habitat', 'x', { base: [], sent: [], mine: [9] }, s)
  s.setItem('unsaved:habit:broken', '{')
  assert.deepEqual(waiting('habit', s).map((r) => [r.page, r.mine]), [['one', [3]], ['two', [2]]])
  forget([keyOf('habit', 'one')], s)
  assert.deepEqual(waiting('habit', s).map((r) => r.mine), [[2]])
})

test('no storage, or a full one: said, not thrown', () => {
  const full = { setItem: () => assert.fail('full') }
  assert.equal(keep('habit', 'p', { base: [], mine: [] }, full), false)
  assert.equal(keep('habit', 'p', { base: [], mine: [] }, null), false)
  assert.deepEqual(waiting('habit', null), [])
})

test('the data to merge from: the unanswered save the server did receive, else where the page started', () => {
  const record = { base: 'a', sent: [{ seq: 4, data: 'b' }, { seq: 5, data: 'c' }] }
  assert.equal(confirmedBase(record, 5), 'c')
  assert.equal(confirmedBase(record, 4), 'b')
  assert.equal(confirmedBase(record, 3), 'a') // neither arrived: the latest it has is an earlier, answered one
  assert.equal(confirmedBase(record, undefined), 'a')
  assert.equal(confirmedBase({ base: 'a' }, 2), 'a')
})
