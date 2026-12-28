import assert from 'node:assert/strict'
import {
  chmodSync, existsSync, linkSync, mkdtempSync, readFileSync, rmSync,
  statSync, symlinkSync, unlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { appendHistory, clearHistory, listHistory, loadHistory, removeHistory, saveHistory } from './history.js'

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
  const [{ recordedAt, ...preview }] = loadHistory(file, first)
  assert.ok(Number.isSafeInteger(recordedAt) && recordedAt > 0)
  assert.deepEqual(preview, {
    status: 201, method: 'POST', elapsed: 23, bytes: 6, text: 'Код', truncated: false,
    headers: [{ name: 'content-type', value: 'text/plain' }, { name: 'content-length', value: '6' }],
    checks: [{ passed: true }, { passed: false }]
  })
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
  const { revision } = listHistory(file, [second])
  assert.throws(() => removeHistory(file, second, 0, revision), { code: 'BRU_CONFLICT' })
  assert.throws(() => clearHistory(file, [second], revision), { code: 'BRU_CONFLICT' })
  assert.equal(readFileSync(temp, 'utf8'), 'busy')
  unlinkSync(temp)
  for (const change of [
    { status: 0 }, { method: 'secret' }, { elapsed: -1 }, { bytes: 32769 },
    { text: 'a\0b' }, { text: '\ud800' }, { text: 'x'.repeat(65536) }, { checks: [{ passed: 'yes' }] },
    { recordedAt: 'secret' }, { recordedAt: 1.5 }, { recordedAt: -1 }, { recordedAt: 8640000000000001 },
    { requestShape: { bodyType: 'secret', headerCount: 1 } }, { requestShape: { bodyType: 'text', headerCount: -1 } }
  ]) rejects(() => saveHistory(file, first, [{ ...response, ...change }]))
  rejects(() => saveHistory(first, first, [response]))
  rejects(() => saveHistory(file, '', [response]))
  rejects(() => listHistory(first, []))
  rejects(() => listHistory(file, [first, 'bad\npath.bru']))
  rejects(() => clearHistory(file, [first, 'not-a-request'], revision))
  rejects(() => removeHistory(file, second, -1, revision))
  rejects(() => removeHistory(file, second, 0.5, revision))
  assert.deepEqual(readFileSync(file), before)
  assert.equal(existsSync(temp), false)

  if (process.platform !== 'win32') {
    chmodSync(file, 0o400)
    assert.equal(loadHistory(file, second).length, 1)
    assert.equal(listHistory(file, [second]).entries.length, 1)
    rejects(() => clearHistory(file, [second], revision))
    rejects(() => removeHistory(file, second, 0, revision))
    rejects(() => saveHistory(file, first, [response]))
    chmodSync(file, 0o644)
    rejects(() => loadHistory(file, second))
    rejects(() => listHistory(file, [second]))
    rejects(() => saveHistory(file, first, [response]))
    chmodSync(file, 0o600)
    const alias = join(dir, 'alias')
    for (const link of [symlinkSync, linkSync]) {
      link(file, alias)
      rejects(() => loadHistory(alias, second))
      rejects(() => listHistory(alias, [second]))
      rejects(() => clearHistory(alias, [second], revision))
      rejects(() => saveHistory(alias, first, [response]))
      unlinkSync(alias)
    }
    assert.deepEqual(readFileSync(file), before)
  }

  const tampered = JSON.parse(before)
  tampered.groups[0].entries[0].headers.push({ name: 'Authorization', value: 'secret' })
  const leaked = JSON.parse(before)
  leaked.groups[0].entries[0].requestShape = { bodyType: 'none', headerCount: 0, url: 'secret' }
  for (const bad of ['', '{', '{"unrelated":true}', JSON.stringify(tampered), JSON.stringify(leaked),
    Uint8Array.of(0xff), 'x'.repeat(2 * 1024 * 1024 + 1)]) {
    writeFileSync(file, bad)
    const untouched = readFileSync(file)
    rejects(() => loadHistory(file, second))
    rejects(() => listHistory(file, [second]))
    rejects(() => clearHistory(file, [second], revision))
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
  const catalog = join(dir, 'catalog.json')
  const other = join(dir, 'Unrelated', 'private-request.bru')
  const paths = [second, first, first, relative(process.cwd(), second)]
  const empty = listHistory(catalog, paths)
  assert.deepEqual(empty.entries, [])
  clearHistory(catalog, paths, empty.revision)
  assert.equal(existsSync(catalog), false)

  // Recreate a v1 entry written before timestamps were introduced. Neither
  // appending to its group nor a bulk rewrite should invent a clock value.
  saveHistory(catalog, first, [response])
  const legacy = JSON.parse(readFileSync(catalog))
  delete legacy.groups[0].entries[0].recordedAt
  assert.equal(legacy.format, 'nona-bruno-history-v1')
  writeFileSync(catalog, JSON.stringify(legacy))
  assert.deepEqual(loadHistory(catalog, first), [preview])
  saveHistory(catalog, first, loadHistory(catalog, first))
  assert.deepEqual(JSON.parse(readFileSync(catalog)), legacy)

  const draft = {
    url: 'https://example.org/secret', path: first, bodyType: 'graphql', body: 'secret',
    graphqlVariables: 'secret', auth: { type: 'bearer', token: 'secret' },
    headers: [{ name: 'secret', value: 'secret', enabled: true }, { name: 'X-Access', value: 'secret', enabled: false }]
  }
  appendHistory(catalog, first, { ...response, recordedAt: 300, text: 'newest' }, draft)
  appendHistory(catalog, second, { ...stream, recordedAt: 200, text: 'middle' })
  appendHistory(catalog, first, { ...response, recordedAt: 100, text: 'oldest' })
  appendHistory(catalog, other, { ...response, text: 'outside' })
  const untouched = loadHistory(catalog, other)
  assert.ok(untouched[0].recordedAt > 0)
  assert.doesNotMatch(readFileSync(catalog, 'utf8'), /secret|private|https?:|cookie|authorization|x-access/i)
  const snapshot = listHistory(catalog, paths)
  assert.match(snapshot.revision, /^[a-f0-9]{64}$/)
  assert.deepEqual(snapshot.entries.map(({ path, index, response }) => [path, index, response.text]), [
    [first, 1, 'newest'], [second, 0, 'middle'], [first, 0, 'oldest'], [first, 2, 'Код']
  ])
  assert.deepEqual(snapshot.entries[0].response.requestShape, { bodyType: 'graphql', headerCount: 1 })
  assert.equal(snapshot.entries[1].response.events[0].data, 'Код')
  assert.deepEqual(snapshot.entries[3].response, preview)
  assert.deepEqual(listHistory(catalog, []).entries, [])
  const selected = snapshot.entries[0]
  removeHistory(catalog, selected.path, selected.index, snapshot.revision)
  assert.deepEqual(loadHistory(catalog, first).map(entry => entry.text), ['oldest', 'Код'])
  assert.throws(() => removeHistory(catalog, first, 1, snapshot.revision), { code: 'BRU_CONFLICT' })
  assert.throws(() => clearHistory(catalog, paths, snapshot.revision), { code: 'BRU_CONFLICT' })
  const changed = listHistory(catalog, paths)
  assert.notEqual(snapshot.revision, changed.revision)
  assert.throws(() => removeHistory(catalog, first, 4, changed.revision), { code: 'BRU_CONFLICT' })
  // A concurrent window prepended a reply and shifted the displayed indices.
  appendHistory(catalog, second, { ...response, text: 'concurrent' })
  const concurrent = readFileSync(catalog)
  assert.throws(() => removeHistory(catalog, second, 0, changed.revision), { code: 'BRU_CONFLICT' })
  assert.throws(() => clearHistory(catalog, paths, changed.revision), { code: 'BRU_CONFLICT' })
  assert.deepEqual(readFileSync(catalog), concurrent)
  assert.equal(existsSync(catalog + '.nona-save'), false)
  clearHistory(catalog, paths, listHistory(catalog, paths).revision)
  assert.deepEqual(listHistory(catalog, paths).entries, [])
  assert.deepEqual(loadHistory(catalog, other), untouched)
  removeHistory(catalog, other, 0, listHistory(catalog, [other]).revision)
  assert.deepEqual(JSON.parse(readFileSync(catalog)).groups, [])
  if (process.platform !== 'win32') assert.equal(statSync(catalog).mode & 0o777, 0o600)

  for (const bodyType of ['none', 'json', 'text', 'graphql', 'xml', 'sparql', 'formUrlEncoded', 'multipartForm', 'file']) {
    appendHistory(catalog, first, response, { ...draft, bodyType })
    assert.deepEqual(loadHistory(catalog, first)[0].requestShape, { bodyType, headerCount: 1 })
  }
  rejects(() => appendHistory(catalog, first, response, { ...draft, bodyType: 'secret' }))
  assert.equal(loadHistory(catalog, first).length, 5)
  assert.doesNotMatch(readFileSync(catalog, 'utf8'), /secret|private|https?:|cookie|authorization|x-access/i)
  const many = Array.from({ length: 33 }, (_, index) => join(dir, index + '.bru'))
  for (const path of many) appendHistory(catalog, path, response)
  assert.equal(listHistory(catalog, many).entries.length, 32)
  assert.deepEqual(loadHistory(catalog, many[0]), [])
  assert.deepEqual(loadHistory(catalog, first), [])
  console.log('PASS scoped history, timestamps, safe request shape, conflict checks and legacy previews')
  console.log('PASS private bounded response history, filtering, isolation and file safety')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
