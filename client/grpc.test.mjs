import assert from 'node:assert/strict'
import { replyPage, rpcConfig, visibleMetadata } from './grpc.js'
import { loadRequest } from './bru.js'
import { withInheritedAuth } from './scope-auth.js'
import { fileURLToPath } from 'node:url'
const source = name => loadRequest(fileURLToPath(new URL(
  './upstream/e2e/tests/grpc/' + name + '.bru', import.meta.url)))
const sample = source('metadata/fixtures/collection/sayHello')
const request = { ...sample, url: '{{server}}', messages: [
  { name: 'test', content: '{"id":"9007199254740993","text":"{{message}}"}' }
] }
const row = (name, value, enabled = true) => ({ name, value, enabled })
const environment = { variables: [row('server', 'grpc://localhost:50051'), row('message', '"line"')] }
const wire = rpcConfig(request, { environment, trace: true })
assert.equal(wire.first, '{"id":"9007199254740993","text":"\\"line\\""}')
assert.deepEqual(wire.metadata, [['test-bin', Buffer.from('hello', 'base64').toString('base64')], ['test', 'hello']])
assert.equal(wire.target, 'localhost:50051')
assert.equal(wire.secure, false)
assert.equal(wire.method, '/hello.HelloService/SayHello')
const invalid = { code: 'BRU_INVALID' }
const split = 'a'.repeat(21999) + '🍐' + 'b'.repeat(21998) + '🌿!'
const pages = [0, 1, 2].map(i => replyPage(split, i))
assert.ok(pages.every(p => p.pages === 3 && p.text.isWellFormed()))
assert.equal(pages.map(p => p.text).join(''), split)
assert.equal(replyPage(split, 5).page, 2)
const details = { 'set-cookie': ['private'], 'X-API-Key': ['private'], 'x-demo': ['a', 'b'] }
assert.deepEqual(visibleMetadata(details, true), { 'set-cookie': ['[redacted]'], 'X-API-Key': ['[redacted]'], 'x-demo': ['a', 'b'] })
assert.equal(visibleMetadata(details, false)['set-cookie'][0], 'private')
for (const url of ['unix:///tmp/other', 'grpc://bad.example:0', 'http://abc:65536', 'http://abc/x',
  'grpc://name:pass@host', 'dns:///example', 'grpc://127.1', 'grpc://host?authority=foo']) {
  assert.throws(() => rpcConfig({ ...sample, url }), invalid)
}
assert.equal(rpcConfig({ ...sample, url: 'grpc.example.net:443' }).secure, true)
assert.equal(rpcConfig({ ...sample, url: 'grpcs://[::1]' }).target, '[::1]:443')
assert.equal(rpcConfig({ ...sample, url: '127.0.0.1:9999' }).secure, false)
assert.throws(() => rpcConfig({ ...sample, url: 'grpc://remote.example' }, { trace: true }), invalid)
const auth = { type: 'basic', username: 'a', password: 'b' }
assert.throws(() => rpcConfig({ ...sample, auth }, { trace: true }), invalid)
assert.deepEqual(rpcConfig({ ...sample, auth }).metadata.at(-1), ['authorization', 'Basic YTpi'])
const inheritedAuth = { type: 'apikey', key: '{{field}}', value: '{{value}}', placement: 'header' }
const secured = withInheritedAuth({ ...sample, inherit: true }, { inheritedAuth })
const variables = [row('field', 'X-Client-Key'), row('value', 'sample')]
assert.deepEqual(rpcConfig(secured, { variables }).metadata.at(-1), ['x-client-key', 'sample'])
assert.throws(() => rpcConfig(secured, { variables, trace: true }), invalid)
assert.throws(() => rpcConfig({ ...sample, auth: { ...inheritedAuth, placement: 'queryparams' } },
  { variables }), /metadata header/)
assert.throws(() => rpcConfig(secured, { variables: [row('field', 'grpc-status'), variables[1]] }), invalid)
assert.throws(() => rpcConfig(secured, { variables: [row('field', 'User-Agent'), variables[1]] }), invalid)
assert.throws(() => rpcConfig({ ...sample, auth: { ...inheritedAuth, key: 'user-agent', value: 'demo' } }), invalid)
assert.deepEqual(rpcConfig({ ...sample, headers: [row('X-Key', 'one'), row('x-Key', 'two'), row('x-no', 'three', false)] })
  .metadata, [['x-key', 'one'], ['x-key', 'two']])
assert.equal(rpcConfig({ ...sample, protoPath: '/not-approved.proto' }).schema, '')
assert.deepEqual(rpcConfig(request, { schema: '/approved.proto', list: true }),
  { schema: '/approved.proto', imports: '', list: true, timeout: 15000 })
assert.equal(rpcConfig({ ...sample, grpcMethod: '' }, { list: true }).method, '')
assert.throws(() => rpcConfig({ ...sample, grpcMethod: '' }), /Choose a gRPC method/)
console.log('PASS gRPC targets, templates, binary and repeated metadata, auth and local schema consent')
