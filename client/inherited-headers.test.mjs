import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeBru, loadRequest, saveRequest } from './bru.js'
import { collectionTree, loadCollection } from './collection.js'
import { resolveRequest } from './environment.js'
import { inheritedHeaders, validateOmitHeaders, validateScopeHeaders, withInheritedHeaders } from './inherited-headers.js'
import { exchange } from './http.js'
import { loadScope, saveScope } from './scope-editor.js'

const header = (name, value, enabled = true) => ({ name, value, enabled })
const rejected = error => ['BRU_INVALID', 'BRU_UNSUPPORTED'].includes(error.code)
const conflict = { code: 'BRU_CONFLICT' }

// Original, unmodified timeline fixture. Inspect raw templates without
// running the scripts or contacting the URL in the upstream request.
const pinned = fileURLToPath(new URL('./upstream/e2e/tests/response/timeline-headers/fixtures/collections/bru/', import.meta.url))
const example = loadCollection(pinned).requests.find(item => item.name === 'get-headers')
assert.equal(example.blockedReason, '')
const raw = loadRequest(example.path, { collection: true })
const inherited = inheritedHeaders(raw, example)
assert.equal(inherited.length, 21)
assert.deepEqual(inherited.filter(row => row.name.endsWith('-interpolated-1')).map(row =>
  [row.scope, row.relative, row.value]), [
  ['collection', 'collection.bru', '{{collection-token-1}}'],
  ['folder', 'folder-1/folder.bru', '{{folder-1-token-1}}'],
  ['folder', 'folder-1/folder-2/folder.bru', '{{folder-2-token-1}}']
])
const shared = request => withInheritedHeaders(request, example).headers.filter(h => h.name === 'shared-header-1')
assert.deepEqual(shared(raw), [header('shared-header-1', 'request-shared-value-1')])
assert.deepEqual(shared({ headers: [] }), [header('shared-header-1', 'folder-2-shared-value-1')])
assert.equal(raw.headers.length, 8)

