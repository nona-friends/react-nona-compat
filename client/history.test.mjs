import assert from 'node:assert/strict'
import {
  chmodSync, existsSync, linkSync, mkdtempSync, readFileSync, rmSync,
  statSync, symlinkSync, unlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendHistory, loadHistory, saveHistory } from './history.js'

const dir = mkdtempSync(join(tmpdir(), 'nona-history-'))
const file = join(dir, 'history.json')
const first = join(dir, 'Accounts', 'private-request.bru')
const second = join(dir, 'Orders', 'private-request.bru')
const response = {
  status: 201, method: 'POST', elapsed: 23, bytes: 6, text: 'Код', truncated: false,
  headers: [
    { name: 'Content-Type', value: 'text/plain; private=secret' },
    { name: 'Content-Length', value: '6' },
    { name: 'Content-Encoding', value: 'secret' },
    { name: 'Set-Cookie', value: 'session=secret' },
    { name: 'Authorization', value: 'Bearer secret' },
    { name: 'X-Access', value: 'secret' },
    { name: 'Location', value: 'https://example.org/secret' }
  ],
  checks: [{ name: 'private-field', passed: true }, { name: 'secret', passed: false }],
  url: 'https://example.org/private', request: { body: 'secret' }, token: 'secret'
}

function rejects(action) {
  assert.throws(action, error => {
    assert.ok(['BRU_INVALID', 'BRU_IO', 'BRU_CONFLICT'].includes(error.code))
    assert.doesNotMatch(error.message, /secret|private-request|nona-history-/)
    return true
  })
}

try {
  assert.deepEqual(loadHistory(file, first), [])
  assert.equal(existsSync(file), false)
  saveHistory(file, first, [response])
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.doesNotMatch(readFileSync(file, 'utf8'), /secret|private|https?:|cookie|authorization|x-access/i)
  assert.deepEqual(loadHistory(file, first), [{
    status: 201, method: 'POST', elapsed: 23, bytes: 6, text: 'Код', truncated: false,
    headers: [{ name: 'content-type', value: 'text/plain' }, { name: 'content-length', value: '6' }],
    checks: [{ passed: true }, { passed: false }]
  }])
  assert.equal(response.headers.length, 7)
  const stream = { ...response, headers: [{ name: 'Content-Type', value: 'text/event-stream; private=secret' }],
    events: [{ event: 'item', data: 'Код', elapsed: 12, other: 'secret' }] }
  saveHistory(file, second, [stream])
  assert.deepEqual(loadHistory(file, second)[0].events, [{ data: 'Код', elapsed: 12, event: 'item' }])
  assert.doesNotMatch(readFileSync(file, 'utf8'), /secret/)
  rejects(() => saveHistory(file, second, [{ ...stream, events: [{ data: 'bad\0value', elapsed: 0 }] }]))
  rejects(() => saveHistory(file, second, [{ ...stream, events: Array(257).fill(stream.events[0]) }]))
  rejects(() => saveHistory(file, second, [{ ...stream, events: [{ data: 'x'.repeat(65536), elapsed: 1 }] }]))
  saveHistory(file, second, [])
  assert.deepEqual(loadHistory(file, second), [])
  saveHistory(file, second, [{ ...response, text: 'Other', status: 422 }])
  saveHistory(file, first, Array.from({ length: 7 }, (_, i) => ({ ...response, text: String(i) })))
  assert.deepEqual(loadHistory(file, first).map(r => r.text), ['0', '1', '2', '3', '4'])
  assert.equal(loadHistory(file, second)[0].status, 422)
  saveHistory(file, first, [])
  assert.deepEqual(loadHistory(file, first), [])
  assert.equal(loadHistory(file, second)[0].text, 'Other')
  // A second window cleared this request. Append only the new response.
  appendHistory(file, first, { ...response, text: 'Fresh' })
  appendHistory(file, first, { ...response, text: 'Next' })
  assert.deepEqual(loadHistory(file, first).map(r => r.text), ['Next', 'Fresh'])
  saveHistory(file, first, [])

  const before = readFileSync(file)
  const temp = file + '.nona-save'
  writeFileSync(temp, 'busy')
  assert.throws(() => saveHistory(file, first, [response]), { code: 'BRU_CONFLICT' })
  assert.equal(readFileSync(temp, 'utf8'), 'busy')
  unlinkSync(temp)
  for (const change of [
    { status: 0 }, { method: 'secret' }, { elapsed: -1 }, { bytes: 32769 },
    { text: 'a\0b' }, { text: '\ud800' }, { text: 'x'.repeat(65536) }, { checks: [{ passed: 'yes' }] }
  ]) rejects(() => saveHistory(file, first, [{ ...response, ...change }]))
  rejects(() => saveHistory(first, first, [response]))
  rejects(() => saveHistory(file, '', [response]))
  assert.deepEqual(readFileSync(file), before)
  assert.equal(existsSync(temp), false)

  if (process.platform !== 'win32') {
    chmodSync(file, 0o400)
    assert.equal(loadHistory(file, second).length, 1)
    rejects(() => saveHistory(file, first, [response]))
    chmodSync(file, 0o644)
    rejects(() => loadHistory(file, second))
    rejects(() => saveHistory(file, first, [response]))
    chmodSync(file, 0o600)
    const alias = join(dir, 'alias')
    for (const link of [symlinkSync, linkSync]) {
      link(file, alias)
      rejects(() => loadHistory(alias, second))
      rejects(() => saveHistory(alias, first, [response]))
      unlinkSync(alias)
    }
    assert.deepEqual(readFileSync(file), before)
  }

  const tampered = JSON.parse(before)
  tampered.groups[0].entries[0].headers.push({ name: 'Authorization', value: 'secret' })
  for (const bad of ['', '{', '{"unrelated":true}', JSON.stringify(tampered),
    Uint8Array.of(0xff), 'x'.repeat(2 * 1024 * 1024 + 1)]) {
    writeFileSync(file, bad)
    const untouched = readFileSync(file)
    rejects(() => loadHistory(file, second))
    rejects(() => saveHistory(file, first, [response]))
    assert.deepEqual(readFileSync(file), untouched)
  }
  unlinkSync(file)
  const large = { ...response, text: '\x01'.repeat(32768), bytes: 32768, truncated: true }
  for (const request of [first, second, join(dir, 'third.bru')]) {
    saveHistory(file, request, Array(5).fill(large))
  }
  assert.ok(statSync(file).size <= 2 * 1024 * 1024)
  assert.deepEqual(loadHistory(file, first), [])
  assert.equal(loadHistory(file, second)[0].truncated, true)
  console.log('PASS private bounded response history, filtering, isolation and file safety')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
