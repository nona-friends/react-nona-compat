import assert from 'node:assert/strict'
import { getEventListeners, once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadCollection } from './collection.js'
import { loadEnvironment } from './environment.js'
import { runCollection, selectEntries } from './runner.js'

const directory = mkdtempSync(join(tmpdir(), 'nona-collection-runner-'))
const received = []
const disconnected = new Set()
const pending = new Map()
let firstInFlight = false
let overlapping = false

const server = createServer((req, res) => {
  const route = req.url
  received.push(route)
  if (firstInFlight) overlapping = true
  res.setHeader('Connection', 'close')
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('X-Runner', 'fixture')
  if (route === '/first') {
    firstInFlight = true
    res.writeHead(201)
    res.write('{"ok":')
    setTimeout(() => {
      firstInFlight = false
      res.end('true}')
    }, 25)
    return
  }
  if (route === '/stall' || route === '/abort') {
    const event = pending.get(route)
    res.once('close', () => {
      disconnected.add(route)
      event.closed.resolve()
    })
    // Exercise a deadline after headers and explicit cancellation before them.
    if (route === '/stall') res.write('{"partial":')
    event.started.resolve()
    return
  }
  res.statusCode = route === '/http-error' ? 422 : 200
  res.end('{"ok":false}')
})

function write(file, source) {
  const path = join(directory, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, source)
}

function request(file, route, seq, tag, extra = '') {
  write(file + '.bru', [
    'meta {', '  name: ' + route, '  type: http', '  seq: ' + seq,
    '  tags: [', '    ' + tag, '  ]', '}', '',
    'get {', '  url: {{origin}}/' + route, '  body: none', '  auth: none', '}', '', extra
  ].join('\n'))
}

