import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { getEventListeners, once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { loadRequest } from './bru.js'
import { scriptedExchange } from './scripts.js'

const executable = fileURLToPath(new URL('../out/bruno-script', import.meta.url))
const fixtures = new URL('./upstream/packages/bruno-tests/collection/scripting/api/', import.meta.url)
const secret = 'synthetic-private-value'
const sent = []
const started = Promise.withResolvers()
const closed = Promise.withResolvers()
const server = createServer((req, res) => {
  res.setHeader('Connection', 'close')
  const record = { path: req.url, method: req.method, headers: req.headers, body: '' }
  sent.push(record)
  if (req.url === '/hold') {
    res.once('close', closed.resolve)
    started.resolve()
    return
  }
  req.setEncoding('utf8')
  req.on('data', chunk => { record.body += chunk })
  req.on('end', () => {
    if (req.url === '/items/7') {
      res.writeHead(201, { 'Content-Type': 'application/json', 'X-Receipt': 'received' })
      res.end('{"id":42,"active":false}')
    } else if (req.url === '/large') res.end('x'.repeat(32769))
    else if (req.url === '/ping') res.end('pong')
    else res.writeHead(404).end()
  })
})
const other = createServer((req, res) => {
  sent.push({ path: 'other origin' })
  res.writeHead(403).end()
})

async function listen(service) {
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  return 'http://127.0.0.1:' + service.address().port
}

async function bounded(promise) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Script or HTTP exchange failed to settle')), 6000)
    })])
  } finally {
    clearTimeout(timer)
  }
}

const ping = { method: 'GET', url: '{{host}}/ping', headers: [], body: '', bodyType: 'none' }
function scope(id) {
  // Each segment declares the same local. Only runtime variables may cross scopes.
  return {
    name: id, scope: id === 'C' ? 'collection' : 'folder',
    pre: `const id = '${id}'; await Promise.resolve()
      bru.setVar('order', (bru.getVar('order') || '') + id)
      req.setHeader('X-Order', bru.getVar('order'))`,
    post: `const id = '${id}'; test('post ' + id, () => expect(res.status).to.equal(200))`,
    tests: `const id = '${id}'; test('test ' + id, () => expect(res.getBody()).to.equal('pong'))`
  }
}

