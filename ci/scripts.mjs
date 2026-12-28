// Only the native client interprets the .bru scripts. This loopback server
// independently checks their effects and generates a fresh ID on every POST.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const tmp = process.argv[2]
const publish = (name, text) => writeFileSync(join(tmp, name), text)
let received = 0
let ticket
const server = createServer(async (req, res) => {
  const n = ++received
  try {
    assert.ok(n <= 3, 'Unexpected extra request')
    assert.ok(existsSync(join(tmp, n === 1 ? 'allow-send' : 'allow-run')), 'Scripts were disabled')
    assert.equal(req.headers['x-group'], 'native-orders')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString()
    if (n < 3) {
      assert.equal(req.method, 'POST')
      assert.equal(req.url, '/orders')
      assert.equal(req.headers['x-edit'], 'saved')
      assert.equal(req.headers['content-type'], 'application/json')
      assert.deepEqual(JSON.parse(body), { city: 'Paris' })
      ticket = randomUUID()
    } else {
      assert.equal(req.method, 'GET')
      assert.equal(req.url, '/receipt')
      assert.equal(body, '')
      // Both template expansion and bru.getVar must see the runner's ticket,
      // not the earlier single-send result.
      assert.equal(req.headers['x-ticket'], ticket)
      assert.equal(req.headers['x-read'], ticket)
    }
    const status = n < 3 ? 201 : 200
    const payload = JSON.stringify({ ticket })
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) })
    res.end(payload)
    publish('scripts-' + n, ticket)
    console.log('Verified script exchange', n, req.method, req.url, status)
  } catch (error) {
    console.error(error)
    publish('failed', 'Script fixture rejected exchange ' + n)
    res.writeHead(400).end()
  }
})

server.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + server.address().port
  mkdirSync(join(tmp, 'scripts/Orders'), { recursive: true })
  publish('scripts/bruno.json', JSON.stringify({ name: 'Scripted orders', version: '1' }))
  publish('scripts/collection.bru', `script:pre-request {
  bru.setVar("base", "native");
}
`)
  publish('scripts/Orders/folder.bru', `script:pre-request {
  req.setHeader("X-Group", bru.getVar("base") + "-orders");
}
`)
  publish('scripts/Orders/create.bru', `meta {
  name: Create order
  type: http
  seq: 1
}

post {
  url: ${base}/orders
  body: json
  auth: none
}

body:json {
  {"city":"Paris"}
}

assert {
  res.status: eq 201
}

script:pre-request {
  req.setHeader("X-Edit", "original");
}

script:post-response {
  bru.setVar("ticket", res.getBody().ticket);
}

tests {
  test("created", () => {
    expect(res.getStatus()).to.equal(201);
  });
  test("ticket passed", async () => {
    const data = await Promise.resolve(res.getBody());
    expect(data.ticket).to.equal(bru.getVar("ticket"));
  });
}
`)
  publish('scripts/Orders/receipt.bru', `meta {
  name: Check receipt
  type: http
  seq: 2
}

get {
  url: ${base}/receipt
  body: none
  auth: none
}

headers {
  X-Ticket: {{ticket}}
}

script:pre-request {
  req.setHeader("X-Read", bru.getVar("ticket"));
}

tests {
  test("intentional failure", () => {
    expect(res.getStatus()).to.equal(409);
  });
}
`)
  publish('scripts-ready', 'ready')
})