async function bounded(operation) {
  let timer
  try {
    const guard = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Runner or transport failed to settle')), 4000)
    })
    return await Promise.race([operation, guard])
  } finally {
    clearTimeout(timer)
  }
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  write('bruno.json', JSON.stringify({ name: 'Runner fixture', type: 'collection', version: '1' }))
  write('environments/CI.bru', 'vars {\n  origin: http://127.0.0.1:' + server.address().port + '\n}\n')
  write('API/folder.bru', 'meta {\n  name: API\n  tags: [\n    smoke\n  ]\n}\n')
  // File names deliberately disagree with the declared sequence.
  request('API/z', 'first', 1, 'happy', [
    'assert {', '  res.status: eq 201', '  res.body.ok: eq true',
    '  res.headers["x-runner"]: eq fixture', '  ~res.status: eq 500', '}'
  ].join('\n'))
  request('API/a', 'http-error', 2, 'negative')
  request('API/b', 'bad-check', 3, 'negative', 'assert {\n  res.status: eq 201\n  res.body.ok: eq false\n}')
  request('API/c', 'last', 4, 'happy')
  request('API/d', 'skip-me', 5, 'slow')
  write('Blocked/folder.bru', 'auth {\n  mode: bearer\n}\n')
  request('Blocked/child', 'blocked', 1, 'invalid')
  request('Unsupported/script', 'script', 1, 'invalid', 'script:pre-request {\n  throw Error("never run")\n}')
  request('Timing/timeout', 'stall', 1, 'timing')
  request('Timing/abort', 'abort', 2, 'timing')

  const collection = loadCollection(directory)
  const entries = collection.requests
  const before = structuredClone(entries)
  const environment = loadEnvironment(collection.environments[0].path)
  const cases = selectEntries(entries, ['smoke'], ['slow'])
  const invalid = selectEntries(entries, ['invalid'], [])
  const [stall, abort] = selectEntries(entries, ['timing'], [])
  const names = rows => rows.map(row => row.relative)
  assert.deepEqual(names(cases), ['API/z.bru', 'API/a.bru', 'API/b.bru', 'API/c.bru'])
  assert.deepEqual(names(invalid), ['Blocked/child.bru', 'Unsupported/script.bru'])
  assert.ok(invalid[0].blockedReason)
  assert.deepEqual(selectEntries(entries, ['happy', 'negative'], ['slow']), cases)
  assert.deepEqual(selectEntries(entries, [], []), entries)
  assert.deepEqual(selectEntries(entries, ['happy'], ['smoke']), [])

  async function run(rows, options = {}, observe = () => {}) {
    const start = received.length
    const results = []
    const signal = options.signal ?? new AbortController().signal
    const state = await bounded(runCollection(rows, { environment, ...options, signal }, result => {
      results.push(result)
      observe(result)
    }))
    assert.equal(getEventListeners(signal, 'abort').length, 0)
    return { state, results, calls: received.slice(start) }
  }

  const batch = await run(cases, { iterations: 2 })
  assert.equal(batch.state, 'Completed')
  assert.equal(overlapping, false)
  const routes = ['/first', '/http-error', '/bad-check', '/last']
  assert.deepEqual(batch.calls, [...routes, ...routes])
  assert.deepEqual(batch.results.map(r => [r.iteration, r.index, r.entry.relative, r.status, r.outcome]),
    [1, 2].flatMap(iteration => [
      [iteration, 0, 'API/z.bru', 201, 'passed'],
      [iteration, 1, 'API/a.bru', 422, 'passed'],
      [iteration, 2, 'API/b.bru', 200, 'failed'],
      [iteration, 3, 'API/c.bru', 200, 'passed']
    ]))
  assert.ok(batch.results.every(r => Number.isFinite(r.elapsed) && r.elapsed >= 0))
  assert.deepEqual(batch.results[0].checks.map(c => c.passed), [true, true, true])
  assert.deepEqual(batch.results[1].checks, [])
  assert.deepEqual(batch.results[2].checks.map(c => c.passed), [false, true])
  assert.ok(batch.results[2].checks[0].name.includes('res.status'))

  const stopped = await run(cases, { iterations: 2, stopOnFailure: true })
  assert.equal(stopped.state, 'Stopped')
  assert.deepEqual(stopped.calls, routes.slice(0, 3))
  const errors = await run([...invalid, cases[3]])
  assert.equal(errors.state, 'Completed')
  assert.deepEqual(errors.calls, ['/last'])
  assert.deepEqual(errors.results.map(r => [r.status, r.outcome]), [[0, 'error'], [0, 'error'], [200, 'passed']])
  const blocked = await run([...invalid, cases[3]], { stopOnFailure: true })
  assert.equal(blocked.state, 'Stopped')
  assert.equal(blocked.results.length, 1)
  assert.deepEqual(blocked.calls, [])

  for (const route of ['/stall', '/abort']) {
    pending.set(route, { started: Promise.withResolvers(), closed: Promise.withResolvers() })
  }
  const deadline = await run([stall, cases[3]], { timeout: 500 })
  assert.equal(deadline.state, 'Completed')
  assert.deepEqual(deadline.calls, ['/stall', '/last'])
  assert.deepEqual(deadline.results.map(r => [r.status, r.outcome]), [[0, 'timeout'], [200, 'passed']])
  await bounded(pending.get('/stall').closed.promise)

  const active = new AbortController()
  const inFlight = run([abort, cases[3]], { signal: active.signal })
  await bounded(pending.get('/abort').started.promise)
  active.abort()
  assert.deepEqual(await inFlight, { state: 'Cancelled', results: [], calls: ['/abort'] })
  await bounded(pending.get('/abort').closed.promise)
  assert.deepEqual(disconnected, new Set(['/stall', '/abort']))
  assert.deepEqual(await run(cases, { signal: active.signal }), { state: 'Cancelled', results: [], calls: [] })

  const delayed = new AbortController()
  const paused = await run(cases, { signal: delayed.signal, delay: 10000 }, () => {
    // Defer until the runner has installed its pause listener.
    setImmediate(() => delayed.abort())
  })
  assert.equal(paused.state, 'Cancelled')
  assert.deepEqual(paused.calls, ['/first'])
  assert.equal(paused.results.length, 1)
  const altered = await run([cases[3]], { iterations: 3 }, () => {
    request('API/c', 'changed-target', 4, 'skip-me')
  })
  assert.match(altered.state, /Files changed/)
  assert.deepEqual(altered.calls, ['/last'])
  assert.equal(altered.results.at(-1).outcome, 'error')
  const changed = await run([cases[3]])
  assert.match(changed.state, /Files changed/)
  assert.deepEqual(changed.calls, [])
  write('API/folder.bru', 'script:pre-request {\n  throw Error("new")\n}')
  assert.match((await run([cases[0]])).state, /Files changed/)
  assert.deepEqual(entries, before)
  console.log('PASS runner order, tags, assertions, failures, deadlines, cancellation and socket cleanup')
} finally {
  server.closeAllConnections()
  if (server.listening) await new Promise(resolve => server.close(resolve))
  rmSync(directory, { recursive: true, force: true })
}
