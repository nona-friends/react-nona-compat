import assert from 'node:assert/strict'
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeBru, loadRequest, saveRequest, validateRequest } from './bru.js'
import { needsFiles, prepareBody } from './bodies.js'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'nona-bodies-')))
const file = join(dir, 'request.bru')
const fixture = name => new URL('./upstream/' + name, import.meta.url)
const collection = 'packages/bruno-tests/collection/'
const request = name => {
  copyFileSync(fixture(name), file)
  const loaded = loadRequest(file)
  saveRequest(file, loaded)
  assert.deepEqual(readFileSync(file), readFileSync(fixture(name)))
  return loaded
}
const unsupported = { code: 'BRU_UNSUPPORTED' }
const text = req => Buffer.from(prepareBody(req).encode().body).toString()
const formRow = (name, value, enabled = true) => ({ name, value, enabled })
const part = (name, value, contentType = '', enabled = true) =>
  ({ name, value, contentType, enabled, type: Array.isArray(value) ? 'file' : 'text' })
const binary = filePath => ({ bodyType: 'file', body: '', path: file,
  bodyRows: [{ filePath, contentType: '', selected: true }] })

try {
  const xml = request(collection + 'echo/echo xml raw.bru')
  assert.equal(xml.bodyType, 'xml')
  assert.equal(text(xml), '<hello><world>bruno</world></hello>')
  assert.equal(prepareBody(xml).encode().contentType, 'application/xml')
  const sparql = saveRequest(file, { ...xml, bodyType: 'sparql', body: 'SELECT ?x WHERE {\n  ?x ?p "🐝".\n}' })
  assert.equal(text(sparql), sparql.body)
  assert.equal(prepareBody(sparql).encode().contentType, 'application/sparql-query')
  assert.match(readFileSync(file, 'utf8'), /body:sparql \{\n  SELECT/)

  const url = request(collection + 'url-serialization/Duplicate Keys.bru')
  assert.equal(url.bodyType, 'formUrlEncoded')
  assert.equal(text(url), 'tags=frontend&tags=api&user=john')
  const updated = saveRequest(file, { ...url, bodyRows: [
    ...url.bodyRows, formRow('x: "a"', 'a & +🐝'), formRow('off', '{{unused}}', false), formRow('blank', '')
  ] })
  assert.equal(text(updated), 'tags=frontend&tags=api&user=john&x%3A+%22a%22=a+%26+%2B%F0%9F%90%9D&blank=')
  assert.equal(prepareBody(updated).encode().contentType, 'application/x-www-form-urlencoded')
  assert.equal(updated.scripts.post, url.scripts.post)
  assert.equal(updated.bodyRows[4].enabled, false)
  assert.match(readFileSync(file, 'utf8'), /body:form-urlencoded \{/)
  assert.throws(() => saveRequest(file, { ...updated, bodyRows: undefined }), unsupported)
  assert.throws(() => validateRequest({ ...updated, method: 'HEAD' }), unsupported)

  const upload = request(collection + 'file-binary/binary-upload-octet-stream.bru')
  assert.equal(upload.bodyType, 'file')
  assert.deepEqual(upload.bodyRows, [{ filePath: 'file.txt', selected: true, contentType: 'application/octet-stream' }])
  const root = join(dir, 'root')
  mkdirSync(root)
  const serverFile = join(root, 'file.txt')
  const plan = prepareBody({ ...upload, collectionPath: root })
  assert.deepEqual(plan.files, [serverFile])
  assert.throws(() => plan.files.push('other'), TypeError)
  // The file need not exist before approval, and edits during the approval
  // dialog cannot substitute a new path or change the selected media type.
  upload.bodyRows[0].filePath = 'other'
  upload.bodyRows[0].contentType = 'application/json'
  copyFileSync(fixture(collection + 'file.txt'), serverFile)
  const raw = plan.encode()
  assert.equal(raw.contentType, 'application/octet-stream')
  assert.deepEqual(Buffer.from(raw.body), readFileSync(serverFile))
  const switched = saveRequest(file, { ...upload, bodyRows: [
    { ...upload.bodyRows[0], selected: false }, { filePath: serverFile, selected: true, contentType: 'text/plain' }
  ] })
  assert.equal(text(switched), readFileSync(serverFile, 'utf8'))
  assert.match(readFileSync(file, 'utf8'), /~file: @file\(other\) @contentType\(application\/json\)/)
  const scratch = { ...binary(serverFile), path: undefined }
  assert.equal(text(scratch), readFileSync(serverFile, 'utf8'))
  assert.throws(() => prepareBody({ ...binary('file.txt'), path: undefined }), unsupported)

  const multi = request('e2e/tests/request/multipart-form/fixtures/collection/chip-tooltip.bru')
  assert.deepEqual(multi.bodyRows, [part('files', ['alpha.txt'])])
  assert.equal(needsFiles(multi), true)
  const missing = prepareBody(multi)
  assert.deepEqual(missing.files, [join(dir, 'alpha.txt')])
  assert.throws(missing.encode, { code: 'BRU_IO' })
  const bytes = Buffer.from([0, 1, 0x80, 0xff, 13, 10, 0, 255])
  writeFileSync(join(dir, 'alpha.txt'), 'Привет')
  writeFileSync(join(dir, 'blob.bin'), bytes)
  assert.deepEqual(Buffer.from(prepareBody(binary('blob.bin')).encode().body), bytes)
  const rows = [
    part('description', 'café', 'text/plain; charset=UTF-8'),
    part('skip', ['missing.dat'], '', false),
    part('files', ['alpha.txt', 'blob.bin']),
    part('files', ['blob.bin'], 'image/png'),
    part('skip', '{{disabled}}', '', false)
  ]
  const mixed = saveRequest(file, { ...multi, bodyRows: rows })
  assert.deepEqual(mixed.bodyRows, rows)
  assert.match(readFileSync(file, 'utf8'), /files: @file\(alpha.txt\|blob.bin\)/)
  const batch = prepareBody(mixed)
  const blob = join(dir, 'blob.bin')
  assert.deepEqual(batch.files, [join(dir, 'alpha.txt'), blob, blob])
  mixed.bodyRows[2].value[0] = 'other'
  const wire = batch.encode()
  assert.ok(wire.body instanceof Uint8Array)
  assert.match(wire.contentType, /^multipart\/form-data; boundary=[a-zA-Z0-9-]+$/)
  const boundary = wire.contentType.split('=')[1]
  const header = '--' + boundary + '\r\nContent-Disposition: form-data; name="'
  const data = header + 'files"; filename="blob.bin"\r\nContent-Type: '
  assert.deepEqual(Buffer.from(wire.body), Buffer.concat([
    Buffer.from(header + 'description"\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\ncafé\r\n'),
    Buffer.from(header + 'files"; filename="alpha.txt"\r\nContent-Type: text/plain\r\n\r\nПривет\r\n'),
    Buffer.from(data + 'application/octet-stream\r\n\r\n'), bytes, Buffer.from('\r\n'),
    Buffer.from(data + 'image/png\r\n\r\n'), bytes, Buffer.from('\r\n--' + boundary + '--\r\n')
  ]))
  const literal = { ...multi, bodyRows: [part('x', '@file(missing.dat)')] }
  assert.equal(needsFiles(literal), false)
  assert.deepEqual(prepareBody(literal).files, [])
  assert.match(text(literal), /@file\(missing.dat\)/)
  assert.throws(() => validateRequest(literal, true), unsupported)
  const exported = encodeBru({ name: 'Files', request: { ...multi, bodyRows: rows } }, 1)
  writeFileSync(file, '\ufeff' + exported.replaceAll('\n', '\r\n'))
  const loaded = loadRequest(file)
  assert.deepEqual(loaded.bodyRows, rows)
  const before = readFileSync(file)
  assert.throws(() => saveRequest(file, { ...loaded, bodyType: 'xml', body: '<xml/>', bodyRows: undefined }),
    { code: 'BRU_INVALID' })
  assert.deepEqual(readFileSync(file), before)
  const cleared = saveRequest(file, { ...loaded, bodyType: 'xml', body: '<xml/>', bodyRows: [] })
  assert.equal(cleared.bodyRows, undefined)
  assert.equal(cleared.body, '<xml/>')
  assert.doesNotMatch(readFileSync(file, 'utf8'), /@file|body:multipart-form/)

  for (const path of ['../outside', 'folder/../other', 'bad|name', '{{secret}}', 'line\nbreak',
    'bad"name', 'name\u202e.txt', 'a'.repeat(1025)]) {
    assert.throws(() => prepareBody(binary(path)), unsupported)
  }
  for (const bad of [
    [part('x', 'v', 'text/plain\r\nX-Injected: yes')], [part('bad"name', 'no')],
    [part('x', ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']), part('y', ['i'])],
    Array(65).fill(part('x', 'y'))
  ]) assert.throws(() => prepareBody({ ...multi, bodyRows: bad }), unsupported)
  const selected = binary('file.txt')
  assert.throws(() => prepareBody({ ...selected, bodyRows: [] }), unsupported)
  assert.throws(() => prepareBody({ ...selected, bodyRows: selected.bodyRows.concat(selected.bodyRows) }), unsupported)
  assert.throws(prepareBody(binary(root)).encode, unsupported)
  if (process.platform !== 'win32') {
    linkSync(blob, join(dir, 'hard'))
    symlinkSync(serverFile, join(dir, 'linked'))
    symlinkSync(root, join(dir, 'link-root'))
    for (const path of ['hard', 'linked', 'link-root/file.txt']) {
      assert.throws(prepareBody(binary(path)).encode, unsupported)
    }
  }
  const large = join(dir, 'large')
  writeFileSync(large, '')
  truncateSync(large, 8 * 1024 * 1024 + 1)
  assert.throws(prepareBody(binary(large)).encode, unsupported)
  truncateSync(large, 4 * 1024 * 1024 + 1)
  assert.throws(prepareBody({ ...multi, bodyRows: [part('x', [large, large])] }).encode, unsupported)
  console.log('PASS pinned Bruno forms, XML, SPARQL, binary uploads, path approval and byte-exact multipart bodies')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
