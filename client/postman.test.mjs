import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { encodeBru } from './bru.js'
import { resolveRequest } from './environment.js'
import { withInheritedAuth } from './collection.js'
import { exportPostman, importPostman } from './postman.js'

const schema = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
const fixture = name => JSON.parse(readFileSync(new URL('./upstream/e2e/tests/import/' + name, import.meta.url), 'utf8'))
const rejected = e => ['BRU_UNSUPPORTED', 'BRU_INVALID'].includes(e.code)
function roundTrip(raw) {
  const before = structuredClone(raw)
  const tree = importPostman(raw)
  const copy = structuredClone(tree)
  const output = exportPostman(tree)
  assert.equal(output.info.schema, schema)
  assert.deepEqual(importPostman(JSON.parse(JSON.stringify(output))), tree)
  assert.deepEqual(tree, copy)
  assert.deepEqual(raw, before)
  return tree
}

// Pinned Bruno browser fixtures, read only. No requests go to these hosts.
const v20 = roundTrip(fixture('postman/fixtures/postman-v20.json'))
assert.equal(v20.items[0].request.url, 'https://jsonplaceholder.typicode.com/posts')
const v21 = roundTrip({ collection: fixture('postman/fixtures/postman-v21.json') })
assert.equal(v21.items[0].request.url, '{{baseUrl}}/users?page=1')
assert.equal(v21.items[0].request.headers[0].value, 'Bearer {{token}}')
assert.equal(v21.items[1].request.bodyType, 'json')
assert.equal(JSON.parse(v21.items[1].request.body).name, 'John Doe')
assert.equal(v21.variables[0].value, 'https://api.example.com')
assert.match(v21.docs, /v2\.1/)
const sample = roundTrip(fixture('test-data/sample-postman.json'))
assert.equal(sample.items[1].request.method, 'POST')
assert.equal(sample.items[1].request.bodyType, 'json')

const raw = {
  info: { schema: schema.replace('getpostman', 'postman'), name: 'Orders' },
  variable: [
    { key: 'base', value: 'http://127.0.0.1:4040' }, { key: 'page', value: 2 },
    { key: 'unused', value: false, disabled: true }, { key: 'key', value: 'local-fixture' }
  ],
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{key}}', type: 'string' }] },
  item: [{
    name: 'Reports', description: { type: 'text/markdown', content: 'Nested' }, auth: null,
    item: [{
      name: 'Page', request: {
        method: 'get', description: 'Request docs', auth: null,
        url: { raw: '{{base}}/items?q=green%20tea&tag=a&tag=b&unused=no&page={{page}}&flag',
          query: [
            { key: 'q', value: 'green tea' }, { key: 'tag', value: 'a' }, { key: 'tag', value: 'b' },
            { key: 'unused', value: 'no', disabled: true }, { key: 'page', value: '{{page}}' },
            { key: 'flag', value: null }
          ] },
        header: ['Accept: application/json', { key: 'X-Skip', value: '{{unused}}', disabled: true }]
      }
    }, {
      name: 'Graph', request: {
        url: { protocol: 'http', host: ['127', '0', '0', '1'], port: '4040', path: ['api', 'graphql'] },
        auth: { type: 'noauth' }, method: 'POST',
        body: { mode: 'graphql', graphql: { query: 'query Page($id: Int) { user(id: $id) { name } }',
          variables: '{"id":{{page}}}' } }
      }
    }]
  }, {
    name: 'Legacy', auth: { type: 'basic', basic: { username: 'tester', password: '{{key}}' } },
    item: [{ name: 'Message', request: {
      url: '{{base}}/write', method: 'PUT', header: 'X-Note: a:b\r\nX-Page: {{page}}',
      body: { mode: 'raw', raw: 'first\r\nsecond', options: { raw: { language: 'text' } } }
    } }]
  }, { name: 'URL only', request: 'https://example.org/one?flag&a=b=c' }]
}
const tree = roundTrip(raw)
const [page, graph] = tree.items[0].items
assert.equal(tree.items[0].docs, 'Nested')
assert.equal(page.request.docs, 'Request docs')
assert.deepEqual(page.request.query, [{ name: 'unused', value: 'no', enabled: false }])
const wire = (req, inheritedAuth = tree.auth) => resolveRequest(withInheritedAuth(req, { inheritedAuth }), null, tree.variables)
assert.equal(tree.items[0].inherit, true)
assert.equal(page.request.inherit, true)
assert.equal(page.request.auth, undefined)
assert.equal(graph.request.inherit, undefined)
const query = wire(page.request)
assert.equal(query.url, 'http://127.0.0.1:4040/items?q=green%20tea&tag=a&tag=b&page=2&flag')
assert.deepEqual(query.headers, [{ name: 'Accept', value: 'application/json', enabled: true }])
assert.deepEqual(query.auth, { type: 'bearer', token: 'local-fixture' })
assert.deepEqual(tree.variables[2], { name: 'unused', value: 'false', enabled: false })
assert.match(encodeBru(page, 1), /params:query \{\n  ~unused: no\n\}/)
assert.match(encodeBru(page, 1), /  ~X-Skip: \{\{unused\}\}/)
assert.equal(wire(graph.request).url, 'http://127.0.0.1:4040/api/graphql')
assert.equal(wire(graph.request).auth, undefined)
assert.equal(wire(graph.request).graphqlVariables, '{"id":2}')
assert.match(encodeBru(graph, 2), /body:graphql:vars/)
const legacy = tree.items[1].items[0].request
assert.equal(legacy.body, 'first\nsecond')
assert.equal(legacy.headers[0].value, 'a:b')
assert.deepEqual(wire(legacy, tree.items[1].auth).auth, { type: 'basic', username: 'tester', password: 'local-fixture' })
assert.equal(tree.items[2].request.method, 'GET')
const exported = exportPostman(tree)
assert.deepEqual(exportPostman({ ...tree, environments: [], scriptFlow: 'sandwich' }), exported)
assert.deepEqual(exported.item[1].auth.basic, [
  { key: 'username', value: 'tester', type: 'string' }, { key: 'password', value: '{{key}}', type: 'string' }
])
assert.equal(exported.item[0].item[0].request.url.query.at(-1).disabled, true)
assert.equal(exported.item[0].item[0].request.header[1].disabled, true)
assert.equal(exported.auth.bearer[0].value, '{{key}}')
assert.equal(exported.item[0].auth, undefined)
assert.equal(exported.item[0].item[0].request.auth, undefined)
assert.equal(exported.item[1].item[0].request.auth, undefined)
assert.deepEqual(exported.item[0].item[1].request.auth, { type: 'noauth' })
assert.deepEqual(exportPostman({ ...tree, items: tree.items.map((item, i) => ({ ...item, seq: 3 - i })) })
  .item.map(i => i.name), ['URL only', 'Legacy', 'Reports'])

