import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRequest } from './bru.js'
import { scriptedExchange } from './scripts.js'

// Run the upstream XML, form and binary requests through the actual transport
// and script host. Limit every destination and allowed file to this fixture.
const directory = fileURLToPath(new URL('./upstream/packages/bruno-tests/collection', import.meta.url))
const executable = fileURLToPath(new URL('../out/bruno-script', import.meta.url))
const seen = []
const server = createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const data = Buffer.concat(chunks)
  const contentType = req.headers['content-type']
  seen.push({ method: req.method, path: req.url, contentType, data })
  if (req.url === '/api/file-binary/binary-upload-octet-stream') {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({
      bytesReceived: data.byteLength, contentType, sha256: createHash('sha256').update(data).digest('hex'),
      looksLikeSerializedNodeStream: data.includes(Buffer.from('"_readableState"'))
    }))
  } else {
    res.setHeader('Content-Type', 'text/plain')
    res.end(data)
  }
})

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const host = 'http://127.0.0.1:' + server.address().port
  const options = {
    entry: { directory }, executable, enabled: true, trace: true, signal: AbortSignal.timeout(8000),
    environment: { variables: ['localhost', 'host'].map(name => ({ name, value: host, enabled: true })) }
  }
  const fixture = name => loadRequest(join(directory, name + '.bru'))
  const xml = await scriptedExchange(fixture('echo/echo xml raw'), options)
  assert.equal(xml.status, 200)
  const form = fixture('url-serialization/Duplicate Keys')
  assert.equal(form.url, 'https://echo.usebruno.com')
  form.url = host + '/echo'
  const echoed = await scriptedExchange(form, options)
  assert.equal(echoed.status, 200)
  assert.deepEqual(echoed.checks.map(c => c.passed), [true])
  const file = join(directory, 'file.txt')
  const bytes = await scriptedExchange(fixture('file-binary/binary-upload-octet-stream'), {
    ...options, approveUpload({ url, files }) {
      assert.equal(url, host + '/api/file-binary/binary-upload-octet-stream')
      assert.deepEqual(files, [file])
      return true
    }
  })
  assert.equal(bytes.status, 200)
  assert.deepEqual(bytes.checks.map(c => c.passed), [true, true, true, true, true, true])
  assert.deepEqual(seen, [
    { method: 'POST', path: '/api/echo/xml-raw', contentType: 'application/xml', data: Buffer.from('<hello><world>bruno</world></hello>') },
    { method: 'POST', path: '/echo', contentType: 'application/x-www-form-urlencoded', data: Buffer.from('tags=frontend&tags=api&user=john') },
    { method: 'POST', path: '/api/file-binary/binary-upload-octet-stream', contentType: 'application/octet-stream', data: readFileSync(file) }
  ])
  console.log('PASS three original Bruno HTTP body fixtures, exact bytes, digest assertions and QuickJS tests')
} finally {
  server.closeAllConnections()
  if (server.listening) await new Promise(resolve => server.close(resolve))
}
