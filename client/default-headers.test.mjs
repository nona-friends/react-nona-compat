import assert from 'node:assert/strict'
import { getEventListeners, once } from 'node:events'
import { createServer } from 'node:http'
import { withDefaults } from './default-headers.js'
import { exchange, fetchResponse, readPreview } from './http.js'

// Response gates stay open until the reader has made progress or cancelled.
// A timeout must fail the assertion, not act as the normal synchronization.
async function bounded(task) {
  let timer
  try {
    return await Promise.race([task, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('HTTP omission check did not settle')), 5000)
    })])
  } finally { clearTimeout(timer) }
}

const requests = []
const accepted = Promise.withResolvers()
const server = createServer((req, res) => {
  const closed = Promise.withResolvers()
  req.socket.once('close', closed.resolve)
  const hit = { path: req.url, fields: req.headers, res, closed: closed.promise }
  requests.push(hit)
  res.setHeader('Connection', 'close')
  if (req.url === '/waiting') return accepted.resolve(hit)
  if (req.url === '/reset') {
    res.writeHead(205)
    return res.write('unexpected data')
  }
  if (req.url === '/large') return res.write('x'.repeat(65536))
  if (req.url === '/large-events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    return res.write('data: complete\n\ndata: ' + 'y'.repeat(65536))
  }
  if (req.url === '/events' || req.url === '/cancel') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Test': 'events' })
    return res.write('event: status\ndata: ready\n\n')
  }
  if (req.url === '/redirect') {
    res.writeHead(302, { Location: '/unexpected', Server: ['alpha', 'beta'] })
    return res.end()
  }
  const parts = []
  req.on('data', chunk => parts.push(chunk))
  req.on('end', () => res.end(Buffer.concat(parts)))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const host = '127.0.0.1:' + server.address().port
  const omissions = ['USER-Agent', 'accept', 'Accept-Encoding', 'Connection', 'Host']
  const request = (path, patch) => ({ method: 'GET', url: 'http://' + host + path, bodyType: 'none',
    headers: [], omitHeaders: omissions, ...patch })
  const last = () => requests.at(-1)

  // The ordinary fetch path still has the same defaults. Required Host
  // cannot be suppressed, including in the direct ClientRequest transport.
  assert.equal(withDefaults([], ['Host']).direct, false)
  const normal = await bounded(fetchResponse(request('/normal', { omitHeaders: ['Host'] })))
  await bounded(readPreview(normal.body))
  assert.equal(last().fields.host, host)
  assert.equal(last().fields.accept, 'application/json, text/plain, */*')
  assert.equal(last().fields['user-agent'], 'bruno-runtime/2.0.0')
  assert.equal(last().fields['accept-encoding'], 'identity')
  assert.equal(last().fields.connection, 'keep-alive')

  const redirect = await bounded(fetchResponse(request('/redirect')))
  assert.equal(redirect.status, 302)
  assert.equal(redirect.headers.get('location'), '/unexpected')
  assert.equal(redirect.headers.get('server'), 'alpha, beta')
  await bounded(readPreview(redirect.body))
  assert.deepEqual(requests.map(r => r.path), ['/normal', '/redirect'])
  for (const name of ['user-agent', 'accept', 'accept-encoding', 'connection']) {
    assert.equal(last().fields[name], undefined)
  }
  assert.equal(last().fields.host, host)

  // Explicit rows override automatic exclusions regardless of casing.
  // A disabled row alone must not bring a suppressed default back.
  const post = request('/override', { method: 'POST', body: 'Café 🐝', bodyType: 'text', headers: [
    { name: 'aCCept', value: 'text/plain', enabled: true },
    { name: 'User-Agent', value: 'fixture', enabled: true },
    { name: 'Accept-Encoding', value: 'identity', enabled: false }
  ] })
  const before = structuredClone(post)
  const echo = await bounded(fetchResponse(post))
  assert.equal((await bounded(readPreview(echo.body))).text, post.body)
  assert.equal(last().fields.accept, 'text/plain')
  assert.equal(last().fields['user-agent'], 'fixture')
  assert.equal(last().fields['accept-encoding'], undefined)
  assert.equal(last().fields.connection, undefined)
  assert.equal(last().fields['content-length'], String(Buffer.byteLength(post.body)))
  assert.deepEqual(post, before)
  const noMime = request('/no-mime', { method: 'POST', bodyType: 'json', body: '{}', omitHeaders: ['Content-Type'] })
  await bounded(exchange(noMime))
  assert.equal(last().fields['content-type'], undefined)
  assert.equal(last().fields['content-length'], '2')
  await bounded(exchange({ ...noMime, headers: [{ name: 'content-type', value: 'application/custom', enabled: true }] }))
  assert.equal(last().fields['content-type'], 'application/custom')

  // No EOF on these routes. The client must stop after the preview cap
  // and discard an unexpected response body on a Reset Content status.
  const large = await bounded(exchange(request('/large')))
  assert.equal(large.truncated, true)
  assert.equal(large.bytes, 32768)
  assert.equal(large.text, 'x'.repeat(32768))
  await bounded(last().closed)
  const clipped = await bounded(exchange(request('/large-events')))
  assert.equal(clipped.truncated, true)
  assert.equal(clipped.bytes, 32768)
  assert.deepEqual(clipped.events.map(e => e.data), ['complete'])
  await bounded(last().closed)
  const reset = await bounded(fetchResponse(request('/reset')))
  assert.equal(reset.status, 205)
  assert.equal(reset.body, null)
  await bounded(last().closed)

  for (const cancel of [false, true]) {
    const control = new AbortController()
    const ready = Promise.withResolvers()
    const task = exchange(request(cancel ? '/cancel' : '/events'), control.signal, false, undefined,
      snapshot => { if (snapshot.events.length) ready.resolve(snapshot) })
    const first = await bounded(Promise.race([ready.promise, task]))
    assert.equal(first.events[0].data, 'ready')
    assert.equal(first.events[0].event, 'status')
    assert.equal(first.headers.find(h => h.name === 'x-test').value, 'events')
    assert.equal(last().fields.accept, undefined)
    if (cancel) {
      control.abort()
      await assert.rejects(bounded(task), { name: 'AbortError' })
    } else {
      last().res.end('data: completed 🐝')
      const result = await bounded(task)
      assert.deepEqual(result.events.map(e => e.data), ['ready', 'completed 🐝'])
      assert.equal(result.truncated, false)
    }
    await bounded(last().closed)
    assert.equal(getEventListeners(control.signal, 'abort').length, 0)
  }

  const control = new AbortController()
  const pending = fetchResponse(request('/waiting'), control.signal)
  const waiting = await bounded(Promise.race([accepted.promise, pending]))
  control.abort()
  await assert.rejects(bounded(pending), { name: 'AbortError' })
  await bounded(waiting.closed)
  const count = requests.length
  await assert.rejects(fetchResponse(request('/unexpected'), control.signal), { name: 'AbortError' })
  assert.equal(requests.length, count)
  assert.equal(getEventListeners(control.signal, 'abort').length, 0)
  console.log('PASS explicit HTTP headers, omitted defaults, direct SSE, truncation and cancellation')
} finally {
  const stopped = once(server, 'close')
  server.close()
  server.closeAllConnections()
  await bounded(stopped)
}