const first = data => data.item[0].item[0]
// Match Bruno's converter: omitHeaders is per item in both Postman versions.
// Keep explicit request headers independent from suppressed system defaults.
const suppressed = structuredClone(raw)
first(suppressed).protocolProfileBehavior = {
  disabledSystemHeaders: { 'user-agent': true, accept: true, 'content-type': false }
}
const suppressedTree = roundTrip(suppressed)
const suppressedReq = suppressedTree.items[0].items[0].request
assert.deepEqual(suppressedReq.omitHeaders, ['user-agent', 'accept'])
assert.deepEqual(suppressedReq.headers, page.request.headers)
assert.equal(suppressedTree.items[0].items[1].request.omitHeaders, undefined)
suppressedReq.omitHeaders = ['User-Agent', 'Accept']
const suppressedItem = first(exportPostman(suppressedTree))
assert.deepEqual(suppressedItem.protocolProfileBehavior, { disabledSystemHeaders: { 'user-agent': true, accept: true } })
assert.equal(suppressedItem.request.protocolProfileBehavior, undefined)
assert.deepEqual(suppressedReq.omitHeaders, ['User-Agent', 'Accept'])
const declared = [{ name: 'X-Team', value: 'do-not-print', enabled: false }]
for (const scoped of [
  { ...tree, headers: declared },
  { ...tree, items: [{ name: 'Empty', headers: declared, items: [] }] },
  { ...tree, items: [{ ...tree.items[0], headers: [{ ...declared[0], enabled: true }] }] }
]) {
  assert.throws(() => exportPostman(scoped), e => e.code === 'BRU_UNSUPPORTED' &&
    e.message.includes('Bruno JSON') && !e.message.includes('do-not-print'))
}
assert.deepEqual(exportPostman({ ...tree, headers: [] }), exported)

const scoped = structuredClone(raw)
scoped.auth = { type: 'apikey', apikey: [
  { key: 'key', value: 'session', type: 'string' }, { key: 'value', value: '{{key}}', type: 'string' },
  { key: 'in', value: 'query', type: 'string' }
] }
scoped.item[0].auth = { type: 'noauth' }
scoped.item[1].auth = { type: 'apikey', apikey: { key: 'X-Team', value: 'team-key' } }
scoped.item[0].item[1].request.auth = { type: 'apikey', apikey: { key: 'X-Local', value: 'only', in: 'header' } }
const keys = roundTrip(scoped)
assert.deepEqual(keys.auth, { type: 'apikey', key: 'session', value: '{{key}}', placement: 'queryparams' })
assert.deepEqual(keys.items[0].auth, { type: 'none' })
assert.equal(keys.items[0].items[0].request.inherit, true)
assert.deepEqual(keys.items[1].auth, { type: 'apikey', key: 'X-Team', value: 'team-key', placement: 'header' })
assert.equal(keys.items[1].items[0].request.inherit, true)
assert.deepEqual(wire(keys.items[2].request, keys.auth).auth,
  { type: 'apikey', key: 'session', value: 'local-fixture', placement: 'queryparams' })
