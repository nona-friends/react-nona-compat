import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { evaluateAssertions } from './assertions.js'
import { displayText, exchange } from './http.js'
import { formatEvent, isEventStream, readEventStream } from './sse.js'

assert.equal(formatEvent('{"id":90071992547409931,"id":[1.000e3,"x,}"]}'),
  '{\n  "id": 90071992547409931,\n  "id": [\n    1.000e3,\n    "x,}"\n  ]\n}')
assert.equal(formatEvent('['.repeat(65) + ']'.repeat(65)), null)
assert.equal(formatEvent('{"bad}'), null)
assert.equal(formatEvent('plain'), null)

async function bounded(task) {
  let timeout
  try {
    return await Promise.race([task, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Error('SSE read or socket close did not settle')), 5000)
    })])
  } finally { clearTimeout(timeout) }
}

function preview(chunks, { open, cancel, signal, onUpdate, encoding } = {}) {
  const stream = new ReadableStream({
    start(controller) {
      for (const bytes of chunks) controller.enqueue(bytes)
      if (!open) controller.close()
    },
    cancel
  })
  const headers = { 'Content-Type': 'text/event-stream' }
  if (encoding) headers['Content-Encoding'] = encoding
  return bounded(readEventStream(new Response(stream, { headers }),
    { limit: 32768, start: Date.now(), displayText, signal, onUpdate }))
}

const hasType = value => isEventStream(new Response('x', { headers: { 'Content-Type': value } }))
assert.equal(hasType('Text/Event-Stream ; charset=UTF-8'), true)
assert.equal(hasType('text/event-streaming'), false)
assert.equal(hasType('text/plain; type=text/event-stream'), false)
assert.equal(isEventStream(new Response(null, { headers: { 'Content-Type': 'text/event-stream' } })), false)

// All byte boundaries, including the BOM, CRLF and multibyte characters.
// Like the pinned Bruno parser, flush the final data line only on real EOF.
const source = '\ufeff:event: ignored\r\nid: 3\r\nevent: dropped\r\n\r\n' +
  'event: result\r\ndata: 🐝\r\ndata:  второй\r\n\r\n' +
  'event: error\rdata: second\r\rdata\n\nretry: 1000\nunknown: x\ndata: third'
const input = Buffer.from(source)
const views = []
const decoded = await preview(Array.from(input, b => Uint8Array.of(b)), { onUpdate: item => views.push(item) })
assert.equal(decoded.bytes, input.length)
assert.equal(decoded.text, source)
assert.equal(decoded.truncated, false)
assert.deepEqual(decoded.events.map(({ data, event }) => [event, data]), [
  ['result', '🐝\n второй'], ['error', 'second'], [undefined, ''], [undefined, 'third']
])
assert.deepEqual(views[0].events, [])
assert.ok(views.some(snapshot => snapshot.events.length === 2))
assert.ok(views.every(snapshot => snapshot.events.length < 4))
assert.ok(decoded.events.every(({ elapsed }) => Number.isSafeInteger(elapsed) && elapsed >= 0 && elapsed <= decoded.elapsed))
const invalid = await preview([Buffer.from('data: a\0'), Uint8Array.of(255, 10, 10)])
assert.equal(invalid.events[0].data, 'a\\0\ufffd')
assert.equal(invalid.text, 'data: a\\0\ufffd\n\n')

// A partial line is visible in Raw stream even if the peer goes silent.
const idle = new AbortController()
const partialLine = 'data: still writing'
const partialSeen = Promise.withResolvers()
const paused = preview([Buffer.from(partialLine)], { open: true, signal: idle.signal, onUpdate: snapshot => {
  if (snapshot.bytes) partialSeen.resolve(snapshot)
} })
const idlePreview = await bounded(partialSeen.promise)
assert.equal(idlePreview.text, partialLine)
assert.deepEqual(idlePreview.events, [])
idle.abort()
await assert.rejects(paused, { name: 'AbortError' })

