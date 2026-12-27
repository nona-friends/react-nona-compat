import assert from 'node:assert/strict'
import { once } from 'node:events'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyApiKey } from './auth.js'
import { encodeBru, loadRequest, readAuthBlock, saveRequest } from './bru.js'
import { resolveRequest } from './environment.js'
import { exchange, traceAllowed } from './http.js'

const dir = mkdtempSync(join(tmpdir(), 'nona-apikey-'))
const file = join(dir, 'request.bru')
const read = () => readFileSync(file, 'utf8')
const rejected = error => ['BRU_INVALID', 'BRU_UNSUPPORTED'].includes(error.code)
function fixture(name) {
  const path = new URL('./upstream/e2e/tests/auth/apikey/fixtures/collections/apikey-auth-mode-test/' +
    'dynamic-' + name + '-key.bru', import.meta.url)
  copyFileSync(path, file)
  const request = loadRequest(file)
  assert.deepEqual(saveRequest(file, request), request)
  assert.deepEqual(readFileSync(file), readFileSync(path))
  assert.equal(request.auth.type, 'apikey')
  assert.equal(request.auth.key, '{{api_key_' + name + '_name}}')
  assert.equal(request.auth.value, '{{api_key_value}}')
  return request
}

const calls = []
const server = createServer(async (req, res) => {
  const chunks = []
  for await (const part of req) chunks.push(part)
  calls.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() })
  res.setHeader('Content-Type', 'application/json')
  res.end('{"data":{"ok":true}}')
})

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const root = 'http://127.0.0.1:' + server.address().port
  const signal = AbortSignal.timeout(8000)
  const header = fixture('header')
  assert.equal(header.auth.placement, 'header')
  const url = root + '/ping?keep=a%20b'
  const shadow = { name: 'x-api-key', value: '{{ignored}}', enabled: false }
  const wire = resolveRequest({ ...header, url, headers: [shadow] })
  assert.deepEqual(wire.auth, { type: 'apikey', key: 'X-API-Key', value: 'secret-key-value', placement: 'header' })
  assert.equal(traceAllowed(wire), false)
  await assert.rejects(exchange(wire, signal, true), /Trace requires/)
  await exchange(wire, signal)
  assert.equal(calls[0].headers['x-api-key'], 'secret-key-value')
  assert.equal(calls[0].url, '/ping?keep=a%20b')
  assert.deepEqual(wire.headers, [])
  const conflict = { name: '{{api_key_header_name}}', value: 'other', enabled: true }
  assert.throws(() => resolveRequest({ ...header, headers: [conflict] }), rejected)
  await assert.rejects(exchange({ ...wire, headers: [{ ...shadow, value: 'other', enabled: true }] }, signal), rejected)

  const query = fixture('query')
  assert.equal(query.auth.placement, 'queryparams')
  const resolved = resolveRequest({ ...query, url })
  assert.equal(traceAllowed(resolved), false)
  await assert.rejects(exchange(resolved, signal, true), /Trace requires/)
  await exchange(resolved, signal)
  assert.equal(calls[1].url, '/ping?keep=a%20b&api_key=secret-key-value')
  assert.equal(calls[1].headers['x-api-key'], undefined)
  assert.equal(resolved.url, url)
  assert.throws(() => resolveRequest({ ...query, url: url + '&api%5Fkey' }), rejected)
  assert.throws(() => applyApiKey(resolved.auth, [], url + '&api_key=x&api_key=y'), rejected)
  const special = { ...resolved.auth, key: 'key +&', value: 'α+&=? #%' }
  const encoded = 'key+%2B%26=%CE%B1%2B%26%3D%3F+%23%25'
  for (const [base, expected] of [['/a', '/a?'], ['/a?', '/a?'], ['/a?p=1&', '/a?p=1&']]) {
    assert.equal(applyApiKey(special, [], root + base).url, root + expected + encoded)
  }
  assert.throws(() => applyApiKey(special, [], url + '&key+%2B%26='), rejected)

  const gql = saveRequest(file, { ...query, url, method: 'POST', bodyType: 'graphql', body: 'query { ok }',
    graphqlVariables: '{}', auth: special })
  assert.equal(gql.scripts.tests, query.scripts.tests)
  assert.deepEqual(loadRequest(file).auth, special)
  await exchange(resolveRequest(gql), signal)
  assert.equal(calls[2].url, '/ping?keep=a%20b&' + encoded)
  assert.equal(calls[2].method, 'POST')
  assert.equal(calls[2].headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(calls[2].body), { query: gql.body, variables: {} })
  const edited = saveRequest(file, { ...gql, auth: wire.auth })
  assert.match(read(), /auth:apikey \{\n  key: X-API-Key\n  value: secret-key-value\n  placement: header\n\}/)
  await exchange(resolveRequest(edited), signal)
  assert.equal(calls[3].headers['x-api-key'], 'secret-key-value')
  assert.equal(calls[3].url, '/ping?keep=a%20b')
  assert.equal(calls.length, 4)

  const before = read()
  for (const patch of [
    { key: '' }, { value: '' }, { key: 'bad name' }, { key: 'Host' }, { key: 'Content-Length' },
    { key: '__proto__' }, { key: 'content-type' }, { placement: 'query' }, { placement: '' },
    { key: 'k'.repeat(1025) }, { value: '😀'.repeat(1025), placement: 'queryparams' },
    { value: 'x\0' }, { value: 'x\r\nFake: 1' }, { value: '\ud800' }, { value: ' x' }, { token: 'extra' }
  ]) assert.throws(() => saveRequest(file, { ...edited, auth: { ...edited.auth, ...patch } }), rejected)
  assert.equal(read(), before)
  for (const value of ['Host', 'bad name', 'Transfer-Encoding']) {
    const variables = [{ name: 'api_key_header_name', value }, { name: 'api_key_value', value: 'fixture' }]
    assert.throws(() => resolveRequest({ ...header, variables }), rejected)
  }
  assert.throws(() => resolveRequest({ ...header, variables: [] }), rejected)
  const plain = saveRequest(file, { ...edited, auth: undefined })
  assert.equal(plain.auth, undefined)
  assert.doesNotMatch(read(), /auth:apikey/)
  for (const broken of [
    before.replace('auth: apikey', 'auth: none'), before.replace('auth: apikey', 'auth: bearer'),
    before.replace('  placement: header\n', ''), before.replace('  placement: header', '  placement: query'),
    before.replace('  placement: header', '  key: X-Other\n  placement: header'),
    before + '\nauth:basic {\n  username: test\n  password: demo\n}\n'
  ]) {
    writeFileSync(file, broken)
    assert.throws(() => loadRequest(file), rejected)
  }

  const parent = encodeBru({ auth: header.auth }, 1, true)
  assert.match(parent, /^auth \{\n  mode: apikey\n\}\n\nauth:apikey \{/)
  assert.deepEqual(readAuthBlock('apikey', parent.split('auth:apikey {\n')[1].split('\n}')[0].split('\n')), header.auth)
  assert.match(encodeBru({ name: 'Child', auth: { type: 'none' } }, 1), /auth \{\n  mode: none\n\}/)
  assert.throws(() => encodeBru({ name: 'Child', auth: header.auth, inherit: true }, 1), rejected)
  assert.throws(() => encodeBru({ auth: { ...header.auth, value: 'x\n}' } }, 1, true), rejected)
  console.log('PASS pinned API key templates, .bru round trips, HTTP and GraphQL wire placement, conflicts and trace refusal')
} finally {
  server.closeAllConnections()
  if (server.listening) await new Promise(resolve => server.close(resolve))
  rmSync(dir, { recursive: true, force: true })
}
