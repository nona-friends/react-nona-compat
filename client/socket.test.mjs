import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { connectSocket, handshake } from './socket.js'
import { loadRequest } from './bru.js'
import { withInheritedAuth } from './scope-auth.js'

const row = (name, value) => ({ name, value, enabled: true })
const sample = { url: 'ws://127.0.0.1:8080/demo', headers: [] }
const invalid = { code: 'BRU_INVALID' }
const key = { type: 'apikey', key: '{{field}}', value: '{{value}}', placement: 'header' }
const inherited = withInheritedAuth({ ...sample, inherit: true }, { inheritedAuth: key })
const keys = [row('field', 'X-Token'), row('value', 'a+b & c')]
assert.equal(handshake(inherited, null, keys).options.headers['x-token'], 'a+b & c')
assert.throws(() => handshake(inherited, null, keys, true), invalid)
assert.throws(() => handshake(inherited, null, [row('field', 'Sec-WebSocket-Protocol'), keys[1]]), invalid)
const queryKey = { ...inherited, url: sample.url + '?a=b', auth: { ...key, placement: 'queryparams' } }
assert.equal(handshake(queryKey, null, keys).options.path, '/demo?a=b&X-Token=a%2Bb+%26+c')
for (const url of ['http://localhost/', 'ws://u:p@localhost/', 'ws://localhost/#hash', 'ws://localhost/ a',
  'ws+unix:///tmp/path', 'ws://localhost:0', 'wss://localhost:000']) {
  assert.throws(() => handshake({ ...sample, url }), invalid)
}
for (const header of [row('Connection', 'upgrade'), row('Host', 'override'), row('bad\nfield', 'value'),
  row('Origin', 'x\ry'), row('Sec-WebSocket-Key', 'x'), row('Sec-WebSocket-Protocol', 'foo, foo')]) {
  assert.throws(() => handshake({ ...sample, headers: [header] }), invalid)
}
assert.throws(() => handshake({ ...sample, url: 'wss://example.org' }, null, [], true), invalid)
assert.throws(() => handshake({ ...sample, headers: [row('Cookie', 'foo')] }, null, [], true), invalid)
assert.throws(() => handshake({ ...sample, auth: { type: 'bearer', token: 'demo' } }, null, [], true), invalid)
assert.equal(handshake({ ...sample, url: 'wss://example.org', auth: { type: 'basic', username: 'a', password: 'b' } })
  .options.headers.authorization, 'Basic YTpi')
const path = process.getBuiltinModule('node:url').fileURLToPath
const pinned = name => loadRequest(path(new URL('./upstream/e2e/tests/websockets/fixtures/collection/' + name + '.bru', import.meta.url)))
const request = pinned('ws-test-request-with-subproto')
const env = { variables: [row('room', 'red'), row('variable', 'blue')] }
assert.equal(handshake(pinned('ws-test-request-with-query'), env).options.path, '/ws?testParam=testValue&anotherParam=blue')

const server = new WebSocketServer({ host: '127.0.0.1', port: 0, handleProtocols: choices => {
  assert.deepEqual([...choices], ['soap', 'mqtt'])
  return 'mqtt'
} })
await once(server, 'listening')
let observed = 0
server.on('connection', (peer, req) => {
  observed++
  assert.equal(req.url, '/api?channel=red')
  assert.equal(req.headers['x-room'], 'red')
  assert.equal(req.headers.authorization, 'Bearer demo')
  peer.ping('hello')
  peer.on('pong', data => assert.equal(data.toString(), 'hello'))
  peer.on('message', (data, binary) => {
    assert.equal(binary, false)
    assert.equal(data.toString(), '{"value":"red"}')
    peer.send('the ', { fin: false })
    peer.send('message 🌍', { fin: true })
    peer.send(Buffer.from([1, 2, 3]))
    peer.send('x'.repeat(80000))
  })
})
const updates = []
let client
async function until(predicate) {
  for (let i = 0; i < 160; i++) {
    if (updates.some(predicate)) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw Error('Missing WebSocket event. Last state ' + updates.at(-1)?.status)
}
try {
  client = connectSocket({ ...request, url: 'ws://127.0.0.1:' + server.address().port + '/api?channel={{room}}',
    headers: [...request.headers, row('X-room', '{{room}}')], auth: { type: 'bearer', token: 'demo' } },
  { timeout: 2400, environment: env, update: event => updates.push(event) })
  await until(event => event.status === 'Connected · mqtt')
  assert.equal(updates.find(event => event.status === 'Connected · mqtt').secure, false)
  client.ping()
  await until(event => event.pong)
  assert.throws(() => client.send({ content: '{{missing}}' }), invalid)
  client.send({ type: 'json', content: '{"value":"{{room}}"}' })
  await until(event => event.item?.bytes === 80000)
  const items = updates.map(event => event.item).filter(Boolean)
  assert.deepEqual(items.map(item => item.direction), ['Sent', 'Received', 'Received', 'Received'])
  assert.equal(items[1].text, 'the message 🌍')
  assert.equal(items[2].binary, true)
  assert.equal(items[2].text, 'AQID')
  assert.equal(items[3].truncated, true)
  assert.ok(updates.some(event => event.ping))
  client.close()
  await until(event => event.state === 'closed')
  assert.equal(updates.at(-1).status, 'Disconnected · 1000')
  assert.throws(() => client.send({ content: 'after close' }), invalid)
  assert.equal(observed, 1)
} finally {
  client?.dispose()
  for (const peer of server.clients) peer.terminate()
  await new Promise(resolve => server.close(resolve))
}
console.log('PASS Bruno WebSocket negotiation, auth, ping, ordered fragmented text and binary, bounded preview and close')
