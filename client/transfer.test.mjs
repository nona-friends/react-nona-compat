import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadRequest } from './bru.js'
import { loadCollection, withInheritedAuth } from './collection.js'
import { planImport, planExport, readCollectionFile } from './transfer.js'

const fixture = new URL('./upstream/e2e/tests/import/postman/fixtures/postman-v21.json', import.meta.url)
const source = JSON.parse(readFileSync(fixture, 'utf8'))
const dir = mkdtempSync(join(tmpdir(), 'nona-transfer-'))
try {
  source.item[0].request.url.query.push({ key: 'hidden', value: 'skip', disabled: true })
  const plan = planImport(JSON.stringify(source))
  const root = plan.save(dir, 'Inventory')
  assert.throws(() => plan.save(dir, 'Inventory'), /already exists/)
  assert.throws(() => plan.save(root, 'Nested'), /outside existing collections/)
  for (const postman of [true, false]) {
    const preview = planExport(root, postman)
    const filename = postman ? 'export.postman_collection.json' : 'export.json'
    const path = preview.save(dir, filename)
    assert.throws(() => preview.save(dir, filename), /already exists/)
    const json = readCollectionFile(path)
    const data = JSON.parse(json)
    if (postman) assert.deepEqual(data.item[0].request.url.query, source.item[0].request.url.query)
    assert.ok(!json.includes(root) && !json.includes('_source'))
    const copy = planImport(json).save(dir, postman ? 'from Postman' : 'from Bruno')
    assert.deepEqual(readdirSync(copy).sort(), readdirSync(root).sort())
    for (const name of readdirSync(root)) {
      assert.equal(readFileSync(join(copy, name), 'utf8'), readFileSync(join(root, name), 'utf8'), name)
    }
  }
  const sourceConfig = readFileSync(join(root, 'bruno.json'), 'utf8')
  writeFileSync(join(root, 'bruno.json'), JSON.stringify({ ...JSON.parse(sourceConfig), scripts: { moduleWhitelist: ['custom'] } }))
  assert.throws(() => planExport(root, false))
  writeFileSync(join(root, 'bruno.json'), sourceConfig)
  mkdirSync(join(root, 'environments', 'team'), { recursive: true })
  assert.throws(() => planExport(root, true), /Nested/)
  assert.throws(() => planImport('{incomplete'), /Invalid/)
  assert.throws(() => plan.save(dir, '../escape'), /single new name/)
  const duplicate = structuredClone(source.item[0])
  duplicate.name = '../outside'
  source.item.push(duplicate, duplicate)
  const copy = planImport(JSON.stringify(source)).save(dir, 'Repeated labels')
  const requests = loadCollection(copy).requests
  assert.equal(requests.length, 4)
  assert.equal(new Set(requests.map(row => row.path)).size, 4)
  for (const row of requests.slice(2)) {
    assert.equal(row.name, duplicate.name)
    assert.throws(() => loadRequest(row.path), /Open the collection/)
    const standalone = loadRequest(row.path, { inspect: true })
    assert.throws(() => withInheritedAuth(standalone), /inherited authentication/)
    const request = loadRequest(row.path, { collection: true })
    assert.equal(request.inherit, true)
    assert.equal(request.query[0].enabled, false)
    assert.equal(row.path, join(copy, row.relative))
  }
  assert.ok(!readdirSync(dir).includes('outside.bru'))
  const mixed = structuredClone(source)
  const key = 'X: "quoted" {column}'
  mixed.item[0].request.url.query.push({ key, value: 'off', disabled: true })
  mixed.item = [mixed.item[0], { name: 'Group', item: [mixed.item[1]] }, mixed.item[1]]
  const ordered = planImport(JSON.stringify(mixed)).save(dir, 'Grouped')
  const listing = loadCollection(ordered)
  assert.deepEqual(listing.requests.map(r => r.name), ['Create User', 'Get Users', 'Create User'])
  const stored = loadRequest(listing.requests[1].path, { collection: true })
  assert.equal(stored.inherit, true)
  assert.equal(stored.query.at(-1).name, key)
  assert.ok(stored._source.includes(String.raw`~"X: \"quoted\" {column}": off`))
  const orderedCopy = planExport(ordered, true).save(dir, 'ordered.json')
  const layout = JSON.parse(readCollectionFile(orderedCopy)).item
  assert.deepEqual(layout.map(i => i.name), ['Group', 'Get Users', 'Create User'])
  const brunoCopy = planExport(ordered, false).save(dir, 'ordered-bruno.json')
  for (const [name, file] of [['Mixed Postman', orderedCopy], ['Mixed Bruno', brunoCopy]]) {
    const copy = planImport(readCollectionFile(file)).save(dir, name)
    const again = loadRequest(loadCollection(copy).requests[1].path, { collection: true })
    assert.equal(again.inherit, true)
    assert.deepEqual(again.query, stored.query)
  }
  writeFileSync(join(ordered, 'Group', 'bruno.json'), '{"name":"Nested"}')
  assert.equal(loadCollection(ordered).requests.length, 2)
  assert.throws(() => planExport(ordered, false), /nested collection/)
  const child = name => ({ name, request: { method: 'GET', url: 'https://example.org/path' } })
  const authenticated = {
    info: { ...source.info, name: 'Scoped API' },
    auth: { type: 'apikey', apikey: [
      { key: 'key', value: 'access' }, { key: 'value', value: '{{key}}' }, { key: 'in', value: 'query' }
    ] },
    item: [
      { name: 'Team', auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{team}}' }] }, item: [child('Nearest')] },
      { name: 'Anonymous', auth: { type: 'noauth' }, item: [child('Stopped')] },
      child('Via root')
    ]
  }
  const initial = planImport(JSON.stringify(authenticated)).save(dir, 'Authenticated')
  const copies = [initial]
  for (const postman of [true, false]) {
    const path = planExport(initial, postman).save(dir, 'auth-' + postman + '.json')
    const json = readCollectionFile(path)
    assert.equal(json.split('{{team}}').length, 2)
    assert.equal(json.split('{{key}}').length, 2)
    copies.push(planImport(json).save(dir, 'Authenticated copy ' + postman))
  }
  for (const folder of copies) {
    const rows = loadCollection(folder).requests
    assert.equal(rows.length, 3)
    const effective = name => {
      const entry = rows.find(row => row.name === name)
      const request = loadRequest(entry.path, { collection: true })
      assert.equal(request.inherit, true)
      assert.equal(request.auth, undefined)
      return withInheritedAuth(request, entry).auth
    }
    assert.deepEqual(effective('Via root'), { type: 'apikey', key: 'access', value: '{{key}}', placement: 'queryparams' })
    assert.deepEqual(effective('Nearest'), { type: 'bearer', token: '{{team}}' })
    assert.equal(effective('Stopped'), undefined)
  }
  // Start on disk, not with the JSON writer. Declarations must stay in the
  // original scopes, including a disabled header between two active rows.
  const project = join(dir, 'Scoped')
  mkdirSync(join(project, 'Team'), { recursive: true })
  writeFileSync(join(project, 'bruno.json'), JSON.stringify({ name: 'Scoped', type: 'collection', version: '1' }))
  writeFileSync(join(project, 'collection.bru'),
    'headers {\n  X-Client: {{tenant}}\n  ~X-Old: disabled\n  X-Other: root\n}\n')
  writeFileSync(join(project, 'Team', 'folder.bru'),
    'meta {\n  name: Team\n  seq: 1\n}\n\nheaders {\n  x-client: folder\n}\n')
  writeFileSync(join(project, 'Team', 'Status.bru'), [
    'meta {', '  name: Status', '  type: http', '  seq: 1', '}', '',
    'get {', '  url: https://example.org/', '  body: none', '  auth: none', '}', '',
    'headers {', '  Accept: application/json', '}', '',
    'settings {', '  omitHeaders: [', '    User-Agent', '    Accept', '  ]', '}', ''
  ].join('\n'))
  assert.throws(() => planExport(project, true), /Postman cannot preserve collection or folder headers/)
  const document = readCollectionFile(planExport(project, false).save(dir, 'scoped.json'))
  const scoped = JSON.parse(document)
  assert.deepEqual(scoped.root.request.headers, [
    { name: 'X-Client', value: '{{tenant}}', enabled: true },
    { name: 'X-Old', value: 'disabled', enabled: false },
    { name: 'X-Other', value: 'root', enabled: true }
  ])
  assert.deepEqual(scoped.items[0].root.request.headers, [{ name: 'x-client', value: 'folder', enabled: true }])
  const status = scoped.items[0].items[0]
  assert.deepEqual(status.request.headers, [{ name: 'Accept', value: 'application/json', enabled: true }])
  assert.deepEqual(status.settings.omitHeaders, ['User-Agent', 'Accept'])
  const clone = planImport(document).save(dir, 'Scoped copy')
  const copied = JSON.parse(readCollectionFile(planExport(clone, false).save(dir, 'scoped-again.json')))
  assert.deepEqual(copied, scoped)
  assert.match(readFileSync(join(clone, 'collection.bru'), 'utf8'), /~X-Old: disabled/)
  assert.match(readFileSync(join(clone, 'Team', 'folder.bru'), 'utf8'), /x-client: folder/)
  const restored = loadRequest(join(clone, 'Team', 'Status.bru'), { collection: true })
  assert.deepEqual(restored.omitHeaders, status.settings.omitHeaders)
  assert.doesNotMatch(restored._source, /x-client|tenant|X-Old/i)

  // A request's automatic defaults can be suppressed in both formats.
  const standalone = { info: source.info, item: [
    { ...child('Example'), protocolProfileBehavior: { disabledSystemHeaders: { 'user-agent': true } } }
  ] }
  const plain = planImport(JSON.stringify(standalone)).save(dir, 'Suppressed defaults')
  const automatic = planExport(plain, true).save(dir, 'suppressed.json')
  assert.deepEqual(JSON.parse(readCollectionFile(automatic)).item[0].protocolProfileBehavior,
    standalone.item[0].protocolProfileBehavior)
  assert.deepEqual(loadRequest(join(plain, 'Example.bru'), { collection: true }).omitHeaders, ['user-agent'])

  const tooMany = { info: source.info, item: Array(5001).fill({ name: 'Group', item: [] }) }
  assert.throws(() => planImport(JSON.stringify(tooMany)), /5,000 items/)
  let nested = [source.item[0]]
  for (let i = 0; i < 32; i++) nested = [{ name: 'Layer', item: nested }]
  assert.equal(planImport(JSON.stringify({ info: source.info, item: nested })).info.folders, 32)
  assert.throws(() => planImport(JSON.stringify({ info: source.info, item: [{ name: 'Layer', item: nested }] })), /too deeply/)
  console.log('PASS collection files, round trips, duplicate names, conflicts and unsupported settings')
} finally { rmSync(dir, { recursive: true, force: true }) }
