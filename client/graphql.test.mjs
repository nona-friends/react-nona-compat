import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadRequest, saveRequest } from './bru.js'
import { resolveRequest } from './environment.js'
import { exchange, fetchResponse } from './http.js'

const dir = mkdtempSync(join(tmpdir(), 'nona-graphql-'))
const path = join(dir, 'request.bru')
const read = () => readFileSync(path, 'utf8')
const rejected = error => ['BRU_UNSUPPORTED', 'BRU_INVALID'].includes(error.code)
const originalFetch = globalThis.fetch

// The block layout and default settings follow the pinned bruno-tests
// collection/graphql/mutation.bru. Extra rows exercise independent scopes.
const source = '\ufeff' + [
  'meta {', '  name: Create', '  type: graphql', '  seq: 3', '  tags: [', '    api', '  ]', '}', '',
  'post {', '  url: {{host}}/graphql', '  body: graphql', '  auth: inherit', '}', '',
  'headers {', '  X-Region: {{region}}', '  ~X-Disabled: {{unused}}', '}', '',
  'body:graphql {', '  mutation Create($id: ID!) {', '    create(id: $id, city: "{{city}}") {',
  '      success', '    }', '  }', '  ', '}', '',
  'body:graphql:vars {', '  {', '    // {{ignored}}', '    "id": {{id}},',
  '    "city": "{{city}}",', '    "link": "https://example.org/*a*/" /* note */', '  }', '}', '',
  'vars:pre-request {', '  id: 42', '}', '',
  'assert {', '  res.status: eq 200', '  res.body.data.create.success: eq true', '}', '',
  'settings {', '  encodeUrl: true', '  timeout: 0', '}'
].join('\r\n')
const options = { collection: true }
const env = { variables: [
  { name: 'host', value: 'https://example.org', enabled: true },
  { name: 'city', value: 'Казань "A"', enabled: true },
  { name: 'region', value: 'east', enabled: true }
] }

try {
  writeFileSync(path, source)
  assert.throws(() => loadRequest(path), rejected)
  const draft = loadRequest(path, options)
  assert.equal(draft.bodyType, 'graphql')
  assert.equal(draft.body, 'mutation Create($id: ID!) {\n  create(id: $id, city: "{{city}}") {\n    success\n  }\n}\n')
  assert.match(draft.graphqlVariables, /\/\/ \{\{ignored\}\}/)
  assert.equal(draft.variables[0].name, 'id')
  assert.equal(draft.assertions.length, 2)
  assert.deepEqual(saveRequest(path, draft, options), draft)
  assert.equal(read(), source)

  const calls = []
  const controller = new AbortController()
  globalThis.fetch = async (url, init) => {
    calls.push({ url, ...init })
    return new Response('{"data":{"create":{"success":true}}}', { status: 200 })
  }
  const wire = resolveRequest(draft, env)
  const reply = await exchange(wire, controller.signal)
  assert.equal(JSON.parse(reply.text).data.create.success, true)
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].url, 'https://example.org/graphql')
  assert.equal(calls[0].signal, controller.signal)
  assert.equal(calls[0].redirect, 'manual')
  assert.deepEqual(calls[0].headers, [['X-Region', 'east'], ['Content-Type', 'application/json'],
    ['User-Agent', 'bruno-runtime/2.0.0'], ['Accept', 'application/json, text/plain, */*'],
    ['Accept-Encoding', 'identity'], ['Connection', 'keep-alive']])
  assert.deepEqual(JSON.parse(calls[0].body), {
    query: draft.body.replace('{{city}}', 'Казань \\"A\\"'),
    variables: { id: 42, city: 'Казань "A"', link: 'https://example.org/*a*/' }
  })
  assert.deepEqual(loadRequest(path, options), draft)

  const query = 'query { __typename }'
  const changed = saveRequest(path, { ...draft, body: query, graphqlVariables: '' }, options)
  assert.doesNotMatch(read(), /body:graphql:vars/)
  assert.ok(read().endsWith(source.slice(source.indexOf('vars:pre-request'))))
  assert.equal(changed.graphqlVariables, '')
  const explicit = resolveRequest({ ...changed,
    headers: [{ name: 'Content-Type', value: 'application/graphql+json', enabled: true }],
    auth: { type: 'bearer', token: 'fixture' }
  }, env)
  const raw = await fetchResponse(explicit, controller.signal)
  assert.equal(raw.bodyUsed, false)
  await raw.text()
  assert.deepEqual(calls[1].headers, [['Content-Type', 'application/graphql+json'],
    ['Authorization', 'Bearer fixture'], ...calls[0].headers.slice(2)])
  assert.deepEqual(JSON.parse(calls[1].body), { query, variables: {} })

  const withVars = saveRequest(path, { ...changed, graphqlVariables: '{"id":1}' }, options)
  assert.equal(loadRequest(path, options).graphqlVariables, '{"id":1}')
  const before = read()
  for (const patch of [
    { method: 'GET' }, { bodyType: 'text' }, { graphqlVariables: undefined },
    { graphqlVariables: 'null' }, { graphqlVariables: '[]' }, { graphqlVariables: '/* open' },
    { graphqlVariables: '{invalid}' }, { graphqlVariables: 'a'.repeat(65536) }
  ]) assert.throws(() => saveRequest(path, { ...withVars, ...patch }, options), rejected)
  assert.equal(read(), before)
  for (const patch of [
    { body: '   ' }, { body: 'query { {{missing}} }' }, { graphqlVariables: '{"id": {{missing}}}' },
    { graphqlVariables: '{"id": {{id}}}', variables: [{ name: 'id', value: '1,"x":2', enabled: true }] }
  ]) assert.throws(() => resolveRequest({ ...withVars, ...patch }, env), rejected)
  assert.equal(calls.length, 2)

  const http = saveRequest(path, { ...withVars, graphqlVariables: '', bodyType: 'none', body: '' }, options)
  assert.match(read(), /type: http/)
  assert.doesNotMatch(read(), /body:graphql/)
  assert.equal(http.graphqlVariables, undefined)
  const restored = saveRequest(path, { ...http, bodyType: 'graphql', body: query, graphqlVariables: '{}' }, options)
  assert.match(read(), /type: graphql\r\n  seq: 3\r\n  tags:/)
  assert.ok(read().indexOf('body:graphql {') < read().indexOf('body:graphql:vars {'))
  assert.deepEqual(loadRequest(path, options), restored)
  assert.throws(() => saveRequest(path, draft, options), { code: 'BRU_CONFLICT' })

  for (const bad of [
    source.replace('type: graphql', 'type: http'), source.replace('body: graphql', 'body: json'),
    source.replace('timeout: 0', 'timeout: 100'), source + '\r\nbody:graphql:vars {\r\n  {}\r\n}',
    source + '\r\nscript:unsupported {\r\n  throw Error()\r\n}'
  ]) {
    writeFileSync(path, bad)
    assert.throws(() => loadRequest(path, options), rejected)
    assert.equal(read(), bad)
  }
  console.log('PASS Bruno GraphQL query, mutation, variables, transport and lossless edits')
} finally {
  globalThis.fetch = originalFetch
  rmSync(dir, { recursive: true, force: true })
}