const keyExport = exportPostman(keys)
assert.deepEqual(keyExport.auth, scoped.auth)
assert.deepEqual(keyExport.item[0].auth, { type: 'noauth' })
assert.equal(keyExport.item[1].auth.apikey[2].value, 'header')
assert.equal(keyExport.item[0].item[1].request.auth.apikey[0].value, 'X-Local')
assert.equal(keyExport.item[2].request.auth, undefined)

// Unused credentials stay in their declaring scope and out of child requests.
const unused = roundTrip({ info: raw.info, auth: raw.auth, item: [{ name: 'Empty', item: [] }] })
assert.deepEqual(exportPostman(unused).auth, raw.auth)
for (const mutate of [
  data => { data.info.schema = 'v3' },
  data => { data.event = [{ listen: 'test', script: { exec: ['never()'] } }] },
  data => { data.item[0].event = [{}] },
  data => { data.protocolProfileBehavior = { disabledSystemHeaders: { accept: true } } },
  data => { data.item[0].protocolProfileBehavior = { disabledSystemHeaders: { accept: true } } },
  data => { first(data).protocolProfileBehavior = { followRedirects: false } },
  data => { first(data).protocolProfileBehavior = { disabledSystemHeaders: ['accept'] } },
  data => { first(data).protocolProfileBehavior = { disabledSystemHeaders: { accept: 'true' } } },
  data => { first(data).protocolProfileBehavior = { disabledSystemHeaders: { accept: true, Accept: true } } },
  data => { first(data).protocolProfileBehavior = { disabledSystemHeaders: { 'Bad Name': true } } },
  data => { first(data).event = [{}] },
  data => { first(data).response = [{ body: 'not preserved' }] },
  data => { first(data).request.auth = { type: 'noauth', bearer: [{ key: 'token', value: 'hidden' }] } },
  data => { first(data).request.auth = { type: 'apikey' } },
  data => { data.item[1].auth.basic = { username: 'incomplete' } },
  data => { data.auth = { type: 'apikey', apikey: { key: 'X-Key', value: 'test', in: 'body' } } },
  data => { data.auth = { type: 'apikey', apikey: { key: 'X-Skip', value: 'test', in: 'header' } }
    first(data).request.header[1].disabled = false },
  data => { data.auth = { type: 'apikey', apikey: { key: 'page', value: 'test', in: 'query' } } },
  data => { data.auth.bearer[0].disabled = true },
  data => { data.auth.bearer.push({ key: 'token', value: 'duplicate' }) },
  data => { first(data).request.header = [{ key: 'Authorization', value: 'duplicate' }] },
  data => { first(data).request.url.raw = 'https://example.org/?unused=no' },
  data => { first(data).request.url.variable = [{ key: 'id', value: '1' }] },
  data => { first(data).request.url = 'https://name:password@example.org/{{page}}' },
  data => { first(data).request.url = 'https://example.org/{{$randomInt}}' },
  data => { first(data).request.body = { mode: 'formdata', formdata: [] } },
  data => { data.item[0].item[1].request.body.disabled = true },
  data => { data.variable[0].type = 'secret' },
  data => { data.variable[0].key = '__proto__' },
  data => { data.variable.push(data.variable[0]) }
]) {
  const input = structuredClone(raw)
  mutate(input)
  assert.throws(() => importPostman(input), rejected)
}
for (const patch of [
  { scripts: { tests: 'test()' } }, { assertions: [{ name: 'res.status' }] },
  { variables: [{ name: 'id' }] }, { auth: { type: 'aws' } }, { omitHeaders: ['bad name'] },
  { query: [{ name: 'active', value: '1', enabled: true }] }
]) {
  const item = { name: page.name, request: { ...page.request, ...patch } }
  assert.throws(() => exportPostman({ ...tree, items: [item] }), rejected)
}
assert.throws(() => exportPostman({ ...tree, scripts: { pre: 'code' } }), rejected)
assert.throws(() => exportPostman({ ...tree, auth: { type: 'none', token: 'hidden' } }), rejected)
assert.throws(() => exportPostman({ ...tree, items: [{ ...tree.items[0], auth: tree.auth }] }), rejected)
assert.throws(() => exportPostman({ ...tree, environments: [{ name: 'Skip' }] }), rejected)
assert.throws(() => exportPostman({ ...tree, items: [{ ...page, tags: ['tag'] }] }), rejected)
assert.throws(() => exportPostman({ ...tree, variables: [{ ...tree.variables[0], secret: true }] }), rejected)
console.log('PASS Postman v2 collections, auth, disabled rows, JSON, GraphQL, docs and refusal cases')
