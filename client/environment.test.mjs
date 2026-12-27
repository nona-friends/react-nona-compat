import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadEnvironment, resolveRequest, saveEnvironment } from './environment.js'

const dir = mkdtempSync(join(tmpdir(), 'nona-bruno-env-'))
const path = join(dir, 'Local.bru')
const variable = (name, value, enabled = true) => ({ name, value, enabled, secret: false })
const scoped = (scope, name, value, enabled = true) => ({ ...variable(name, value, enabled), scope })
const source = '\ufeff' + [
  'vars {',
  '  origin: http://127.0.0.1:8080',
  '  root: {{origin}}/api',
  '  page: 2',
  '  user.name: Ada "A"',
  '  notes: ' + "'''",
  '    first',
  '    line two',
  "  '''",
  '  ~old: not-for-export',
  '}',
  'vars:secret [',
  '  token,',
  '  ~old_token',
  ']',
  'color: #903D00'
].join('\r\n')
const header = (name, value, enabled = true) => ({ name, value, enabled })
const literal = { method: 'GET', url: 'https://example.org', headers: [], bodyType: 'none', body: '' }
const draft = {
  method: 'POST', url: '{{root}}/search?page={{page}}',
  headers: [header('X-Page-{{page}}', '{{page}}:{{page}}'), header('X-Off', '{{missing}}', false)],
  bodyType: 'json', body: '{"name":"{{user.name}}","notes":"{{notes}}","page":{{page}}}',
  auth: { type: 'basic', username: 'example-{{page}}', password: '{{user.name}}' },
  path: '/not-for-the-network', _source: 'not-for-export'
}

function rejected(fn) {
  assert.throws(fn, error => /^BRU_(INVALID|UNSUPPORTED)$/.test(error.code) &&
    !/not-for-export|credential-value|confidential|old_token/.test(error.message))
}

try {
  writeFileSync(path, source)
  const env = loadEnvironment(path)
  assert.equal(env.name, 'Local')
  assert.equal(env.color, '#903D00')
  assert.deepEqual(env.variables.slice(-3), [
    variable('old', 'not-for-export', false),
    { name: 'token', value: '', enabled: true, secret: true },
    { name: 'old_token', value: '', enabled: false, secret: true }
  ])

  const before = structuredClone({ draft, env })
  const wire = resolveRequest(draft, env)
  assert.deepEqual(wire, {
    method: 'POST', url: 'http://127.0.0.1:8080/api/search?page=2',
    headers: [header('X-Page-2', '2:2')], bodyType: 'json',
    body: JSON.stringify({ name: 'Ada "A"', notes: 'first\nline two', page: 2 }),
    auth: { type: 'basic', username: 'example-2', password: 'Ada "A"' }
  })
  assert.deepEqual({ draft, env }, before)
  assert.deepEqual(resolveRequest(literal, null), literal)
  assert.notEqual(resolveRequest(literal, null).headers, literal.headers)

  const scopes = [scoped('collection', 'page', '1'), scoped('folder', 'page', '3'),
    scoped('folder', 'page', '4', false), scoped('request', 'page', '5')]
  assert.equal(resolveRequest(draft, env, scopes.slice(0, 1)).headers[0].value, '2:2')
  assert.equal(resolveRequest(draft, env, scopes.slice(0, 3)).headers[0].value, '3:3')
  assert.equal(resolveRequest(draft, env, scopes).headers[0].value, '5:5')
  const auth = { type: 'bearer', token: 'fixture-{{page}}' }
  const withVars = { ...draft, auth, variables: [variable('page', '6')] }
  assert.deepEqual(resolveRequest(withVars, env, scopes).auth, { type: 'bearer', token: 'fixture-6' })
  const text = { ...draft, bodyType: 'text', body: '{{notes}}' }
  assert.equal(resolveRequest(text, env).body, 'first\nline two')

  for (const ref of ['old', 'token', 'old_token', 'unbound', 'process.env.HOME', '$randomUUID', '__proto__']) {
    rejected(() => resolveRequest({ ...text, body: '{{' + ref + '}}' }, env))
  }
  rejected(() => resolveRequest({ ...text, body: '{{token}}' }, env,
    [scoped('collection', 'token', 'credential-value')]))
  rejected(() => resolveRequest({ ...literal, headers: [header('X-Test', '{{notes}}')] }, env))
  rejected(() => resolveRequest({ ...literal, auth: { type: 'bearer', token: '{{notes}}' } }, env))
  rejected(() => resolveRequest({ ...literal, url: '{{origin}}/{{notes}}' }, env))
  rejected(() => resolveRequest({ ...text, body: '{{missing' }, env))
  rejected(() => resolveRequest(draft, null))
  rejected(() => resolveRequest(draft, env, [scoped('folder', 'page', '1,"injected":true')]))
  rejected(() => resolveRequest({ ...draft, body: '{"page":1{{page}}}' }, env))
  rejected(() => resolveRequest({ ...draft, body: '{"name":"{{notes}}"}' }, env,
    [scoped('folder', 'notes', '{{key}}'), scoped('folder', 'key', '{{notes}}')]))
  const bomb = [variable('a0', 'a')]
  for (let i = 1; i < 22; i++) bomb.push(variable('a' + i, ('{{a' + (i - 1) + '}}').repeat(2)))
  rejected(() => resolveRequest({ ...text, body: '{{a21}}' }, { variables: bomb }))

  saveEnvironment(path, env)
  assert.equal(readFileSync(path, 'utf8'), source)
  const edited = structuredClone(env)
  edited.variables[2].value = '8'
  const saved = saveEnvironment(path, edited)
  assert.deepEqual(saved, loadEnvironment(path))
  assert.equal(readFileSync(path, 'utf8'), source.replace('page: 2', 'page: 8'))
  assert.throws(() => saveEnvironment(path, env), { code: 'BRU_CONFLICT' })
  const tamper = structuredClone(saved)
  tamper.variables.at(-1).value = 'credential-value'
  rejected(() => saveEnvironment(path, tamper))
  tamper.variables.pop()
  rejected(() => saveEnvironment(path, tamper))
  assert.equal(readFileSync(path, 'utf8'), source.replace('page: 2', 'page: 8'))

  writeFileSync(path, 'vars:secret [token, ~old_token]\n')
  const secrets = loadEnvironment(path)
  secrets.variables.push(variable('host', 'https://example.org'))
  saveEnvironment(path, secrets)
  assert.equal(readFileSync(path, 'utf8'), 'vars {\n  host: https://example.org\n}\nvars:secret [token, ~old_token]\n')
  for (const bad of [
    'extends: parent\nvars {\n}\n',
    'vars {\n  x: one\n  x: two\n}\n',
    'vars {\n  token: confidential\n}\nvars:secret [token]\n',
    'vars:externalsecrets:vault {\n  token: confidential\n}\n',
    'vars {\n  @type(number)\n  port: 80\n}\n',
    'vars {\n  key: confidential\n}\nscript:pre-request {\n  throw new Error()\n}\n'
  ]) {
    writeFileSync(path, bad)
    rejected(() => loadEnvironment(path))
    assert.equal(readFileSync(path, 'utf8'), bad)
  }
  console.log('PASS Bruno environments, scope precedence, JSON, auth, secret references and optimistic saves')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
