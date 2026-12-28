import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportBruno, importBruno } from './bruno-json.js'
import { planExport, planImport } from './transfer.js'

// Unmodified public export from Bruno's own environment creation exercise.
const path = './upstream/e2e/tests/environments/create-environment/fixtures/bruno-collection.json'
const source = JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const before = structuredClone(source)
const sample = importBruno(source)
const first = sample.items[0]
assert.equal(sample.name, 'test_collection')
assert.equal(first.name, 'test')
assert.equal(first.seq, 1)
assert.equal(first.request.method, 'POST')
assert.equal(first.request.url, '{{host}}')
assert.equal(first.request.inherit, true)
assert.equal(first.request.body, source.items[0].request.body.json)
assert.equal(first.request.bodyType, 'json')
assert.equal(sample.scriptFlow, 'sandwich')
assert.deepEqual(importBruno(exportBruno(sample)), sample)
assert.deepEqual(source, before)

const row = (name, value, enabled = true) => ({ name, value, enabled })
const detailed = {
  version: '1', name: 'Sample', exportedUsing: 'Bruno', exportedAt: '2025-12-31T20:00:00Z',
  brunoConfig: { version: '1', name: 'Sample', scripts: { flow: 'sequential' } },
  root: { docs: 'Collection notes', request: {
    headers: [{ ...row('X-Region', '{{country}}'), uid: 'discard' }, row('X-Disabled', 'unused', false)],
    vars: { req: [{ ...row('base', 'https://example.org'), local: false }] },
    script: { req: 'throw Error("must never run")' }
  } },
  environments: [{ name: 'Local', color: '#007ACC', variables: [
    { ...row('city', 'Paris'), type: 'text', secret: false },
    { ...row('multiline', 'one\ntwo', false), type: 'text', secret: false },
    { ...row('token', ''), type: 'text', secret: true }
  ] }],
  items: [{
    type: 'folder', name: 'Weather', root: {
      meta: { name: 'Weather', seq: 3, tags: ['smoke'] }, docs: 'Folder notes',
      request: { headers: [row('x-region', 'west'), row('X-Local', '{{city}}')],
        auth: { mode: 'inherit' }, vars: { req: [row('country', 'FR', false)] }, script: { res: 'return 1' } }
    },
    items: [{
      name: 'Forecast', seq: 4, tags: ['graphql'], type: 'graphql',
      settings: { encodeUrl: true, timeout: 0, omitHeaders: ['User-Agent', 'ACCEPT'] },
      request: {
        method: 'POST', url: '{{base}}/graphql?city={{city}}&city=Lyon&lang=fr%2Bde',
        params: [row('city', '{{city}}'), row('city', 'Lyon'), row('lang', 'fr%2Bde'), row('secret', '', false)]
          .map(param => ({ ...param, type: 'query' })),
        auth: { mode: 'bearer', bearer: { token: '{{token}}' } },
        headers: [row('Accept', 'application/json'), row('X-Disabled', 'old', false)],
        body: { mode: 'graphql', graphql: { query: 'query {\n  weather { temp }\n}', variables: '{"city":"{{city}}"}' } },
        docs: 'Request notes', vars: { req: [row('selected', '{{city}}')] },
        tests: 'test("ok", () => {\n  expect(res.status).to.equal(200)\n})',
        script: { req: 'req.setHeader("X-Client", "test")', res: 'bru.setVar("done", true)' },
        assertions: [{ ...row('res.status', 'eq 200'), uid: 'ignored' }, row('res.status', 'eq 204', false)]
      }
    }, {
      name: 'Check', seq: 5, type: 'http',
      settings: { omitHeaders: ['Accept-Encoding'] },
      request: { method: 'PUT', url: '{{base}}/check', headers: [], params: [],
        body: { mode: 'text', text: 'Hello\n\n}' },
        auth: { mode: 'basic', basic: { username: 'test', password: '{{token}}' } } }
    }]
  }]
}
const tree = importBruno(detailed)
const folder = tree.items[0]
const forecast = folder.items[0].request
assert.equal(tree.scriptFlow, 'sequential')
assert.equal(tree.variables[0].scope, 'collection')
assert.equal(folder.variables[0].scope, 'folder')
assert.equal(forecast.variables[0].scope, 'request')
assert.deepEqual(tree.headers, [row('X-Region', '{{country}}'), row('X-Disabled', 'unused', false)])
assert.deepEqual(folder.headers, detailed.items[0].root.request.headers)
assert.deepEqual(forecast.headers, detailed.items[0].items[0].request.headers)
assert.deepEqual(forecast.omitHeaders, ['User-Agent', 'ACCEPT'])
assert.deepEqual(folder.items[1].request.omitHeaders, ['Accept-Encoding'])
assert.equal(folder.seq, 3)
assert.deepEqual(folder.tags, ['smoke'])
assert.equal(forecast.scripts.tests, detailed.items[0].items[0].request.tests)
assert.deepEqual(forecast.auth, { type: 'bearer', token: '{{token}}' })
assert.deepEqual(forecast.query, [row('secret', '', false)])
assert.deepEqual(forecast.assertions, [row('res.status', 'eq 200'), row('res.status', 'eq 204', false)])
assert.equal(forecast.graphqlVariables, '{"city":"{{city}}"}')
assert.equal(tree.environments[0].variables[2].secret, true)
const snapshot = structuredClone(tree)
const wire = exportBruno(tree)
assert.equal(wire.version, '1')
assert.equal(wire.items[0].type, 'folder')
assert.equal(wire.items[0].items[0].type, 'graphql')
assert.equal(wire.items[0].items[1].type, 'http')
assert.deepEqual(wire.root.request.headers, tree.headers)
assert.deepEqual(wire.items[0].root.request.headers, folder.headers)
assert.deepEqual(wire.items[0].items[0].request.headers, forecast.headers)
assert.deepEqual(wire.items[0].items[0].settings, { omitHeaders: forecast.omitHeaders })
assert.equal(wire.items[0].items[0].request.omitHeaders, undefined)
assert.notEqual(wire.items[0].items[0].settings.omitHeaders, forecast.omitHeaders)
assert.deepEqual(wire.items[0].items[0].request.params, detailed.items[0].items[0].request.params)
assert.equal(wire.items[0].items[1].request.auth.basic.password, '{{token}}')
assert.equal(wire.environments[0].variables[2].value, '')
assert.equal(wire.environments[0].variables[2].type, 'text')
assert.deepEqual(importBruno(wire), tree)
assert.deepEqual(tree, snapshot)
const local = structuredClone(tree)
for (const target of [local.items[0].items[0].request, local.environments[0]]) {
  target.path = '/private/credentials.bru'
  target._source = 'private source text'
}
assert.deepEqual(exportBruno(local), wire)