// Neither storage cap should wait for EOF or count a partial message.
let cancelled = 0
const live = { open: true, cancel() { cancelled++ } }
const prefix = 'data: complete\n\ndata: '
const clipped = await preview([Buffer.from(prefix + 'a'.repeat(32767 - prefix.length) + '🐝\n\n')], live)
assert.equal(clipped.bytes, 32768)
assert.equal(clipped.truncated, true)
assert.equal(clipped.text.endsWith('a'), true)
assert.deepEqual(clipped.events.map(e => e.data), ['complete'])
assert.equal(cancelled, 1)
const many = Array.from({ length: 300 }, (_, i) => 'data: ' + i + '\n\n').join('')
const limited = await preview([Buffer.from(many)], live)
assert.equal(limited.truncated, true)
assert.equal(limited.events.length, 256)
assert.equal(limited.events.at(-1).data, '255')
assert.equal(cancelled, 2)
await assert.rejects(preview([], { ...live, encoding: 'gzip' }), { code: 'BRU_UNSUPPORTED' })
await assert.rejects(preview([Buffer.from('data: hi\n\n')], { ...live,
  onUpdate(view) { if (view.events.length) throw Error('Observer failed') }
}), /Observer failed/)
await assert.rejects(preview([Buffer.from('data: partial')], { ...live,
  onUpdate(view) { if (view.bytes) throw Error('Delayed observer failed') }
}), /Delayed observer failed/)
assert.equal(cancelled, 5)

// The server deliberately holds each event until the client has observed
// its predecessor. A reader that buffers to EOF cannot pass this handshake.
const first = 'event: result\ndata: {"state":"ready"}\n\n'
const second = 'data: progress\n\n'
const tail = 'event: done\ndata: complete'
let stream
const closed = Promise.withResolvers()
const server = createServer((req, res) => {
  res.setHeader('Connection', 'close')
  if (req.url === '/plain') return res.end('data: ordinary HTTP\n\n')
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Api-Key': 'synthetic' })
  if (req.url === '/hold') res.socket.once('close', closed.resolve)
  else stream = res
  res.write(first)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const send = (path, onStream, signal) => bounded(exchange({
    method: 'GET', url: 'http://127.0.0.1:' + server.address().port + path, headers: [], bodyType: 'none'
  }, signal, true, undefined, onStream))
  const one = Promise.withResolvers()
  const two = Promise.withResolvers()
  const result = send('/events', snapshot => {
    if (snapshot.events.length === 1) one.resolve(snapshot)
    if (snapshot.events.length === 2) two.resolve(snapshot)
  })
  const partial = await bounded(Promise.race([one.promise, result]))
  assert.equal(partial.text, first)
  assert.equal(partial.status, 200)
  assert.equal(partial.events[0].event, 'result')
  assert.equal(partial.headers.find(row => row.name === 'x-api-key').value, '[redacted]')
  stream.write(second)
  const middle = await bounded(Promise.race([two.promise, result]))
  assert.equal(middle.text, first + second)
  assert.equal(middle.events[1].data, 'progress')
  stream.end(tail)
  const final = await result
  assert.equal(final.text, first + second + tail)
  assert.equal(final.bytes, Buffer.byteLength(final.text))
  assert.equal(final.events.length, 3)
  assert.equal(final.events[2].event, 'done')
  assert.equal(partial.events.length, 1)
  assert.ok(partial.elapsed <= middle.elapsed && middle.elapsed <= final.elapsed)
  assert.equal(evaluateAssertions([{ name: 'res.body', value: 'contains event: done', enabled: true }], final)[0].passed, true)

  const abort = new AbortController()
  const received = Promise.withResolvers()
  let updates = 0
  const pending = send('/hold', snapshot => {
    updates++
    if (snapshot.events.length) received.resolve()
  }, abort.signal)
  await bounded(Promise.race([received.promise, pending]))
  const before = updates
  abort.abort(Error('User cancelled'))
  await assert.rejects(pending, error => error === abort.signal.reason)
  await bounded(closed.promise)
  const plain = await send('/plain', () => assert.fail('Plain response emitted stream updates'))
  assert.equal(plain.text, 'data: ordinary HTTP\n\n')
  assert.equal(plain.events, undefined)
  assert.equal(updates, before)
  console.log('PASS Bruno SSE framing, pre-EOF delivery, bounded previews, raw checks, socket cancellation and follow-up HTTP')
} finally {
  server.close()
  server.closeAllConnections()
}
