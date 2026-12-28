import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadRequest, saveRequest } from './bru.js'
import { loadCollection } from './collection.js'

const root = mkdtempSync(join(tmpdir(), 'nona-script-files-'))
function put(relative, source) {
  const path = join(root, relative)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, source)
  return path
}
const request = [
  'meta {', '  name: Viewer', '  type: graphql', '  seq: 01', '}', '',
  'post {', '  url: https://example.org/graphql', '  body: graphql', '  auth: none', '}', '',
  'body:graphql {', '  query { viewer { id } }', '}', '',
  'body:graphql:vars {', '  {}', '}', '',
  'assert {', '  res.status: eq 200', '}'
]
const tail = [
  'settings {', '  timeout: 0', '  encodeUrl: true', '}', '',
  'docs {', '  script:pre-request {', '    // documentation', '  }', '}'
]
const blocks = [
  'script:pre-request   {', '  const city = "Казань"  ', '  ', '  if (city) {',
  '    bru.setVar("city", city)', '  }', '}', '',
  'script:post-response {', '  throw Error("not executed")', '}', '',
  'tests {', '  test("success", () => {', '    expect(res.status).to.equal(200)', '  })', '  ', '}'
]
const plain = '\ufeff' + [...request, '', ...tail].join('\r\n')
const source = '\ufeff' + [...request, '', ...blocks, '', ...tail].join('\r\n')
const empty = { pre: '', post: '', tests: '' }
const scripts = {
  pre: 'const city = "Казань"  \n\nif (city) {\n  bru.setVar("city", city)\n}',
  post: 'throw Error("not executed")',
  tests: 'test("success", () => {\n  expect(res.status).to.equal(200)\n})\n'
}
const bad = err => ['BRU_UNSUPPORTED', 'BRU_INVALID'].includes(err.code)

try {
  const path = put('outer/no-control/inner/viewer.bru', source)
  const read = () => readFileSync(path, 'utf8')
  const original = loadRequest(path)
  assert.deepEqual(original.scripts, scripts)
  assert.deepEqual(saveRequest(path, original), original)
  assert.equal(read(), source)
  const pre = scripts.pre.replace('Казань', 'Paris')
  const edited = saveRequest(path, { ...original, scripts: { pre } })
  assert.equal(read(), source.replace('Казань', 'Paris'))
  assert.deepEqual(edited.scripts, { ...scripts, pre })
  assert.deepEqual(loadRequest(path), edited)
  const moved = saveRequest(path, { ...edited, url: edited.url + '/v2', scripts: undefined })
  assert.equal(read(), source.replace('Казань', 'Paris').replace('/graphql', '/graphql/v2'))
  assert.deepEqual(moved.scripts, edited.scripts)
  assert.throws(() => saveRequest(path, original), { code: 'BRU_CONFLICT' })
  const cleared = saveRequest(path, { ...moved, scripts: empty })
  assert.ok(!Object.hasOwn(cleared, 'scripts'))
  assert.ok(read().endsWith(tail.join('\r\n')))
  assert.doesNotMatch(read(), /^(script:|tests \{)/m)

  writeFileSync(path, plain)
  const draft = loadRequest(path)
  assert.ok(!Object.hasOwn(draft, 'scripts'))
  const added = saveRequest(path, { ...draft, scripts })
  assert.deepEqual(added.scripts, scripts)
  assert.equal(read(), source.replace('script:pre-request   {', 'script:pre-request {'))
  const one = saveRequest(path, { ...added, scripts: { pre: '', post: '' } })
  assert.deepEqual(one.scripts, { ...empty, tests: scripts.tests })
  const nested = '\n}\n\ntests {\n  // plain text 🐝\n}\n'
  const another = saveRequest(path, { ...one, scripts: { post: nested } })
  assert.deepEqual(loadRequest(path).scripts, { ...one.scripts, post: nested })
  assert.equal(another.body, original.body)
  assert.equal(another.graphqlVariables, '{}')
  assert.deepEqual(another.assertions, original.assertions)
  const before = read()
  for (const invalid of [null, [], { unknown: '' }, { pre: undefined }, { tests: '\ud800' },
    { post: 'bad\0' }, { post: '\r\n' }, { pre: 'a'.repeat(65536) }]) {
    assert.throws(() => saveRequest(path, { ...another, scripts: invalid }), bad)
    assert.equal(read(), before)
  }
  for (const extra of [
    'tests {\r\n  original\r\n}\r\ntests {\r\n  duplicate\r\n}', 'script:pre-request {\r\n  unclosed',
    'script:post-response {\r\n  ' + 'x'.repeat(65536) + '\r\n}'
  ]) {
    writeFileSync(path, plain + '\r\n' + extra)
    assert.throws(() => loadRequest(path), bad)
  }

  writeFileSync(path, source)
  put('bruno.json', '{"name":"Workspace"}')
  put('sibling.bru', plain)
  put('outer/no-control/peer.bru', plain)
  put('collection.bru', 'script:pre-request {\r\n  first()\r\n  \r\n  second()\r\n}\r\n')
  put('outer/folder.bru', 'meta {\n  name: Parent\n}\n\ntests {\n  throw Error("only text")\n}\n')
  put('outer/no-control/inner/folder.bru', 'script:post-response {\n  inner()\n}\n')
  const list = () => loadCollection(root).requests
  const [inner, peer, sibling] = list()
  assert.equal(inner.path, path)
  assert.equal(inner.scriptFlow, 'sandwich')
  assert.deepEqual(inner.scripts, [
    { scope: 'collection', name: 'Workspace', ...empty, pre: 'first()\n\nsecond()' },
    { scope: 'folder', name: 'Parent', ...empty, tests: 'throw Error("only text")' },
    { scope: 'folder', name: 'inner', ...empty, post: 'inner()' }
  ])
  assert.deepEqual(peer.scripts, inner.scripts.slice(0, 2))
  assert.deepEqual(sibling.scripts, inner.scripts.slice(0, 1))
  assert.ok(list().every(row => !row.blockedReason))
  put('bruno.json', '{"name":"Workspace","scripts":{"flow":"sequential"}}')
  assert.ok(list().every(row => row.scriptFlow === 'sequential'))
  put('collection.bru', 'docs {\n  tests {\n    text\n  }\n}\n')
  assert.ok(!Object.hasOwn(list()[2], 'scripts'))
  assert.ok(!Object.hasOwn(list()[2], 'scriptFlow'))
  for (const malformed of [
    'tests {\n  bad\0\n}', 'tests {\n  ' + 'x'.repeat(65536) + '\n}',
    'tests {\n  a()\n}\ntests {\n  b()\n}', 'script:pre-request {\n  open'
  ]) {
    put('outer/folder.bru', malformed)
    assert.deepEqual(list().map(row => !!row.blockedReason), [true, true, false])
  }
  console.log('PASS Bruno script text, partial edits, stale saves, nested scopes and flow')
} finally {
  rmSync(root, { recursive: true, force: true })
}
