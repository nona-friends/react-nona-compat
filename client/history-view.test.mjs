import assert from 'node:assert/strict'
import { historyRows, filterHistory, reconcileHistory } from './history-view.js'

const request = { path: 'a', relative: 'users/Кино.bru', name: 'Same name' }
const other = { path: 'b', relative: 'other/movie.bru', name: 'Same name' }
const entries = Array.from({ length: 7 }, (_, i) => ({
  path: i % 2 ? 'a' : 'b', index: Math.floor(i / 2),
  response: {
    method: i === 1 ? 'POST' : 'GET', status: i === 4 ? 503 : 200,
    text: 'actor #'+ i, checks: [{ passed: i !== 5 }],
    requestShape: i === 1 ? { bodyType: 'graphql', headerCount: 1 } : undefined,
    recordedAt: i === 6 ? undefined : 1783000000000 - i
  }
}))
const rows = historyRows([other, request], entries)
assert.equal(rows[1].request, request)
assert.equal(rows[6].time, 'Time unavailable')
assert.equal(rows[0].time, '2026-07-02 13:46:40 UTC')
const latest = filterHistory(rows, '', false, 0)
assert.equal(latest.summary, '1–4 of 7')
assert.equal(latest.offset, 0)
assert.equal(latest.page.length, 4)
const oldest = filterHistory(rows, '', false, 90)
assert.equal(oldest.summary, '5–7 of 7')
assert.equal(oldest.index, 6)
assert.equal(oldest.page[2].index, 3)
assert.equal(oldest.page[2].request, other)
assert.deepEqual(filterHistory(rows, '', true, 0).matches, [rows[4], rows[5]])
assert.deepEqual(filterHistory(rows, '  КИНО  ', true, 0).matches, [rows[5]])
for (const q of ['ACTOR #1', 'post', 'GraphQL']) assert.deepEqual(filterHistory(rows, q, false, 0).matches, [rows[1]])
assert.deepEqual(filterHistory(rows, '503', true, 0).matches, [rows[4]])
assert.equal(filterHistory(rows, 'nope', false, 0).summary, 'No matching replies')
assert.equal(filterHistory([], '', false, 0).summary, 'No saved replies')
const newer = { recordedAt: 1001, text: 'newest' }
const privateReply = { recordedAt: 1000, text: 'unsaved', temporary: true }
const old = { recordedAt: 999, text: 'oldest' }
const mixed = [newer, privateReply, old]
assert.deepEqual(reconcileHistory(mixed, 1, [{ ...newer }]), { entries: [newer, privateReply], index: 1 })
assert.deepEqual(reconcileHistory(mixed, 0, []), { entries: [privateReply], index: 0 })
assert.deepEqual(reconcileHistory([old], 0, []), { entries: [], index: -1 })
const another = { recordedAt: 1002, text: 'second window' }
assert.deepEqual(reconcileHistory(mixed, 0, [another, { ...newer }]),
  { entries: [another, newer, privateReply], index: 1 })
const tied = { ...newer, recordedAt: 1000 }
assert.deepEqual(reconcileHistory([tied, privateReply], 0, [tied]),
  { entries: [tied, privateReply], index: 0 })
console.log('PASS saved reply list, search, failure filter, timestamps and original group indexes')
