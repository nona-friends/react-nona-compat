import assert from 'node:assert/strict'
import { buildSchema, graphql } from 'graphql'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { introspect, children, startSelection, toggle, buildSelection, argumentsFor } from './schema.js'

const schema = buildSchema('type Query { item(id: ID!): Item } type Item { name: String } ' +
  'input ReserveInput { count: Int! } type Mutation { clear: Boolean reserve(payload: ReserveInput!): Int }')
const server = createServer(async (req, res) => {
  const parts = []
  for await (const chunk of req) parts.push(chunk)
  const body = JSON.parse(Buffer.concat(parts))
  assert.equal(req.headers['x-schema'], 'test')
  assert.match(body.query, /query IntrospectionQuery/)
  assert.deepEqual(body.variables, {})
  assert.doesNotMatch(body.query, /Dangerous/)
  if (req.url === '/denied') return res.end('{"errors":[{"message":"private"}]}')
  if (req.url === '/huge') return res.end('x'.repeat(8 * 1024 * 1024 + 1))
  return res.end(JSON.stringify(await graphql({ schema, source: body.query })))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const draft = { url: 'http://127.0.0.1:' + server.address().port, headers: [{ name: 'X-Schema', value: 'test', enabled: true }],
    body: 'mutation Dangerous { clear }', graphqlVariables: '{"personal":"omit"}' }
  const read = url => introspect({ ...draft, url }, null, [], true)
  const loaded = await read(draft.url)
  assert.deepEqual(loaded.roots, ['Query', 'Mutation'])
  const [item] = children(loaded.schema, 'Query', [])
  const [name] = children(loaded.schema, 'Query', [item])
  const state = toggle(startSelection(loaded.schema, { body: '' }), [item], name)
  assert.match(buildSelection(loaded.schema, 'Query', state).error, /required arguments/)
  for (const body of ['mutation A { clear } mutation B { clear }', 'mutation { clear @skip(if: true) }',
    'mutation { remove: clear }', 'mutation { clear clear }', 'query Broken(']) {
    const incoming = startSelection(schema, { body })
    assert.match(buildSelection(schema, 'Mutation', incoming).error, /Reset fields/)
  }
  const [clear, reserve] = children(schema, 'Mutation', [])
  const [quantity] = argumentsFor(reserve)
  assert.equal(clear.name, 'clear')
  assert.equal(quantity.name, 'payload.count')
  const mutation = toggle(startSelection(schema, { body: '' }), [], reserve)
  for (const key of [...quantity.parents, quantity.key]) mutation.enabledArgs.add(key)
  mutation.argValues.set(quantity.key, '3')
  const live = buildSelection(schema, 'Mutation', mutation)
  assert.equal((await graphql({ schema, source: live.body, variableValues: JSON.parse(live.graphqlVariables),
    rootValue: { reserve: ({ payload }) => payload.count } })).data.reserve, 3)
  mutation.argValues.set(quantity.key, '3.5')
  assert.match(buildSelection(schema, 'Mutation', mutation).error, /argument types/)
  state.argValues.set('Query.item.id', '23')
  const built = buildSelection(loaded.schema, 'Query', state)
  assert.deepEqual(JSON.parse(built.graphqlVariables), { id: '23' })
  assert.equal((await graphql({ schema, source: built.body, variableValues: JSON.parse(built.graphqlVariables),
    rootValue: { item: ({ id }) => ({ name: 'Item ' + id }) } })).data.item.name, 'Item 23')
  assert.deepEqual(startSelection(loaded.schema, built).selections, state.selections)
  assert.equal(startSelection(loaded.schema, { ...built, graphqlVariables: '// comment\n' + built.graphqlVariables })
    .argValues.get('Query.item.id'), '23')
  assert.equal(toggle(state, [], item).selections.size, 0)
  await assert.rejects(read(draft.url + '/denied'), /introspection failed/)
  await assert.rejects(read(draft.url + '/huge'), /8 MiB/)
  await assert.rejects(read('https://example.org'), /Trace requires/)
  console.log('PASS Bruno query builder, real GraphQL execution, schema authorization, refusal and size limits')
} finally {
  server.close()
  server.closeAllConnections()
}