try {
  const host = await listen(server)
  const target = await listen(other)
  const environment = { variables: [{ name: 'host', value: host, enabled: true }] }
  const send = (draft, options) => bounded(scriptedExchange(draft, { executable, environment, enabled: true, ...options }))
  const runtime = new Map()

  // Exercise the original .bru files, including a value passed between requests.
  for (const name of ['bru/setVar', 'bru/getVar', 'req/setHeader', 'req/getMethod', 'res/getStatus']) {
    const draft = loadRequest(fileURLToPath(new URL(name + '.bru', fixtures)))
    const before = structuredClone(draft)
    const result = await send(draft, { runtime })
    assert.equal(result.status, 200)
    assert.equal(sent.at(-1).path, '/ping')
    assert.deepEqual(result.checks.map(c => c.passed), name.startsWith('bru/') ? [true] : [true, true, true])
    if (name === 'req/setHeader') assert.equal(sent.at(-1).headers.bruno, 'is-the-future')
    assert.deepEqual(draft, before)
  }
  assert.equal(runtime.get('testSetVar'), 'bruno-test-87267')
  assert.equal(sent.length, 5)

  const inheritedAuth = { type: 'apikey', placement: 'header', key: 'X-Scope', value: '{{team}}' }
  for (const remove of [true, false]) {
    const draft = { ...ping, inherit: true, scripts: {
      pre: `expect(req.getAuthMode()).to.equal('apikey')
        expect(req.getHeader('X-Scope')).to.equal('{{team}}')
        ${remove ? "req.deleteHeader('X-Scope')" : "req.setHeader('X-Scope', 'new-{{team}}')"}
        expect(req.getAuthMode()).to.equal('${remove ? 'none' : 'apikey'}')`,
      tests: `test('wire key', () => expect(req.getHeader('X-Scope')).to.equal(${remove ? 'undefined' : "'new-local'"}))`
    } }
    const result = await send(draft, { entry: { inheritedAuth, variables: [{ name: 'team', value: 'local' }] } })
    assert.deepEqual(result.checks.map(c => c.passed), [true])
    assert.equal(sent.at(-1).headers['x-scope'], remove ? undefined : 'new-local')
    assert.equal(inheritedAuth.value, '{{team}}')
  }
  const manual = await send({ ...ping, scripts: {
    pre: `req.setHeader('Authorization', 'Basic demo')
      expect(req.getAuthMode()).to.equal('basic')
      req.setHeader('Authorization', 'Bearer sample')`,
    tests: "test('manual bearer', () => expect(req.getAuthMode()).to.equal('bearer'))"
  } })
  assert.deepEqual(manual.checks.map(c => c.passed), [true])
  const mixed = await send({ ...ping, scripts: {
    pre: "req.setHeader('Authorization', 'Bearer demo')",
    tests: "test('inherited bearer', () => expect(req.getAuthMode()).to.equal('bearer'))"
  } }, { entry: { inheritedHeaders: [{ name: 'authorization', value: 'Basic initial' }] } })
  assert.deepEqual(mixed.checks.map(c => c.passed), [true])
  assert.equal(sent.at(-1).headers.authorization, 'Bearer demo')
  const replaced = await send({ ...ping, inherit: true, scripts: {
    pre: `req.deleteHeader('x-scope')
      req.setHeader('x-SCOPE', 'replacement')
      expect(req.getAuthMode()).to.equal('apikey')`,
    tests: "test('API key restored', () => expect(req.getAuthMode()).to.equal('apikey'))"
  } }, { entry: { inheritedAuth } })
  assert.deepEqual(replaced.checks.map(c => c.passed), [true])
  assert.equal(sent.at(-1).headers['x-scope'], 'replacement')
  for (const inheritedAuth of [{ type: 'bearer', token: 'test' }, { type: 'basic', username: 'test', password: 'pass' }]) {
    const stripped = await send({ ...ping, inherit: true, method: 'POST', bodyType: 'json', body: '{}', scripts: {
      pre: `req.deleteHeaders(['authorization', 'content-TYPE'])
        expect(req.getAuthMode()).to.equal('none')`
    } }, { entry: { inheritedAuth } })
    assert.equal(stripped.status, 200)
    assert.equal(sent.at(-1).headers.authorization, undefined)
    assert.equal(sent.at(-1).headers['content-type'], undefined)
    assert.equal(sent.at(-1).body, '{}')
  }

  const scoped = { collectionVariables: [{ name: 'team', value: 'root' }],
    variables: [{ name: 'team', value: 'child', scope: 'folder' }] }
  const changed = await send({ ...ping, method: 'POST', bodyType: 'json', body: '{}', scripts: {
    pre: `req.setMethod('post')
      req.setBody(JSON.stringify({ id: 7 }))
      expect(bru.interpolate('{{team}}')).to.equal('child')
      expect(bru.getCollectionVar('team')).to.equal('root')`,
    tests: 'test("first", () => {}); throw Error("do not leak")'
  } }, { entry: scoped })
  assert.equal(changed.method, 'POST')
  assert.equal(sent.at(-1).headers['content-type'], 'application/json')
  assert.deepEqual(changed.checks.map(c => c.passed), [true, false])

  for (const scriptFlow of ['sandwich', 'sequential']) {
    const entry = { scriptFlow, scripts: ['C', 'F', 'I'].map(scope) }
    const draft = { ...ping, scripts: scope('R'), assertions: [{ name: 'res.status', value: 'eq 200', enabled: true }] }
    const result = await send(draft, { entry })
    const order = Array.from(scriptFlow === 'sandwich' ? 'RIFC' : 'CFIR')
    assert.equal(sent.at(-1).headers['x-order'], 'CFIR')
    assert.deepEqual(result.checks.map(c => c.name), [
      ...order.map(id => 'post ' + id), 'res.status: eq', ...order.map(id => 'test ' + id)
    ])
    assert.ok(result.checks.every(c => c.passed))
  }

  const response = await send({
    ...ping, method: 'POST', url: '{{host}}/items/{{item}}',
    variables: [{ name: 'item', value: 'request', enabled: true }],
    scripts: {
      pre: `bru.setVar('item', 7)
        req.setBody({ number: bru.getVar('item'), label: 'Казань 🐝' })
        test('isolated', () => {
          for (const kind of [typeof process, typeof require, typeof fetch, typeof std, typeof os])
            expect(kind).to.equal('undefined')
        })`,
      post: `test('async', async () => {
          await Promise.resolve()
          expect(res.getHeader('X-Receipt')).to.equal('received')
          bru.setVar('record', res.getBody())
        })`,
      tests: `test('typed', () => expect(bru.getVar('record')).to.eql({ id: 42, active: false }))`
    }
  }, { runtime })
  assert.equal(response.status, 201)
  assert.deepEqual(response.checks.map(c => c.passed), [true, true, true])
  assert.deepEqual(JSON.parse(sent.at(-1).body), { number: 7, label: 'Казань 🐝' })
  assert.deepEqual(runtime.get('record'), { id: 42, active: false })
  assert.equal(runtime.get('item'), 7)
  const next = await send({ ...ping, scripts: {
    pre: "req.setHeader('X-Record', bru.getVar('record').id)",
    tests: "test('types', () => expect(bru.getVar('record').active).to.equal(false))"
  } }, { runtime })
  assert.equal(sent.at(-1).headers['x-record'], '42')
  assert.deepEqual(next.checks.map(c => c.passed), [true])

  for (const scripts of [
    { post: `throw Error('${secret}')`, tests: "test('still ran', () => expect(res.status).to.equal(200))" },
    { tests: `throw Error('${secret}')` },
    { tests: `test('mismatch', async () => { await Promise.resolve(); expect(res.body).to.equal('${secret}') })` }
  ]) {
    const result = await send({ ...ping, scripts })
    assert.equal(result.status, 200)
    assert.deepEqual(result.checks.map(c => c.passed), scripts.post ? [false, true] : [false])
    assert.ok(!JSON.stringify(result).includes(secret))
  }
  const large = await send({ ...ping, url: host + '/large', scripts: { post: 'bru.setVar("partial", true)' } }, { runtime })
  assert.ok(large.truncated && !runtime.has('partial'))
  assert.deepEqual(large.checks.map(c => c.passed), [false])

  const count = sent.length
  async function refused(scripts, options) {
    await assert.rejects(send({ ...ping, scripts }, options), error =>
      error.code === 'BRU_INVALID' && !error.message.includes(secret))
    assert.equal(sent.length, count)
  }
  await refused({ tests: 'test("disabled", () => {})' }, { enabled: false })
  await refused({ pre: "req.setHeader('X-Team',bru.interpolate('{{team}}'))" }, {
    entry: { variables: scoped.collectionVariables },
    environment: { variables: [...environment.variables, { name: 'team', secret: true, enabled: true, value: '' }] }
  })
  await refused(undefined, { enabled: false, entry: { scripts: [scope('C')] } })
  await refused({ pre: `console.log('${secret}'); throw Error('${secret}')` })
  await refused({ pre: `req.setUrl('${target}/changed')` })
  await refused({ pre: `bru.setVar('host', '${target}')` })
  await refused({ pre: `req.setHeader('Authorization', '${secret}')` }, { trace: true })
  await refused({ pre: 'for (;;) {}' })
  await refused({ pre: 'new ArrayBuffer(80 * 1024 * 1024)' })
  await refused({ pre: 'await new Promise(() => {})' })
  await refused({ pre: 'bru.setVar("never", true)' }, { signal: AbortSignal.abort() })

  // Reject an in-flight helper, then abort an HTTP request before any headers.
  const beforeSend = new AbortController()
  const child = refused({ pre: 'for (;;) {}' }, { signal: beforeSend.signal })
  assert.ok(getEventListeners(beforeSend.signal, 'abort').length > 0)
  beforeSend.abort()
  await child
  assert.equal(getEventListeners(beforeSend.signal, 'abort').length, 0)
  const controller = new AbortController()
  const waiting = send({ ...ping, url: host + '/hold', scripts: { post: 'bru.setVar("late", true)' } },
    { runtime, signal: controller.signal })
  const cancelled = assert.rejects(waiting)
  await bounded(started.promise)
  controller.abort()
  await cancelled
  await bounded(closed.promise)
  assert.equal(sent.length, count + 1)
  assert.ok(!runtime.has('late'))

  // Verify the helper's actual pipes, including diagnostics hidden by execFile.
  const input = { request: { ...ping, headers: {} }, runtime: [], environment: [], collection: [], locals: [] }
  for (const fail of [false, true]) {
    const sources = [`console.log('${secret}'); console.error('${secret}');` + (fail ? `throw Error('${secret}')` : '')]
    const run = spawnSync(executable, [], { input: JSON.stringify({ ...input, sources }), encoding: 'utf8',
      env: {}, timeout: 5000 })
    assert.ifError(run.error)
    assert.ok(!run.stdout.includes(secret) && !run.stderr.includes(secret))
    assert.equal(run.status === 0, !fail)
    if (fail) assert.equal(run.stdout, '')
    else assert.deepEqual(JSON.parse(run.stdout).checks, [])
  }
  console.log('PASS pinned Bruno scripts, isolated QuickJS, flow order, runtime values, checks and cancellation')
} finally {
  for (const service of [server, other]) {
    service.closeAllConnections()
    if (service.listening) await new Promise(resolve => service.close(resolve))
  }
}