const dir = mkdtempSync(join(tmpdir(), 'nona-bruno-headers-'))
const root = join(dir, 'collection.bru')
const parent = join(dir, 'Orders', 'folder.bru')
const path = join(dir, 'Orders', 'get.bru')
const entry = () => loadCollection(dir).requests[0]
const read = file => readFileSync(file, 'utf8')
const messages = []
const server = createServer((req, res) => {
  messages.push(req.headers)
  res.end('ok')
})
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/orders'
  mkdirSync(join(dir, 'Orders'))
  writeFileSync(join(dir, 'bruno.json'), '{"name":"Orders","version":"1","type":"collection"}')
  const original = '\ufeff' + [
    'headers  {', '  X-Region :  {{region}}  ', '', '  ~X-Disabled: {{missing}}',
    '  X-Shared: {{unresolved}}', '  "Accept" : old', '  accept: superseded',
    '  Accept: application/json', '  ~ACCEPT: inactive', '  "X-{{ kind }}": part:a', '}', '',
    'vars:pre-request {', '  region: east', '  kind: Flavor', '}', '',
    'docs {', '  Keep this line.', '}'
  ].join('\r\n')
  writeFileSync(root, original)
  const source = [
    'meta {', '  name: Get', '  type: http', '}', '',
    'get {', '  url: ' + url, '  body: none', '  auth: none', '}', '',
    'headers {', '  ~X-SHARED: {{unresolved}}', '  x-region-id: local', '}', '',
    'settings  {', '  timeout : 0', '  omitHeaders: [', '    accept', '    User-Agent', '  ]',
    '  encodeUrl: true', '}'
  ].join('\r\n')
  writeFileSync(path, source)
  const folder = loadScope(entry(), 1)
  assert.deepEqual(folder.headers, [])
  const child = [header('X-Region', 'inactive', false), header('x-Shared', 'nearest'),
    header('X-Order', '{{region}}')]
  saveScope(folder, { ...folder, headers: child }, { create: true })
  assert.deepEqual(loadScope(entry(), 1).headers, child)
  assert.equal(read(parent), encodeBru({ name: 'Orders', headers: child }, 1).replace('  seq: 1\n', ''))

  const draft = loadRequest(path)
  assert.deepEqual(draft.omitHeaders, ['accept', 'User-Agent'])
  assert.deepEqual(saveRequest(path, draft), draft)
  assert.equal(read(path), source)
  const request = withInheritedHeaders(draft, entry())
  assert.deepEqual(request.headers.map(h => h.name), ['X-Region', 'Accept', 'X-{{ kind }}', 'x-Shared', 'X-Order', 'x-region-id'])
  assert.deepEqual(draft.headers, [header('X-SHARED', '{{unresolved}}', false), header('x-region-id', 'local')])
  assert.throws(() => saveRequest(path, request), conflict)
  const tree = collectionTree(dir)
  assert.deepEqual(tree.headers, loadScope(entry(), 0).headers)
  assert.deepEqual(tree.headers.slice(3, 7), [
    header('Accept', 'old'), header('accept', 'superseded'), header('Accept', 'application/json'),
    header('ACCEPT', 'inactive', false)
  ])
  assert.deepEqual(tree.items[0].headers, child)
  const own = tree.items[0].items[0].request
  assert.deepEqual(own.headers, draft.headers)
  assert.deepEqual(own.omitHeaders, draft.omitHeaders)
  const copy = join(dir, 'copy.bru')
  writeFileSync(copy, encodeBru({ name: 'Get', request: own }, 1))
  assert.deepEqual(loadRequest(copy).omitHeaders, draft.omitHeaders)
  rmSync(copy)

  const resolved = resolveRequest(request, null, entry().variables)
  assert.deepEqual(resolved.omitHeaders, draft.omitHeaders)
  assert.equal((await exchange(resolved, AbortSignal.timeout(5000))).status, 200)
  assert.equal(messages[0]['x-shared'], 'nearest')
  assert.equal(messages[0]['x-region'], 'east')
  assert.equal(messages[0]['x-region-id'], 'local')
  assert.equal(messages[0]['x-order'], 'east')
  assert.equal(messages[0]['x-flavor'], 'part:a')
  assert.equal(messages[0]['x-disabled'], undefined)
  assert.equal(messages[0]['user-agent'], undefined)
  assert.equal(messages[0].accept, 'application/json') // Explicit headers win over omissions.

  const changed = saveRequest(path, { ...draft, omitHeaders: ['Connection'] })
  assert.equal(read(path), source.replace('    accept\r\n    User-Agent', '    Connection'))
  assert.throws(() => saveRequest(path, draft), conflict)
  assert.throws(() => saveRequest(path, { ...changed, omitHeaders: undefined }), rejected)
  const cleared = saveRequest(path, { ...changed, omitHeaders: [] })
  assert.equal(cleared.omitHeaders, undefined)
  assert.equal(read(path), source.replace('  omitHeaders: [\r\n    accept\r\n    User-Agent\r\n  ]\r\n', ''))
  const local = saveRequest(path, { ...cleared, headers: [header('X-shared', 'here')] })
  assert.equal(inheritedHeaders(local, entry()).some(h => h.name.toLowerCase() === 'x-shared'), false)
  assert.equal(withInheritedHeaders(local, entry()).headers.filter(h => h.name.toLowerCase() === 'x-shared').length, 1)

  // A scope edit preserves formatting, inactive rows, tags and unrelated
  // settings. A changed ancestor, request or target invalidates the snapshot.
  const snapshot = loadScope(entry(), 0)
  const headers = snapshot.headers.map(h => h.name === 'X-Region' ? header(h.name, 'west') : h)
  const updated = saveScope(snapshot, { ...snapshot, headers })
  assert.equal(read(root), original.replace('{{region}}', 'west'))
  assert.throws(() => saveScope(snapshot, snapshot), conflict)
  assert.throws(() => saveScope(updated, { ...updated, headers: undefined }), rejected)
  const stale = loadScope(entry(), 1)
  saveScope(updated, { ...updated, headers: [] })
  assert.deepEqual(loadScope(entry(), 0).headers, [])
  assert.throws(() => saveScope(stale, stale), conflict)
  const current = loadScope(entry(), 1)
  writeFileSync(path, read(path) + '\r\n')
  assert.throws(() => saveScope(current, current), conflict)
  assert.deepEqual(loadScope(entry(), 1).headers, child)
  for (const bad of [
    '    User-Agent\r\n    user-agent', '    Host: other', '    @unsupported', '    Item\r\n  ]\r\n  omitHeaders: ['
  ]) {
    writeFileSync(path, source.replace('    accept\r\n    User-Agent', bad))
    assert.throws(() => loadRequest(path), rejected)
  }
  for (const names of [null, 'Accept', ['', 'a'], ['a', 'A'], ['bad\r\nname'], ['a b']]) {
    assert.throws(() => validateOmitHeaders(names), rejected)
  }
  for (const rows of [
    [header('Host', 'localhost')], [header('X-Test', 'a\nb')],
    [header('X', 'a'.repeat(1025))], [header('X', 'b', null)], [header('X', 'value ')]
  ]) assert.throws(() => validateScopeHeaders(rows), rejected)
  writeFileSync(path, source)
  writeFileSync(parent, 'headers {\n  Host: do-not-print\n}\n')
  assert.ok(entry().blockedReason && !entry().blockedReason.includes('do-not-print'))
  assert.throws(() => collectionTree(dir), rejected)
  assert.throws(() => loadScope(entry(), 1), rejected)
  console.log('PASS inherited headers, pinned Bruno scopes, omissions, HTTP wire values, conflicts and raw BRU edits')
} finally {
  server.closeAllConnections()
  if (server.listening) await new Promise(resolve => server.close(resolve))
  rmSync(dir, { recursive: true, force: true })
}