const parentKey = { mode: 'apikey', apikey: { key: 'X-Project', value: '{{token}}', placement: 'header' } }
const request = (name, auth = { mode: 'inherit' }) => ({ type: 'http', name, seq: 1,
  request: { method: 'GET', url: 'https://example.org/test', auth } })
const protectedData = {
  version: '1', name: 'Authenticated',
  root: { request: { auth: parentKey } },
  items: [
    { name: 'Basic', type: 'folder', seq: 1,
      root: { request: { auth: { mode: 'basic', basic: { username: 'demo', password: '{{secret}}' } } } },
      items: [request('Nearest')] },
    { name: 'No auth', type: 'folder', seq: 2, root: { request: { auth: { mode: 'none' } } },
      items: [request('Stopped')] },
    { name: 'Implicit', type: 'folder', seq: 3, items: [request('Via root')] },
    { name: 'Explicit', type: 'folder', seq: 4, root: { request: { auth: { mode: 'inherit' } } },
      items: [request('Via root')] },
    request('Local', { mode: 'apikey', apikey: { key: 'project', value: 'demo', placement: 'queryparams' } })
  ]
}
const protectedTree = importBruno(protectedData)
assert.deepEqual(protectedTree.auth, { type: 'apikey', ...parentKey.apikey })
assert.deepEqual(protectedTree.items[0].auth, { type: 'basic', username: 'demo', password: '{{secret}}' })
assert.deepEqual(protectedTree.items[1].auth, { type: 'none' })
assert.equal(protectedTree.items[2].auth, undefined)
assert.equal(protectedTree.items[2].inherit, undefined)
assert.equal(protectedTree.items[3].inherit, true)
const authOutput = exportBruno(protectedTree)
assert.deepEqual(authOutput.root.request.auth, parentKey)
assert.equal(authOutput.items[2].root.request.auth, undefined)
assert.equal(authOutput.items[3].root.request.auth.mode, 'inherit')
assert.equal(authOutput.items[4].request.auth.apikey.placement, 'queryparams')
assert.deepEqual(importBruno(authOutput), protectedTree)

