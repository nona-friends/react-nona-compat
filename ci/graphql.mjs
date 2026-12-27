// A real schema, parser and execution engine with in-memory business data.
// Only the test service runs on Node. The GTK process uses out/native.
import { buildSchema, graphql } from 'graphql'
import { createServer } from 'node:http'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const tmp = process.argv[2]
function publish(file, text) { writeFileSync(join(tmp, file), text) }
const schema = buildSchema([
  'type Query { "Find a product by ID." item(id: ID!): Item, company: Company! }',
  'type Company { ceo: String! }',
  'type Created { success: Boolean! }',
  'input CreateInput { id: String! }',
  'type Item { name: String!, stock: Int!, restricted: String }',
  'type Mutation { reserve(quantity: Int!): Item!, create(payload: CreateInput!): Created! }'
].join('\n'))
const sku = randomUUID().slice(0, 8)
let stock = 10
let received = 0
function product() {
  return { name: 'Tea-' + sku, stock, restricted() { throw new Error('Permission denied') } }
}
const rootValue = {
  company: { ceo: 'Elon Musk' },
  create({ payload }) { return { success: payload.id === '1' } },
  item({ id }) { return id === '23' ? product() : null },
  reserve({ quantity }) {
    if (quantity < 1 || quantity > stock) throw new Error('Insufficient stock')
    stock -= quantity
    return product()
  }
}
const service = createServer(async (req, res) => {
  try {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    if (req.method !== 'POST' || (req.url !== '/api/graphql' && req.headers['x-graph-test'] !== 'native') ||
        req.headers['content-type'] !== 'application/json') throw new Error('Wrong method or headers')
    const { query, variables } = JSON.parse(Buffer.concat(chunks))
    const lookup = query.includes('__schema')
    const blocked = lookup && req.url === '/locked'
    const result = blocked ? { errors: [{ message: 'Introspection disabled' }] }
      : await graphql({ schema, rootValue, source: query, variableValues: variables })
    const payload = JSON.stringify(result)
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) })
    res.end(payload)
    publish('graphql-' + (++received), JSON.stringify({ lookup, blocked, variables, stock, result }))
    console.log('POST', req.url, received, lookup ? 'introspection' : 'execution', stock)
  } catch (error) {
    publish('failed', error.message)
    res.writeHead(400).end()
  }
})
service.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + service.address().port
  function document(path) {
    return ['meta {', '  name: Store', '  type: graphql', '  seq: 1', '}', '',
      'post {', '  url: ' + base + path, '  body: graphql', '  auth: none', '}', '',
      'headers {', '  X-Graph-Test: native', '}', '', 'body:graphql {',
      '  query Product($id: ID!) { item(id: $id) { name restricted } }', '}', '',
      'body:graphql:vars {', '  {"id":"1"}', '}', '', 'assert {', '  res.status: eq 200', '}', ''].join('\n')
  }
  publish('shop.bru', document('/graphql'))
  publish('locked.bru', document('/locked'))
  mkdirSync(join(tmp, 'examples'))
  publish('examples/bruno.json', JSON.stringify({ name: 'Upstream', version: '1' }))
  publish('examples/collection.bru', 'vars:pre-request {\n  localhost: ' + base + '\n}\n')
  for (const name of ['mutation.bru', 'spacex.bru']) {
    publish('examples/' + name, readFileSync(join('client/upstream/packages/bruno-tests/collection/graphql', name)))
  }
  publish('sku', sku)
})
