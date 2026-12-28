import assert from 'node:assert/strict'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync,
  renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadRequest } from './bru.js'
import { loadCollection, withInheritedAuth } from './collection.js'
import { resolveRequest } from './environment.js'
import { blockedDrafts, loadScope, saveScope, scopeTargets } from './scope-editor.js'

const directory = mkdtempSync(join(tmpdir(), 'nona-scope-'))
const file = relative => join(directory, relative)
const read = relative => readFileSync(file(relative), 'utf8')
function put(relative, text) {
  mkdirSync(dirname(file(relative)), { recursive: true })
  writeFileSync(file(relative), text)
}
const failed = error => ['BRU_INVALID', 'BRU_UNSUPPORTED', 'BRU_CONFLICT', 'BRU_IO'].includes(error.code)
const conflict = { code: 'BRU_CONFLICT' }
const variable = (name, value, enabled = true) => ({ name, value, enabled })
const config = '{"name":"Settings","version":"1"}'
const get = 'Branch/Sub/item.bru'
const parent = 'Branch/folder.bru'
const child = 'Branch/Sub/folder.bru'
const root = 'collection.bru'
const request = ['meta {', '  name: Inventory', '  type: http', '}', '',
  'get {', '  url: https://example.org/{{city}}', '  auth: inherit', '}', ''].join('\n')
const entry = () => loadCollection(directory).requests.find(item => item.relative === get)
function resolve() {
  const selected = entry()
  assert.equal(selected.blockedReason, '')
  return resolveRequest(withInheritedAuth(loadRequest(selected.path, { collection: true }), selected),
    null, selected.variables)
}

