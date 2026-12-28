import assert from 'node:assert/strict'
import { evaluateAssertions, parseAssertions } from './assertions.js'

const response = {
  status: 201, elapsed: 14, method: 'POST', truncated: false,
  headers: [
    { name: 'Content-Type', value: 'application/json; charset=utf-8' },
    { name: 'X-Test', value: 'fixture-private-value' }
  ],
  text: '\ufeff' + JSON.stringify({
    items: [{ name: 'Ada', 'order.id': 101 }], tags: ['red', 'blue'],
    enabled: true, disabled: false, count: 0, nullable: null,
    literal: '123', empty: {}, list: [], link: 'https://example.org:443'
  })
}

const rows = parseAssertions([
  '', '  res.status: 201', '  res.status: eq 404', '  ~res.status: eq 201',
  '  res.headers["x-test"]: eq fixture-private-value', '  res.responseTime: lt 1000', '  '
])
assert.deepEqual(rows.slice(0, 3), [
  { name: 'res.status', value: '201', enabled: true },
  { name: 'res.status', value: 'eq 404', enabled: true },
  { name: 'res.status', value: 'eq 201', enabled: false }
])
assert.deepEqual(evaluateAssertions(rows, response), [
  { name: 'res.status: eq', passed: true },
  { name: 'res.status: eq', passed: false },
  { name: 'res.headers["x-test"]: eq', passed: true },
  { name: 'res.responseTime: lt', passed: true }
])
assert.deepEqual(evaluateAssertions(parseAssertions(['  ~res.status: eq 200']), response), [])

function check(lines, expected, patch = {}) {
  const result = evaluateAssertions(parseAssertions(lines.map(line => '  ' + line)), { ...response, ...patch })
  assert.equal(result.length, lines.length)
  for (const [index, item] of result.entries()) assert.equal(item.passed, expected, lines[index])
}

check([
  'res.status: neq 404', 'res.status: gt 200', 'res.status: gte 201', 'res.status: lte 201',
  'res.status: in [200, 201, 202]', 'res.status: notIn 400, 500', 'res.responseTime: between 14, 20',
  "res.headers['content-type']: startsWith application/json", 'res.headers: isNotEmpty',
  'res.body: isJson', 'res.body.items: isArray', 'res.body.items: length 1',
  'res.body.items[0].name: eq Ada', 'res.body.items[0]["order.id"]: eq 101',
  'res.body.items[0].name: contains d', 'res.body.items[0].name: endsWith da',
  'res.body.tags: contains red', 'res.body.tags: notContains green', 'res.body.tags.length: eq 2',
  'res.body.enabled: isTruthy', 'res.body.disabled: isFalsy', 'res.body.enabled: isBoolean',
  'res.body.enabled: eq true', 'res.body.disabled: eq false', 'res.body.count: isNumber',
  'res.body.nullable: isNull', 'res.body.nullable: isDefined', 'res.body.nullable: eq null',
  'res.body.missing: isUndefined', 'res.body.missing: eq undefined',
  'res.body.literal: isString', 'res.body.literal: "123"', "res.body.literal: eq '123'",
  'res.body.empty: isEmpty', 'res.body.list: isEmpty', 'res.body.link: eq https://example.org:443'
], true)

check([
  'res.status: eq "201"', 'res.responseTime: gt 14', 'res.body.count: isFalsy',
  'res.body.literal: isTruthy', 'res.body.literal: eq 123', 'res.body.nullable: isUndefined',
  'res.body.nullable: isNotEmpty', 'res.body.missing.child: isUndefined',
  'res.body.items: contains Ada', 'res.body.items[0].name: isJson', 'res.body.literal: lt 124',
  'res.body.toString: isDefined', 'res.body.items.map: isDefined'
], false)

check(['res.body: "Hello world"', 'res.body: eq Hello world', 'res.body: length 11'], true, { text: 'Hello world' })
check(['res.body: isJson', 'res.body[0]: eq 3'], true, { text: '[3]', headers: [] })
check(['res.body: isArray', 'res.body: eq 1'], false, { text: 'null' })
check(['res.body: contains Ada', 'res.body: isString', 'res.body.missing: isUndefined',
  'res.body: notContains missing'], false, { truncated: true })
check(['res.status: eq 201', 'res.responseTime: isNumber'], true, { truncated: true })

for (const line of [
  'res.status: eq 201', '  res.status', '  @description("text")', '  res.status: eq',
  '  res.status: gt 1\n  res.body: isString', '  res.body: eq \0', '  res.status: isDefined extra',
  '  req.url: isDefined', '  res.body[foo]: isDefined', '  res.body?.key: isString',
  '  res.headers.content-type: isDefined', '  res.body.__proto__: isDefined',
  '  res.body["constructor"]: isDefined', '  res.body.items.map(x => x.name): length 1',
  '  res.body: eq {{private}}', '  res.body: eq $' + '{process.env.PRIVATE}',
  '  res.body: eq process.exit()', '  res.body: matches /^.*$/', '  res.body: notMatches bad',
  '  res.status: between 200', '  res.status: in [1,]', '  res.body: length -1',
  '  res.status: greaterThan 200', '  res.body: eq "unclosed', '  res.body: eq "{{private}}"',
  '  ~res.body: matches .*', '  res.body: eq [1, 2]'
]) {
  assert.throws(() => parseAssertions([line]), error => {
    assert.equal(error.code, 'BRU_UNSUPPORTED')
    assert.doesNotMatch(error.message, /private|process/i)
    return true
  }, line)
}
