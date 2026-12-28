import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadCollection } from './collection.js'
import { loadRequest } from './bru.js'
import { scriptedExchange } from './scripts.js'
import { runCollection } from './runner.js'
import { planImport, planExport } from './transfer.js'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'nona-uploads-')))
const sent = []
const server = createServer(async (req, res) => {
  const chunks = []
  for await (const part of req) chunks.push(part)
  sent.push([req.url, req.headers['content-type'], Buffer.concat(chunks)])
  res.end('received')
})
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const post = (name, body) => ({ name, request: { method: 'POST', url: origin + '/' + name, body } })
  const info = { name: 'Attachment suite', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }
  const attachments = [
    post('Binary', { mode: 'file', file: { src: 'packet.dat' } }),
    post('Form', { mode: 'urlencoded', urlencoded: [
      { key: 'name', value: 'a+b' }, { key: 'name', value: '{{city}}' },
      { key: 'unused', value: '{{missing}}', disabled: true }
    ] }),
    post('Mixed', { mode: 'formdata', formdata: [
      { key: 'title', type: 'text', value: 'résumé', contentType: 'text/plain' },
      { key: 'files', type: 'file', src: ['packet.dat', 'second.bin'], contentType: 'application/octet-stream' },
      { key: 'skip', type: 'file', src: 'ignored.bin', disabled: true }
    ] }),
    post('Xml', { mode: 'raw', raw: '<note>café</note>', options: { raw: { language: 'xml' } } })
  ]
  const input = JSON.stringify({ info, item: [{ name: 'Sub', item: attachments }] })
  const collection = planImport(input).save(root, 'Requests')
  const { requests } = loadCollection(collection)
  assert.equal(requests.length, 4)
  const snapshot = entries => entries.map(({ path }) => {
    const { body, bodyType, bodyRows } = loadRequest(path, { collection: true })
    return { body, bodyType, bodyRows }
  })
  for (const format of ['bruno', 'postman']) {
    const plan = planExport(collection, format === 'postman')
    assert.throws(() => plan.save(root, 'bruno.json'), /reserved/)
    const file = plan.save(root, format + '-export.json')
    const next = planImport(readFileSync(file, 'utf8')).save(root, format)
    assert.deepEqual(snapshot(loadCollection(next).requests), snapshot(requests))
  }
  const [binary, form, mixed] = requests
  const draft = loadRequest(binary.path, { collection: true })
  assert.equal(draft.inherit, true)
  draft.url += '?private=hidden'
  const filename = join(collection, 'packet.dat')
  const bytes = Buffer.from([0, 255, 0, 128, 43])
  const send = approveUpload => scriptedExchange(draft, { entry: binary, approveUpload })
  await assert.rejects(send(), /Review local files/)
  await assert.rejects(send(() => false), /Upload cancelled/)
  await assert.rejects(send(() => true), /Could not read an upload file/)
  const controller = new AbortController()
  await assert.rejects(scriptedExchange(draft, { entry: binary, signal: controller.signal, approveUpload() {
    controller.abort()
    return true
  } }), { name: 'AbortError' })
  let count = 0
  const result = await runCollection(requests, { iterations: 2, approveUpload() {
    count++
    return false
  } }, () => assert.fail('Cancellation must stop the entire run'))
  assert.equal(result, 'Cancelled')
  assert.equal(count, 1)
  assert.deepEqual(sent, [])
  draft.headers.push({ name: 'content-type', value: 'text/plain', enabled: true })
  draft.bodyRows[0].contentType = 'application/x-test-bytes'
  await send(async details => {
    assert.equal(details.url, origin + '/Binary')
    assert.equal(details.hasQuery, true)
    assert.equal(details.method, 'POST')
    assert.deepEqual(details.files, [filename])
    writeFileSync(filename, bytes)
    draft.bodyRows[0].filePath = 'another.dat'
    return true
  })
  assert.deepEqual(sent.shift(), ['/Binary?private=hidden', 'application/x-test-bytes', bytes])
  const data = loadRequest(form.path, { collection: true })
  await scriptedExchange(data, { entry: { ...form, variables: [{ name: 'city', value: 'Zürich' }] } })
  assert.deepEqual(sent.shift(), ['/Form', 'application/x-www-form-urlencoded', Buffer.from('name=a%2Bb&name=Z%C3%BCrich')])
  const multi = loadRequest(mixed.path, { collection: true })
  multi.headers.push({ name: 'Content-Type', value: 'multipart/form-data; boundary=bad', enabled: true })
  await assert.rejects(scriptedExchange(multi, { entry: mixed, approveUpload: () => true }), /boundary/)
  assert.deepEqual(sent, [])
  console.log('PASS body transfer, upload consent, cancellation, status, file MIME and repeated form variables')
} finally {
  server.closeAllConnections()
  if (server.listening) await new Promise(resolve => server.close(resolve))
  rmSync(root, { recursive: true, force: true })
}