try {
  put('bruno.json', config)
  const empty = { directory }
  assert.deepEqual(scopeTargets(empty), [{ scope: 'collection', path: file(root), relative: root, exists: false }])
  const initial = loadScope(empty, 0)
  assert.equal(initial.inherit, false)
  assert.throws(() => saveScope(initial, initial), failed)
  assert.throws(() => saveScope(initial, { ...initial, inherit: true }, { create: true }), failed)
  assert.equal(existsSync(file(root)), false)
  const credentials = { type: 'apikey', key: 'X-Region', value: '{{region}}', placement: 'header' }
  const created = saveScope(initial, { ...initial, auth: credentials,
    variables: [variable('region', 'east'), variable('city', 'root')] }, { create: true })
  assert.equal(created.exists, true)
  assert.deepEqual(created.auth, credentials)
  assert.throws(() => saveScope(initial, initial, { create: true }), conflict)
  assert.throws(() => saveScope(created, created, { create: true }), failed)
  if (process.platform !== 'win32') assert.equal(statSync(file(root)).mode & 0o777, 0o600)

  put(get, request)
  const first = entry()
  const drafts = new Map([[first.path, { request: loadRequest(first.path, { collection: true }) }]])
  assert.deepEqual(blockedDrafts(drafts, [first]), [])
  assert.deepEqual(blockedDrafts(drafts, []), [{ path: first.path, reason: 'Missing or unavailable' }])
  assert.deepEqual(blockedDrafts(drafts, [{ ...first, revision: 'new' }]),
    [{ path: first.path, reason: 'Changed on disk' }])
  assert.deepEqual(blockedDrafts(drafts, [{ ...first, blockedReason: 'Unsupported' }]),
    [{ path: first.path, reason: 'Unsupported' }])
  assert.deepEqual(scopeTargets(first).map(t => [t.relative, t.exists]),
    [[root, true], [parent, false], [child, false]])
  assert.equal(resolve().auth.value, 'east')
  const absent = loadScope(first, 2)
  assert.equal(absent.inherit, true)
  const added = saveScope(absent, absent, { create: true })
  assert.equal(read(child), 'meta {\n  name: Sub\n}\n')
  assert.equal(added.inherit, true)
  assert.equal(resolve().auth.value, 'east')
  const none = saveScope(added, { ...added, inherit: false })
  assert.match(read(child), /^auth \{\n  mode: none\n\}/m)
  assert.equal(resolve().auth, undefined)
  const back = saveScope(none, { ...none, inherit: true })
  assert.match(read(child), /  mode: inherit/)
  assert.equal(resolve().auth.value, 'east')
  const local = saveScope(back, { ...back, inherit: false,
    auth: { type: 'basic', username: 'agent', password: '{{region}}' },
    variables: [variable('city', 'child'), variable('region', 'west', false)] })
  assert.deepEqual(resolve().auth, { type: 'basic', username: 'agent', password: 'east' })
  assert.equal(resolve().url, 'https://example.org/child')
  const restored = saveScope(local, { ...local, inherit: true, auth: undefined, variables: [] })
  assert.deepEqual(restored.variables, [])
  assert.doesNotMatch(read(child), /auth:basic|password|city:|region:/)
  assert.equal(resolve().url, 'https://example.org/root')
  assert.equal(read(get), request)

  // Keep unsorted fields, disabled rows, empty lines, tag order, nested
  // text that resembles another block, BOM, CRLF and no terminal newline.
  const original = '\ufeff' + [
    'meta {', '  name: A custom folder', '  seq: 17', '  tags: [', '    smoke', '    daily', '  ]', '}', '',
    'docs {', '  auth {', '    mode: bearer', '  }', '  note: unchanged', '}', '',
    'auth  {', '    mode : apikey  ', '}', '',
    'auth:apikey {', '  placement: header', '  value :  {{region}}  ', '', '  key: X-Branch', '}', '',
    'vars:pre-request  {', '    city  :  North  ', '  ', '  ~ignored: a:b', '}', '',
    'script:pre-request {', '  // vars:pre-request {', '  throw new Error("never run");', '}', '',
    'tests {', '  // retain', '}'
  ].join('\r\n')
  put(parent, original)
  const scope = loadScope(entry(), 1)
  assert.deepEqual(scope.variables, [variable('city', 'North'), variable('ignored', 'a:b', false)])
  assert.deepEqual(saveScope(scope, scope), scope)
  assert.equal(read(parent), original)
  const edited = saveScope(scope, { ...scope, auth: { ...scope.auth, value: 'local' },
    variables: [variable('city', 'South'), variable('ignored', 'a:b')] })
  const expected = original.replace('{{region}}', 'local').replace('North', 'South').replace('~ignored', 'ignored')
  assert.equal(read(parent), expected)
  assert.deepEqual(loadScope(entry(), 1), edited)
  assert.equal(resolve().auth.value, 'local')
  assert.equal(resolve().url, 'https://example.org/South')
  assert.throws(() => saveScope(scope, scope), conflict)
  const bearer = saveScope(edited, { ...edited, auth: { type: 'bearer', token: '{{region}}' } })
  assert.equal(resolve().auth.token, 'east')
  assert.doesNotMatch(read(parent), /auth:apikey|X-Branch|placement:|value :  local/)
  assert.ok(read(parent).endsWith(original.slice(original.indexOf('script:pre-request'))))
  assert.deepEqual(entry().tags, ['smoke', 'daily'])

  const unchanged = read(parent)
  for (const patch of [
    { path: file(root) }, { relative: root }, { index: 0 }, { scope: 'collection' }, { exists: false },
    { inherit: true }, { auth: { type: 'basic', username: '', password: '' } },
    { auth: { type: 'bearer', token: 'x\n}' } }, { auth: { ...credentials, placement: 'query' } },
    { variables: [variable('name', '{{nested}}')] }, { variables: [variable('host', 'line\n}')] },
    { variables: [variable('x', 'a'), variable('x', 'b', false)] },
    { variables: [variable('x', 'x'.repeat(1025))] }, { variables: [variable('x', '\ud800')] },
    { variables: [variable('process.env.KEY', 'x')] }, { variables: [variable('a.constructor', 'x')] },
    { variables: [{ ...variable('x', 'x'), secret: true }] }
  ]) assert.throws(() => saveScope(bearer, { ...bearer, ...patch }), failed)
  assert.throws(() => saveScope({ ...bearer }, bearer), conflict)
  assert.throws(() => saveScope(bearer, { inherit: false, variables: [] }), failed)
  assert.equal(read(parent), unchanged)

  for (const relative of [root, child, get, 'bruno.json']) {
    const before = read(relative)
    put(relative, before + '\n')
    assert.throws(() => saveScope(bearer, bearer), conflict)
    assert.equal(read(parent), unchanged)
    put(relative, before)
  }
  put(parent + '.nona-save', 'busy')
  assert.throws(() => saveScope(bearer, bearer), conflict)
  assert.equal(read(parent + '.nona-save'), 'busy')
  unlinkSync(file(parent + '.nona-save'))
  if (process.platform !== 'win32') {
    chmodSync(file(parent), 0o400)
    assert.throws(() => saveScope(bearer, { ...bearer, variables: [] }), failed)
    assert.equal(read(parent), unchanged)
    chmodSync(file(parent), 0o600)
  }
  for (const bad of [
    'auth {\n  mode: bearer\n}\n', 'auth {\n}\nauth {\n}\n',
    'vars:pre-request {\n  unmapped\n}', 'vars:pre-request {\n  x: one\n  ~x: two\n}',
    'vars:pre-request {\r\n  x: test\n}', 'docs {\n  unclosed', Uint8Array.of(0xff)
  ]) {
    put(parent, bad)
    assert.throws(() => loadScope(first, 1), failed)
  }
  put(parent, unchanged)
  put('bruno.json', '{"name":"Settings","ignore":["Branch/folder.bru"]}')
  assert.throws(() => loadScope(first, 1), /ignored/)
  put('bruno.json', config)
  assert.throws(() => loadScope(first, 3), failed)
  assert.throws(() => scopeTargets({ ...first, relative: '../item.bru' }), failed)
  assert.throws(() => scopeTargets({ ...first, path: file(root) }), failed)
  const current = loadScope(first, 1)
  linkSync(file(parent), file('linked.bru'))
  assert.throws(() => saveScope(current, current), failed)
  unlinkSync(file('linked.bru'))
  if (process.platform !== 'win32') {
    renameSync(file('Branch'), file('Old'))
    symlinkSync(file('Old'), file('Branch'))
    assert.throws(() => saveScope(current, current), failed)
    assert.equal(read('Old/folder.bru'), unchanged)
    unlinkSync(file('Branch'))
    renameSync(file('Old'), file('Branch'))
    unlinkSync(file(parent))
    symlinkSync(file(root), file(parent))
    assert.throws(() => saveScope(current, current), failed)
  }
  console.log('PASS collection and folder BRU creation, auth, literal variables, formatting, conflicts and link checks')
} finally {
  rmSync(directory, { recursive: true, force: true })
}