// Exercise the same writer and reader as the desktop for all wire samples.
const temp = realpathSync(mkdtempSync(join(tmpdir(), 'nona-bruno-json-')))
try {
  for (const data of [source, detailed, protectedData]) {
    const plan = planImport(JSON.stringify(data))
    assert.equal(plan.format, 'Bruno')
    const directory = plan.save(temp, plan.suggested)
    if (data === protectedData) {
      assert.match(readFileSync(join(directory, 'collection.bru'), 'utf8'), /mode: apikey[\s\S]+value: \{\{token\}\}/)
      assert.match(readFileSync(join(directory, 'No auth', 'folder.bru'), 'utf8'), /mode: none/)
      assert.doesNotMatch(readFileSync(join(directory, 'Implicit', 'folder.bru'), 'utf8'), /auth/)
      const child = readFileSync(join(directory, 'Basic', 'Nearest.bru'), 'utf8')
      assert.match(child, /auth: inherit/)
      assert.doesNotMatch(child, /password|secret|token/)
    }
    const output = planExport(directory, false)
    const file = output.save(temp, output.suggested)
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    assert.deepEqual(importBruno(saved), importBruno(data))
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}

function rejected(action) {
  assert.throws(action, e => ['BRU_INVALID', 'BRU_UNSUPPORTED'].includes(e.code) &&
    !e.message.includes('do-not-print'))
}
for (const change of [
  data => { data.version = '2' },
  data => { data.items[0].type = 'ws' },
  data => { data.brunoConfig.proxy.enabled = true },
  data => { data.brunoConfig.scripts = { moduleWhitelist: ['crypto'] } },
  data => { data.root = { request: { headers: [row('X-Unsupported', 'do-not-print\nX-Injected: 1')] } } },
  data => { data.root = { request: { headers: [{ ...row('X-Note', '1'), description: 'do-not-print' }] } } },
  data => { data.root = { request: { headers: [row('Bad Name', 'do-not-print', false)] } } },
  data => { data.root = { request: { auth: { mode: 'inherit' } } } },
  data => { data.root = { request: { auth: { mode: 'none', basic: { password: 'do-not-print' } } } } },
  data => { data.root = { request: { auth: { mode: 'apikey', apikey: { key: 'missing', value: 'do-not-print' } } } } },
  data => { data.root = { request: { auth: { mode: 'bearer', bearer: { token: 'do-not-print\nheader' } } } } },
  data => { data.items[0].settings.timeout = 10 },
  data => { data.items[0].settings.omitHeaders = 'Accept' },
  data => { data.items[0].settings.omitHeaders = ['Accept', 'accept'] },
  data => { data.items[0].settings.omitHeaders = ['X-Injected\ndo-not-print'] },
  data => { data.items[0].request.omitHeaders = ['Accept'] },
  data => { data.items = [{ type: 'folder', name: 'Folder', settings: { omitHeaders: ['Accept'] }, items: [] }] },
  data => { data.items[0].examples = [{ name: 'unsupported' }] },
  data => { data.items[0].request.params = [{ ...row('id', '1'), type: 'path' }] },
  data => { data.items[0].request.params = [{ ...row('extra', '1'), type: 'query' }] },
  data => {
    data.items[0].request.url += '?id=1'
    data.items[0].request.params = [{ ...row('id', '1', false), type: 'query' }]
  },
  data => { data.items[0].request.body.text = 'inactive' },
  data => { data.items[0].request.body = { mode: 'file', file: [] } },
  data => { data.items[0].request.vars.res = [row('out', 'res.body')] },
  data => { data.items[0].request.vars.req = [row('process.env', 'do-not-print')] },
  data => { data.items[0].request.auth = { mode: 'none', bearer: { token: 'do-not-print' } } },
  data => { data.items[0].request.assertions = [row('~res.status', 'eq 201')] },
  data => { data.items[0].request.headers = [row('X-H', 'a\nX-Test: unsafe')] },
  data => { data.environments = [{ name: 'Local', variables: [{ ...row('x', 'do-not-print'), secret: true }] }] },
  data => { data.environments = [{ name: 'Local', variables: [row('v', 42)] }] }
]) {
  const data = structuredClone(source)
  change(data)
  rejected(() => importBruno(data))
}
rejected(() => exportBruno({ ...tree, scripts: { unknown: 'do-not-print' } }))
rejected(() => exportBruno({ ...tree, headers: [row('Bad Name', 'do-not-print')] }))
rejected(() => exportBruno({ ...sample, items: [{ ...first, request: { ...first.request, omitHeaders: [''] } }] }))
rejected(() => exportBruno({ ...tree, auth: { type: 'none', password: 'do-not-print' } }))
rejected(() => exportBruno({ ...tree, items: [{ ...folder, auth: protectedTree.auth }] }))
rejected(() => exportBruno({ ...tree, environments: [{ name: 'E',
  variables: [{ ...row('secret', 'do-not-print'), secret: true }] }] }))
rejected(() => exportBruno({ ...sample, items: [{ ...first, request: { ...first.request, query: [row('id', '1')] } }] }))
console.log('Bruno JSON v1 import, desktop transfer and safe export passed')
