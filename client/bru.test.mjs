import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkEditorText, loadRequest, saveRequest, validateRequest } from './bru.js'
import { displayText, readPreview } from './http.js'

const fixture = new URL('./upstream/e2e/tests/request/body-scroll/fixtures/collection/headers-many.bru', import.meta.url)
const dir = mkdtempSync(join(tmpdir(), 'nona-bru-'))
const path = join(dir, 'sample.bru')
const temp = path + '.nona-save'
const read = () => readFileSync(path, 'utf8')
const rejected = error => ['BRU_UNSUPPORTED', 'BRU_INVALID'].includes(error.code)
const input = [
  'meta {', '  name: Example', '  type: http', '  seq: 03', '}', '',
  'post {', '  url: http://127.0.0.1:4040/echo?q=1', '  body: json', '  auth: none', '}', '',
  'headers {', '  X-Value: a:b', '  ~X-Disabled: never', '}', '',
  'body:json {', '  {', '    "city": "Казань"', '  }', '}', '',
  'docs {', '  # Keep this note', '  // untouched', '}'
].join('\r\n')

try {
  copyFileSync(fixture, path)
  const original = loadRequest(path)
  assert.equal(original.method, 'GET')
  assert.equal(original.headers.length, 100)
  assert.equal(original.bodyType, 'none')
  saveRequest(path, original)
  assert.deepEqual(readFileSync(path), readFileSync(fixture))
  const added = saveRequest(path, { ...original, method: 'PUT', body: 'one\ntwo' })
  assert.equal(added.bodyType, 'text')
  assert.equal(loadRequest(path).body, 'one\ntwo')
  const removed = saveRequest(path, { ...added, method: 'HEAD', headers: [], body: '' })
  assert.equal(removed.bodyType, 'none')
  assert.doesNotMatch(read(), /body:text|headers \{/)
  const edited = saveRequest(path, { ...removed, method: 'PATCH', body: '{}', bodyType: 'json',
    headers: [{ name: 'X-Added', value: 'new', enabled: true }] })
  assert.deepEqual(loadRequest(path), edited)
  const empty = '\ufeff' + read().replace('body: json', 'body: text').replace('body:json {\n  {}', 'body:text {\n  ')
  writeFileSync(path, empty)
  saveRequest(path, loadRequest(path))
  assert.equal(read(), empty)
  const patchEmpty = saveRequest(path, { ...loadRequest(path), method: 'PUT' })
  assert.equal(patchEmpty.bodyType, 'text')
  assert.equal(read(), empty.replace('patch {', 'put {'))
  const implicit = empty.replace('body:text {\n  \n}', '')
  writeFileSync(path, implicit)
  const implicitText = loadRequest(path)
  assert.equal(implicitText.bodyType, 'text')
  assert.equal(implicitText.body, '')
  saveRequest(path, { ...implicitText, method: 'POST' })
  assert.equal(read(), implicit.replace('patch {', 'post {'))
  for (const opener of ['body:text { ', 'body:text {\n']) {
    writeFileSync(path, empty.replace('body:text {', opener))
    assert.throws(() => loadRequest(path), { code: 'BRU_UNSUPPORTED' })
  }

  writeFileSync(path, input)
  const loaded = loadRequest(path)
  assert.equal(loaded.body, '{\n  "city": "Казань"\n}')
  assert.deepEqual(loaded.headers, [
    { name: 'X-Value', value: 'a:b', enabled: true },
    { name: 'X-Disabled', value: 'never', enabled: false }
  ])
  loaded.headers[0].value = 'changed'
  const saved = saveRequest(path, loaded)
  assert.equal(read(), input.replace('a:b', 'changed'))
  assert.deepEqual(saved, loadRequest(path))
  assert.throws(() => saveRequest(path, loaded), { code: 'BRU_CONFLICT' })
  const changed = saveRequest(path, { ...saved, url: 'https://example.org/', body: '{"ok":true}' })
  assert.deepEqual(loadRequest(path), changed)
  assert.equal(read().endsWith(input.slice(input.indexOf('docs {'))), true)
  assert.equal(existsSync(temp), false)

  const before = read()
  const prefix = 'https://example.org/'
  const fullUrl = prefix + '🐝'.repeat(1024 - prefix.length)
  const fullBody = 'a'.repeat(65533) + '🐝'
  const fullHeader = { name: 'X'.repeat(1024), value: 'v'.repeat(1024), enabled: true }
  const full = { ...changed, url: fullUrl, body: fullBody, bodyType: 'text', headers: [fullHeader] }
  assert.equal(validateRequest(full).url, fullUrl)
  assert.doesNotThrow(() => checkEditorText('🐝'.repeat(1024)))
  for (const value of ['abc\0', '\ud800', '\udfff', '🐝'.repeat(1025)]) {
    assert.throws(() => checkEditorText(value), rejected)
  }
  for (const patch of [
    { method: 'GET' }, { method: 'TRACE' }, { body: 'bad JSON' },
    { url: 'https://secret:password@example.org' }, { url: 'file:///tmp/request' },
    { url: 'https://{{host}' }, { body: '{"key":' },
    { url: fullUrl + 'x' }, { url: prefix + '\ud800' }, { url: prefix + '\0' },
    { body: fullBody + 'x', bodyType: 'text' },
    { body: 'test\0', bodyType: 'text' }, { body: 'test\udfff', bodyType: 'text' },
    { headers: [{ ...fullHeader, name: fullHeader.name + 'z' }] },
    { headers: [{ ...fullHeader, enabled: false, value: fullHeader.value + 'z' }] },
    { headers: [{ name: 'X', value: 'line\nX: inject', enabled: true }] },
    { headers: [{ name: 'Host', value: 'example.org', enabled: true }] },
    { headers: [{ name: '__proto__', value: 'bad', enabled: true }] },
    { headers: [{ name: 'X', value: 'no flag' }] },
    { headers: [{ name: 'X', value: '1', enabled: true }, { name: 'x', value: '2', enabled: false }] }
  ]) {
    assert.throws(() => validateRequest({ ...changed, ...patch }), rejected)
    assert.throws(() => saveRequest(path, { ...changed, ...patch }), rejected)
    assert.equal(read(), before)
  }
  const templates = { ...changed, url: '{{base}}/v1', body: '{"name":"{{name}}","n":{{count}}}',
    auth: { type: 'bearer', token: '{{key}}' }, headers: [
      { name: 'X-{{suffix}}', value: '{{value}}', enabled: true }
    ] }
  assert.throws(() => validateRequest(templates), rejected)
  const token = saveRequest(path, templates)
  assert.deepEqual(loadRequest(path), token)
  assert.match(read(), /auth:bearer \{\r\n  token: \{\{key\}\}/)
  const basic = saveRequest(path, { ...token, auth: { type: 'basic', username: 'user', password: '{{password}}' } })
  assert.deepEqual(loadRequest(path), basic)
  assert.doesNotMatch(read(), /auth:bearer|\{\{key\}\}/)
  assert.throws(() => saveRequest(path, { ...basic, auth: { ...basic.auth, username: 'bad:username' } }), rejected)
  assert.throws(() => saveRequest(path, { ...basic, headers: [{ name: 'Authorization', value: 'test', enabled: true }] }), rejected)
  const cleared = saveRequest(path, { ...basic, auth: undefined })
  assert.equal(cleared.auth, undefined)
  assert.doesNotMatch(read(), /auth:basic|password:/)
  writeFileSync(path, read() + '\r\nvars:pre-request {\r\n  count: 3\r\n  ~off: disabled\r\n}')
  assert.deepEqual(loadRequest(path).variables.map(v => [v.name, v.value, v.enabled, v.scope]),
    [['count', '3', true, 'request'], ['off', 'disabled', false, 'request']])
  writeFileSync(path, before)
  writeFileSync(temp, 'another writer')
  assert.throws(() => saveRequest(path, { ...changed, method: 'DELETE' }), { code: 'BRU_CONFLICT' })
  assert.equal(readFileSync(temp, 'utf8'), 'another writer')
  assert.equal(read(), before)
  rmSync(temp)
  writeFileSync(path, 'externally edited')
  assert.throws(() => saveRequest(path, changed), { code: 'BRU_CONFLICT' })
  assert.equal(read(), 'externally edited')
  rmSync(path)
  assert.throws(() => saveRequest(path, changed), { code: 'BRU_CONFLICT' })
  assert.equal(existsSync(path), false)

  // Round-trip real replacement characters and the original BOM through a
  // material edit. Malformed bytes in unedited docs must never be repaired.
  const withBom = '\ufeff' + input.replace('Keep this note', 'Keep \ufffd 🐝')
  writeFileSync(path, withBom)
  const bomRequest = loadRequest(path)
  saveRequest(path, { ...bomRequest, method: 'PATCH' })
  assert.equal(read(), withBom.replace('post {', 'patch {'))
  const [left, right] = withBom.split('\ufffd')
  for (const bytes of [[0xff], [0xc0, 0x80], [0xed, 0xa0, 0x80], [0xe2, 0x82]]) {
    const damaged = Buffer.concat([Buffer.from(left), Buffer.from(bytes), Buffer.from(right)])
    writeFileSync(path, damaged)
    assert.throws(() => loadRequest(path), { code: 'BRU_INVALID' })
    assert.throws(() => saveRequest(path, bomRequest), { code: 'BRU_INVALID' })
    assert.deepEqual(readFileSync(path), damaged)
    assert.equal(existsSync(temp), false)
  }

  writeFileSync(path, before)
  const persisted = saveRequest(path, full)
  assert.equal(persisted.body, fullBody)
  assert.deepEqual(loadRequest(path), persisted)
  for (const unsupported of [
    before.replace(prefix, fullUrl + 'x'),
    input.replace('X-Value: a:b', 'X-Value: ' + 'v'.repeat(1025)),
    input.replace('~X-Disabled', '~' + 'X'.repeat(1025)),
    input.replace('Казань', 'z'.repeat(65536)),
    input.replace('auth: none', 'auth: inherit'),
    input.replace('body: json', 'body: text'),
    input.replace('X-Value: a:b', '// comment'),
    input.replace('X-Value: a:b', '@description("note")'),
    input + '\r\nsettings {\r\n  timeout: 5000\r\n}',
    input + '\r\nscript:grpc:before-call-start {\r\n  throw new Error("do not execute")\r\n}',
    input + '\r\nget {\r\n  url: https://example.org\r\n}'
  ]) {
    writeFileSync(path, unsupported)
    assert.throws(() => loadRequest(path), rejected)
    assert.equal(read(), unsupported)
  }
  const nul = await readPreview(new Response(new Uint8Array(32768)).body)
  assert.equal(nul.bytes, 32768)
  assert.equal(nul.truncated, true)
  assert.equal(nul.text, '\\0'.repeat(32767) + '…')
  assert.equal(nul.text.length, 65535)
  assert.equal(displayText('\ud800\0').text, '\ufffd\\0')
  const long = displayText('x'.repeat(65533) + '🐝y')
  assert.equal(long.truncated, true)
  assert.equal(long.text, 'x'.repeat(65533) + '…')
  assert.equal(displayText(fullBody).text, fullBody)
  console.log('PASS Bruno fixture, JSON/text round trips, conflicts, UTF-8 and editor limits')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
