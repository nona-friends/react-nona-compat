import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeBru, loadRequest, saveRequest, validateRequest } from './bru.js'
import { collectionTree, loadCollection } from './collection.js'
import { runCollection, selectEntries } from './runner.js'

const temp = mkdtempSync(join(tmpdir(), 'bruno-grpc-'))
const upstream = new URL('./upstream/e2e/tests/', import.meta.url)
const folder = join(temp, 'collection')
const file = join(temp, 'request.bru')
const invalid = e => ['BRU_INVALID', 'BRU_UNSUPPORTED'].includes(e.code)
const read = () => readFileSync(file, 'utf8')
function fixture(path) {
  const raw = readFileSync(new URL(path, upstream))
  writeFileSync(file, raw)
  const request = loadRequest(file)
  assert.equal(request.method, 'GRPC')
  assert.equal(request.bodyType, 'grpc')
  assert.equal(request.body, '')
  saveRequest(file, request)
  assert.deepEqual(readFileSync(file), raw)
  return request
}

try {
  const root = 'grpc/make-request/fixtures/collection/'
  cpSync(new URL(root, upstream), folder, { recursive: true })
  const collection = loadCollection(folder)
  assert.equal(collection.skipped, 0)
  assert.deepEqual(collection.environments.map(row => row.name), ['Env'])
  const cases = [
    ['SayHello', 'SayHello', 'unary', ['amoveo']],
    ['LotOfReplies', 'LotsOfReplies', 'server-streaming', ['suadeo']],
    ['LotOfGreetings', 'LotsOfGreetings', 'client-streaming', ['sortitus', 'porro']],
    ['BidiHello', 'BidiHello', 'bidi-streaming', ['cuius', 'adfectus']],
    ['MissingMethod', '', 'unary', [undefined]]
  ]
  assert.deepEqual(collection.requests.map(row => row.name), cases.map(row => row[0]))
  for (const [index, [name, method, type, greetings]] of cases.entries()) {
    const entry = collection.requests[index]
    assert.equal(entry.type, 'grpc')
    assert.equal(entry.blockedReason, '')
    const request = loadRequest(entry.path, { collection: true })
    assert.equal(request.inherit, true)
    assert.equal(request.url, '{{host}}')
    assert.equal(request.protoPath, '')
    assert.equal(request.grpcMethod, method && '/hello.HelloService/' + method)
    assert.equal(request.methodType, type)
    assert.deepEqual(request.messages.map(m => JSON.parse(m.content).greeting), greetings)
    assert.throws(() => validateRequest(request), invalid)
    const resolved = { ...request, url: 'localhost:50051' }
    if (method) assert.equal(validateRequest(resolved).methodType, type)
    else assert.throws(() => validateRequest(resolved), /method/)
    saveRequest(entry.path, request, { collection: true })
    assert.equal(readFileSync(entry.path, 'utf8'), request._source)
  }
  assert.deepEqual(selectEntries(collection.requests, [], []), [])
  assert.equal(await runCollection(collection.requests, {}, () => assert.fail('HTTP runner dispatched gRPC')), 'Completed')
  assert.throws(() => collectionTree(folder), /gRPC/)
  writeFileSync(join(folder, 'collection.bru'), 'script:pre-request {\n  throw Error()\n}\n')
  assert.match(loadCollection(folder).requests[0].blockedReason, /inherited scripts/)

  const tls = fixture('ssl/client-certs/tests/collection-client-certs-enabled-bru/fixtures/collection/grpc-request.bru')
  // No schema exists in this temporary directory. Saving never reads it.
  assert.equal(tls.protoPath, '../../../../server/hello.proto')
  const replacement = saveRequest(file, { ...tls, url: 'grpcs://example.org:9444' })
  assert.equal(read(), tls._source.replace('localhost', 'example.org'))
  assert.equal(replacement.protoPath, tls.protoPath)
  assert.throws(() => saveRequest(file, { ...replacement, protoPath: undefined }), invalid)

  const search = fixture('grpc/method-search/fixtures/grpc-collection/SayHello.bru')
  assert.deepEqual(JSON.parse(search.messages[0].content), { greeting: 'supra' })
  const metadata = fixture('grpc/metadata/fixtures/collection/sayHello.bru')
  const enabled = (name, value) => ({ name, value, enabled: true })
  assert.deepEqual(metadata.headers, [enabled('test-bin', 'hello'), enabled('test', 'hello')])
  const headers = [enabled('test-bin', 'AAEC'), enabled('test', 'one: two'),
    enabled('test', '{{other}}'), { ...enabled('test', 'omit'), enabled: false }]
  const changed = saveRequest(file, { ...metadata, headers,
    auth: { type: 'bearer', token: '{{TOKEN}}' }, inherit: false })
  assert.deepEqual(changed.headers, headers)
  assert.deepEqual(changed.auth, { type: 'bearer', token: '{{TOKEN}}' })
  assert.match(read(), /metadata \{\n  test-bin: AAEC\n  test: one: two\n  test: \{\{other}}\n  ~test: omit\n}/)
  assert.doesNotMatch(read(), /headers \{/)
  assert.throws(() => saveRequest(file, metadata), { code: 'BRU_CONFLICT' })

  const multi = fixture(root + 'HelloService/BidiHello.bru')
  const extra = '\nvars:pre-request {\n  greeting: hello\n}\n\ndocs {\n  Local note\n}\n'
  writeFileSync(file, '\ufeff' + (multi._source + extra).replaceAll('\n', '\r\n'))
  const source = loadRequest(file)
  const messages = [source.messages[0], { name: 'second', content: '{"greeting":"{{greeting}}"}' },
    { name: '第三', content: '{\n  "greeting": "Café"\n}' }]
  const updated = saveRequest(file, { ...source, grpcMethod: '/hello.HelloService/LotsOfGreetings',
    methodType: 'client-streaming', protoPath: 'proto/hello.proto', messages, headers })
  assert.deepEqual(updated.messages, messages)
  assert.deepEqual(updated.headers, headers)
  assert.equal(updated.methodType, 'client-streaming')
  assert.equal(updated.grpcMethod, '/hello.HelloService/LotsOfGreetings')
  assert.equal(updated.protoPath, 'proto/hello.proto')
  assert.equal(updated.docs, source.docs)
  assert.deepEqual(updated.variables, source.variables)
  assert.ok(read().startsWith('\ufeffmeta {\r\n'))
  assert.ok(read().endsWith(extra.replaceAll('\n', '\r\n')))
  assert.equal(read().match(/^body:grpc \{/gm).length, 3)
  const single = saveRequest(file, { ...updated, messages: messages.slice(0, 1), headers: [], protoPath: '' })
  assert.deepEqual(single.messages, [messages[0]])
  assert.doesNotMatch(read(), /metadata \{|protoPath:/)
  assert.throws(() => encodeBru({ name: 'RPC', request: single }, 1), /gRPC/)
  for (const patch of [
    { messages: undefined }, { messages: [{ ...messages[0], selected: true }] },
    { messages: [{ name: 'x', content: "'''" }] }, { messages: [{ name: 'x', content: ' {}' }] },
    { messages: [{ name: 'x', content: 'x'.repeat(65536) }] }, { methodType: 'stream' },
    { grpcMethod: '/Service/method\n}' }, { protoPath: 'x\n}' }, { docs: undefined },
    { headers: [enabled(':authority', 'example.org')] }, { url: 'grpc://user:password@localhost' },
    { variables: [] }, { scripts: { tests: 'throw Error()' } }
  ]) assert.throws(() => saveRequest(file, { ...single, ...patch }), invalid)
  assert.equal(read(), single._source)

  for (const raw of [
    multi._source.replace('type: grpc', 'type: ws'), multi._source.replace('body:grpc', 'body:ws'),
    multi._source.replace('body: grpc', 'body: json'), multi._source.replace('name: message 1', 'selected: true'),
    multi._source.replace('name: message 1', 'name: a\n  name: b'),
    multi._source + '\nheaders {\n  test: wrong\n}\n', multi._source + '\nbody:json {\n  {}\n}\n',
    multi._source + '\nscript:grpc:before-message-send {\n  throw Error()\n}\n'
  ]) {
    writeFileSync(file, raw)
    assert.throws(() => loadRequest(file), invalid)
    assert.equal(read(), raw)
  }
  console.log('PASS Bruno gRPC modes, metadata, message editing, proto paths and runner exclusion')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
