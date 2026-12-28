// Independent observer for the packaged client's import/export scenario.
// The original fixture comes from Bruno's pinned browser suite. Only send
// synthetic data to an ephemeral loopback port, never the upstream endpoint.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const tmp = process.argv[2]
const marker = join(tmp, 'transfer-ready')
const publish = (file, value) => writeFileSync(join(tmp, file), value)
const json = file => JSON.parse(readFileSync(file, 'utf8'))
const original = 'client/upstream/e2e/tests/import/postman/fixtures/postman-v21.json'

function serve() {
  const dir = mkdtempSync('/tmp/nona-transfer-')
  const fixture = json(original)
  const [get, post] = fixture.item.map(i => i.request)
  const value = randomUUID()
  get.header = [{ key: 'X-Fixture', value }, { key: 'X-Skip', value: 'never', disabled: true }]
  get.url.query.push({ key: 'hidden', value: 'skip', disabled: true })
  let received = 0
  const server = createServer(async (req, res) => {
    const n = ++received
    try {
      assert.ok(n <= 6, 'Unexpected extra request')
      assert.equal(req.headers.authorization, undefined)
      assert.equal(req.headers['x-skip'], undefined)
      const chunks = []
      for await (const part of req) chunks.push(part)
      const body = Buffer.concat(chunks)
      if (n % 2) {
        assert.equal(req.method, 'GET')
        assert.equal(req.url, '/users?page=1')
        assert.equal(req.headers['x-fixture'], value)
        assert.equal(body.length, 0)
      } else {
        assert.equal(req.method, 'POST')
        assert.equal(req.url, '/users')
        assert.equal(req.headers['content-type'], 'application/json')
        assert.deepEqual(body, Buffer.from(post.body.raw))
      }
      const nonce = randomUUID()
      const payload = JSON.stringify({ nonce })
      res.writeHead(n % 2 ? 200 : 201, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) })
      res.end(payload)
      publish('transfer-' + n, nonce)
      console.log('Verified', n, req.method, req.url, body.length + ' bytes')
    } catch (error) {
      console.error(error)
      publish('failed', 'Unexpected imported request ' + n)
      res.writeHead(400).end()
    }
  })
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }))
  process.once('SIGTERM', () => process.exit(0))
  server.listen(0, '127.0.0.1', () => {
    assert.equal(fixture.variable[0].key, 'baseUrl')
    fixture.variable[0].value = 'http://127.0.0.1:' + server.address().port
    const source = JSON.stringify(fixture, null, 2) + '\n'
    assert.ok(!source.includes('api.example.com') && !source.includes('Authorization'))
    writeFileSync(join(dir, 'source.json'), source, { flag: 'wx', mode: 0o600 })
    publish('transfer-ready', dir)
  })
}

function verify() {
  const dir = readFileSync(marker, 'utf8')
  const names = ['Inventory', 'Bruno copy', 'Postman copy']
  const files = ['Create User.bru', 'Get Users.bru', 'bruno.json', 'collection.bru']
  function mode(path, directory) {
    const stat = lstatSync(path)
    assert.ok(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)
    assert.equal(stat.mode & 0o777, directory ? 0o700 : 0o600, 'File permissions on ' + path)
  }
  mode(dir, true)
  const exports = ['source.json', 'native.json', 'postman.json']
  assert.deepEqual(readdirSync(dir).sort(), [...names, ...exports].sort())
  for (const file of exports) mode(join(dir, file), false)
  for (const name of names) {
    const root = join(dir, name)
    mode(root, true)
    assert.deepEqual(readdirSync(root).sort(), files)
    for (const file of files) {
      mode(join(root, file), false)
      assert.equal(readFileSync(join(root, file), 'utf8'), readFileSync(join(dir, names[0], file), 'utf8'))
    }
  }
  const src = json(join(dir, 'source.json'))
  const bruno = json(join(dir, 'native.json'))
  const postman = json(join(dir, 'postman.json'))
  assert.equal(bruno.version, '1')
  assert.equal(bruno.name, src.info.name)
  assert.equal(postman.info.schema, src.info.schema)
  assert.equal(postman.info.name, src.info.name)
  assert.equal(postman.info.description, src.info.description)
  for (const items of [bruno.items, postman.item]) {
    assert.deepEqual(items.map(i => i.name), src.item.map(i => i.name))
  }
  for (const item of bruno.items) assert.deepEqual(item.request.auth, { mode: 'inherit' })
  for (const item of postman.item) assert.equal(item.request.auth, undefined)
  assert.equal(bruno.items[0].request.url, '{{baseUrl}}/users?page=1')
  assert.equal(bruno.items[1].request.body.json, src.item[1].request.body.raw)
  assert.equal(postman.variable[0].value, src.variable[0].value)
  assert.deepEqual(postman.item[0].request.url.query, src.item[0].request.url.query)
  assert.equal(postman.item[0].request.header[1].disabled, true)
  assert.equal(postman.item[1].request.body.raw, src.item[1].request.body.raw)
  const receipts = Array.from({ length: 6 }, (_, i) => readFileSync(join(tmp, 'transfer-' + (i + 1)), 'utf8'))
  assert.equal(new Set(receipts).size, 6)
  console.log('PASS private modes, exact filenames and identical Bruno files after both JSON round trips')
}

if (process.argv[3] === 'verify') verify()
else serve()
