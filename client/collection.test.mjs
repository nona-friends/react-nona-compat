import assert from 'node:assert/strict'
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadCollection } from './collection.js'

const dir = mkdtempSync(join(tmpdir(), 'nona-collection-'))
function put(relative, text) {
  const file = join(dir, relative)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}
function request(name, seq = 1, type = 'http') {
  return [
    'meta {', '  name: ' + name, '  type: ' + type, '  seq: ' + seq,
    '  tags: [', '    smoke', '  ]', '}', '',
    'get {', '  url: {{host}}/status', '  body: none', '  auth: none', '}', ''
  ].join('\n')
}
function config(extra = {}) {
  put('bruno.json', '\ufeff' + JSON.stringify({
    name: 'Клиент', type: 'collection', version: '1',
    ignore: ['hidden/', 'Zulu\\old', 'ignored.bru', 'environments/Hidden.bru', '**/*.draft.bru'],
    ...extra
  }))
}

try {
  config()
  put('collection.bru', [
    'auth {', '  mode: none', '}', '',
    'vars:pre-request {', '  host: https://example.org:443', '  team: root', '  ~off: disabled', '}', '',
    'docs {', '  script:pre-request {', '    documentation only', '  }', '}'
  ].join('\r\n'))
  put('Zulu/folder.bru', [
    'meta {', '  name: Zulu', '  seq: 1', '}', '',
    'auth {', '  mode: inherit', '}', '',
    'vars:pre-request {', '  team: child', '  ~host: https://ignored.invalid', '}'
  ].join('\n'))
  put('Zulu/nested/folder.bru', 'vars:pre-request {\n  team: nested\n}\n')
  const first = put('Zulu/nested/one.bru', '\ufeff' + request('Nested'))
  put('Zulu/two.bru', request('Second', 2))
  put('Zulu/one.bru', request('First', 1))
  put('Alpha/visible.bru', request('Alpha'))
  put('Beta/folder.bru', 'meta {\n  name: Beta\n  seq: 2\n}\n')
  put('Beta/query.bru', request('Query', 1, 'graphql') + '\nbody:graphql {\n  { viewer { id } }\n}\n')
  put('hidden2/visible.bru', request('Prefix'))
  put('root.bru', request('Root', 3))
  put('script.bru', request('Script', 2) + '\nscript:pre-request {\n  throw Error("never execute")\n}\n')
  put('environments/Local.bru', 'vars {\n  x: 1\n}\n')
  put('environments/Cloud.bru', 'vars {\n  x: 2\n}\n')
  for (const relative of [
    'hidden/deep/one.bru', 'ignored.bru', 'Zulu/old/ignored.bru', 'Zulu/collection.bru',
    '.bruno/private.bru', 'Zulu/nested/test.draft.bru', 'ignored.draft.bru',
    'folder.bru', 'mocks/item.bru', 'node_modules/one.bru', 'Alpha/.git/hidden.bru',
    'environments/Hidden.bru', 'environments/nested/no.bru', 'Alpha/environments/no.bru'
  ]) put(relative, request('Hidden'))
  put('notes.bru', 'meta {\n  name: No request\n}\n\ndocs {\n  Notes\n}\n')
  put('broken.bru', request('Broken\n  continuation'))
  put('invalid.bru', request('Bad\0Name'))
  put('empty.bru', request('  '))
  put('bytes.bru', Uint8Array.of(0xff))
  if (process.platform !== 'win32') put('unsafe\nname.bru', request('Hidden'))
  const linked = put('source.bru', request('Linked'))
  linkSync(linked, join(dir, 'duplicate.bru'))
  if (process.platform !== 'win32') {
    symlinkSync(first, join(dir, 'alias.bru'))
    symlinkSync(dir, join(dir, 'loop'))
    symlinkSync(first, join(dir, 'environments/Link.bru'))
  }

  const listing = loadCollection(dir)
  assert.equal(listing.name, 'Клиент')
  assert.equal(listing.directory, dir)
  assert.deepEqual(listing.requests.map(r => r.name),
    ['Nested', 'First', 'Second', 'Query', 'Alpha', 'Prefix', 'Script', 'Root'])
  assert.deepEqual(listing.environments.map(e => e.name), ['Cloud', 'Local'])
  assert.equal(listing.environments[0].path, join(dir, 'environments', 'Cloud.bru'))
  assert.equal(listing.requests[0].relative, 'Zulu/nested/one.bru')
  assert.equal(listing.requests[0].path, first)
  assert.equal(listing.requests[3].type, 'graphql')
  assert.deepEqual(listing.requests[0].tags, ['smoke'])
  assert.ok(listing.requests.every(r => !r.blockedReason))
  assert.ok(listing.skipped >= 7)
  assert.deepEqual(listing.requests[0].variables, [
    { name: 'host', value: 'https://example.org:443', enabled: true, scope: 'collection', secret: false },
    { name: 'team', value: 'nested', enabled: true, scope: 'folder', secret: false },
    { name: 'off', value: 'disabled', enabled: false, scope: 'collection', secret: false }
  ])
  assert.equal(listing.requests[1].variables.find(v => v.name === 'team').value, 'child')
  assert.equal(listing.requests[4].variables.find(v => v.name === 'team').value, 'root')
  assert.equal(listing.requests[0].collectionVariables.find(v => v.name === 'team').value, 'root')

  // Leave the files discoverable, but never send without required inherited behavior.
  for (const inherited of [
    'auth {\n  mode: bearer\n}\n', 'headers {\n  X-Required: token\n}\n',
    'script:unsupported {\n  throw Error("never run")\n}\n',
    'vars:pre-request {\n  @number\n  amount: 10\n}\n',
    'vars:pre-request {\n  key: {{process.env.TOKEN}}\n}\n',
    'vars:pre-request {\n  malformed\n}\n', 'vars:pre-request {\n  unclosed: value\n'
  ]) {
    put('Zulu/folder.bru', inherited)
    const { requests } = loadCollection(dir)
    assert.equal(requests.length, listing.requests.length)
    for (const row of requests) assert.equal(!!row.blockedReason, row.relative.startsWith('Zulu/'))
  }
  put('Alpha/folder.yml', 'info:\n  name: Alpha\n')
  const mixed = loadCollection(dir).requests
  assert.match(mixed.find(r => r.name === 'Alpha').blockedReason, /YAML/)
  assert.equal(mixed.find(r => r.name === 'Root').blockedReason, '')
  put('collection.bru', 'tests {\n  throw new Error()\n}\n')
  assert.ok(loadCollection(dir).requests.every(row => row.scripts[0].tests === 'throw new Error()'))
  put('collection.bru', '')
  config({ proxy: { inherit: false, enabled: true } })
  assert.ok(loadCollection(dir).requests.every(row => row.blockedReason))
  for (const extra of [{ name: 'bad\nname' }, { type: 'workspace' }, { ignore: 'hidden' }]) {
    config(extra)
    assert.throws(() => loadCollection(dir), { code: 'BRU_INVALID' })
  }
  put('bruno.json', Uint8Array.of(0x7b, 0xff, 0x7d))
  assert.throws(() => loadCollection(dir), { code: 'BRU_INVALID' })
  assert.throws(() => loadCollection(join(dir, 'missing')), { code: 'BRU_INVALID' })
  console.log('PASS Bruno collection ordering, folders, ignores, variables and links')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
