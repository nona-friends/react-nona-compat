import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeBru, loadRequest, saveRequest, validateRequest } from './bru.js'
import { collectionTree, loadCollection } from './collection.js'
import { runCollection, selectEntries } from './runner.js'

const dir = mkdtempSync(join(tmpdir(), 'nona-socket-'))
const file = join(dir, 'stream.bru')
const read = () => readFileSync(file, 'utf8')
const invalid = error => error.code === 'BRU_INVALID' || error.code === 'BRU_UNSUPPORTED'
function fixture(name, folder = '') {
  const from = new URL('./upstream/e2e/tests/websockets/' + folder + 'fixtures/collection/' + name + '.bru', import.meta.url)
  copyFileSync(from, file)
  const request = loadRequest(file)
  assert.equal(request.method, 'WS')
  assert.equal(request.bodyType, 'ws')
  assert.equal(request.inherit, true)
  assert.deepEqual(loadRequest(file, { collection: true }), request)
  saveRequest(file, request)
  assert.deepEqual(readFileSync(file), readFileSync(from))
  return request
}

try {
  const query = fixture('ws-test-request-with-query')
  assert.equal(query.url, 'ws://localhost:8081/ws?testParam=testValue&anotherParam={{variable}}')
  assert.equal(query.messages[0].type, '')
  assert.throws(() => validateRequest(query), invalid)
  const edited = saveRequest(file, { ...query, url: 'wss://example.org/live?q=4' })
  assert.equal(read(), query._source.replace(query.url, edited.url))
  assert.equal(validateRequest(edited).url, edited.url)
  assert.throws(() => saveRequest(file, query), { code: 'BRU_CONFLICT' })

  const headers = fixture('ws-test-request-with-headers')
  assert.deepEqual(headers.headers.map(row => row.value), ['Dummy', '{{variable}}'])
  assert.throws(() => validateRequest(headers), invalid)
  const variables = fixture('ws-interpolation-test', 'variable-interpolation/')
  assert.equal(variables.url, 'wss://echo.{{url}}.org')
  assert.match(variables.messages[0].content, /"test": "{{data}}"/)
  assert.throws(() => validateRequest({ ...variables, url: 'wss://localhost/' }), invalid)
  const protocol = fixture('ws-test-request-with-subproto')
  assert.deepEqual(protocol.headers.map(row => row.value), ['soap', 'mqtt', '13'])
  const enabled = (name, value) => ({ name, value, enabled: true })
  const protocols = value => enabled('Sec-WebSocket-Protocol', value)
  const disabled = { ...protocols('soap'), enabled: false }
  const withHeaders = saveRequest(file, { ...protocol,
    headers: [protocols('soap, mqtt'), disabled, enabled('X-Value', 'two: terms')],
    auth: { type: 'basic', username: 'sample', password: '{{secret}}' }, inherit: false })
  assert.deepEqual(withHeaders.headers[1], disabled)
  assert.equal(withHeaders.auth.username, 'sample')
  assert.equal(withHeaders.inherit, undefined)
  const bearer = saveRequest(file, { ...withHeaders, auth: { type: 'bearer', token: 'synthetic' } })
  assert.deepEqual(bearer.auth, { type: 'bearer', token: 'synthetic' })
  assert.doesNotMatch(read(), /auth:basic/)
  for (const patch of [
    { headers: [protocols('one, two'), protocols('two')] }, { headers: [protocols('invalid name')] },
    { headers: [enabled('Sec-WebSocket-Version', '8')] }, { headers: [enabled('Sec-WebSocket-Key', 'x')] },
    { headers: [enabled('Connection', 'Upgrade')] }, { headers: [enabled('Authorization', 'x')] },
    { url: 'http://example.org' }, { url: 'ws://user:secret@example.org' }, { url: 'ws://host/#x' }
  ]) assert.throws(() => saveRequest(file, { ...bearer, ...patch }), invalid)
  assert.equal(read(), bearer._source)

  const multi = fixture('ws-multi-msg', 'multi-message-bru/')
  const [first, second] = multi.messages
  writeFileSync(file, multi._source.replace('hello world', '  hello world  \n    '))
  assert.equal(loadRequest(file).messages[1].content, 'hello world')
  assert.deepEqual(first, { name: 'message 1', type: 'json', selected: false, content: '{\n  "action": "subscribe"\n}' })
  assert.deepEqual(second, { name: 'message 2', type: 'text', selected: false, content: 'hello world' })
  const extra = '\nvars:pre-request {\n  topic: updates\n}\n\nparams:query {\n  ~unused: 1\n}\n\ndocs {\n  Preserve me\n}\n'
  const crlf = '\ufeff' + (multi._source + extra).replaceAll('\n', '\r\n')
  writeFileSync(file, crlf)
  const loaded = loadRequest(file)
  const note = { ...second, name: 'XML reply', selected: true, type: 'xml', content: '<msg>\n\n  東京 🐝\n</msg>' }
  const settings = { timeout: 8000, keepAliveInterval: 12000 }
  const updated = saveRequest(file, { ...loaded, messages: [first, note], settings })
  assert.deepEqual(updated.messages, [first, note])
  assert.deepEqual(updated.settings, settings)
  assert.equal(read().startsWith(crlf.slice(0, crlf.lastIndexOf('body:ws {'))), true)
  assert.equal(read().endsWith(extra.replaceAll('\n', '\r\n')), true)
  assert.match(read(), /  selected: true\r\n  content: '''\r\n    <msg>/)
  assert.match(read(), /settings \{\r\n  timeout: 8000\r\n  keepAliveInterval: 12000\r\n\}/)
  const extraMessage = { name: 'Empty', content: '', type: '', selected: false }
  const added = saveRequest(file, { ...updated, messages: [note, first, extraMessage] })
  assert.deepEqual(added.messages, [note, first, extraMessage])
  const removed = saveRequest(file, { ...added, messages: [], settings: {} })
  assert.deepEqual(removed.messages, [])
  assert.doesNotMatch(read(), /body:ws \{|settings \{/)
  const restored = saveRequest(file, { ...removed, messages: [first, note], settings })
  assert.deepEqual(loadRequest(file), restored)
  for (const patch of [
    { messages: undefined }, { settings: undefined }, { settings: { timeout: -1 } },
    { settings: { keepAliveInterval: 1.5 } }, { settings: { unsupported: 1 } },
    { method: 'GET', bodyType: 'none', messages: undefined },
    { messages: [{ ...first, selected: true }, note] },
    { messages: [{ ...second, content: '  hi\n' }] },
    { messages: [{ ...first, type: 'binary' }] }, { messages: [{ ...first, content: "a\n'''\nb" }] },
    { messages: [{ ...first, content: 'x'.repeat(65536) }] }, { messages: [{ ...first, name: 'x\n}' }] },
    { messages: [{ ...first, content: '\0' }] }, { messages: Array(257).fill(first) },
    { variables: [] }, { query: [] }, { docs: '' }, { body: 'lost' }
  ]) assert.throws(() => saveRequest(file, { ...restored, ...patch }), invalid)
  assert.equal(read(), restored._source)
  assert.throws(() => encodeBru({ name: 'Socket', request: restored }, 1), invalid)

  for (const source of [
    multi._source.replace('type: ws', 'type: http'), multi._source.replace('body: ws', 'body: json'),
    multi._source.replace('type: json', 'type: json\n  type: xml'),
    multi._source.replace('type: text', 'unknown: x'), multi._source.replace('hello world', "'''"),
    multi._source.replace('auth: inherit', 'auth: oauth2'),
    multi._source + '\nsettings {\n  timeout: nope\n}\n',
    multi._source + '\nbody:text {\n  old\n}\n',
    multi._source + '\nscript:pre-request {\n  throw Error()\n}\n'
  ]) {
    writeFileSync(file, source)
    assert.throws(() => loadRequest(file), invalid)
    assert.equal(read(), source)
  }

  writeFileSync(join(dir, 'bruno.json'), JSON.stringify({ name: 'Chat', type: 'collection', version: '1' }))
  writeFileSync(file, multi._source)
  const sub = join(dir, 'folder')
  mkdirSync(sub)
  writeFileSync(join(sub, 'folder.bru'), 'vars:pre-request {\n  channel: data\n}\n')
  writeFileSync(join(sub, 'nested.bru'), multi._source)
  writeFileSync(join(dir, 'http.bru'), 'meta {\n  name: Read\n  type: http\n  seq: 2\n}\n\nget {\n  url: https://example.org/\n}\n')
  writeFileSync(join(dir, 'rpc.bru'), 'meta {\n  name: RPC\n  type: grpc\n  seq: 3\n}\n\ngrpc {\n  url: localhost\n}\n')
  const { requests } = loadCollection(dir)
  assert.deepEqual(requests.map(r => r.type), ['ws', 'ws', 'http', 'grpc'])
  assert.equal(requests[0].variables[0].value, 'data')
  assert.deepEqual(selectEntries(requests, [], []).map(r => r.name), ['Read'])
  assert.equal(await runCollection(requests.filter(r => r.type !== 'http'), {}, () => assert.fail('Unexpected run')), 'Completed')
  assert.throws(() => collectionTree(dir), /WebSocket/)
  writeFileSync(join(sub, 'folder.bru'), 'script:pre-request {\n  throw Error()\n}\n')
  assert.match(loadCollection(dir).requests[0].blockedReason, /inherited scripts/)
  console.log('PASS Bruno WebSocket fixtures, messages, protocol headers, timing, collection navigation and runner exclusion')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
