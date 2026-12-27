// Static subset of usebruno/bruno 67a5b48, packages/bruno-js/src/runtime/assert-runtime.js
// and sandbox/quickjs/index.js. Parse both sides as data, never as JavaScript.
const unary = new Set(['isEmpty', 'isNotEmpty', 'isNull', 'isUndefined', 'isDefined',
  'isTruthy', 'isFalsy', 'isJson', 'isNumber', 'isString', 'isBoolean', 'isArray'])
const binary = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'between',
  'contains', 'notContains', 'length', 'startsWith', 'endsWith'])

function unsupported() {
  const error = new Error('Unsupported Bruno assertion. Use a response field and a static comparison.')
  error.code = 'BRU_UNSUPPORTED'
  throw error
}

function fieldPath(name) {
  if (typeof name !== 'string' || name.length > 512) unsupported()
  const base = /^res\.(status|responseTime|body|headers)/.exec(name)
  if (!base) unsupported()
  const path = [base[1]]
  let rest = name.slice(base[0].length)
  while (rest) {
    if (path[0] !== 'body' && !(path[0] === 'headers' && path.length === 1)) unsupported()
    const part = /^(?:\.([A-Za-z_$][\w$]*)|\[(0|[1-9]\d*)\]|\["([\w.$-]+)"\]|\['([\w.$-]+)'\])/.exec(rest)
    if (!part) unsupported()
    const key = part[1] || part[2] || part[3] || part[4]
    if (['__proto__', 'constructor', 'prototype'].includes(key)) unsupported()
    path.push(key)
    rest = rest.slice(part[0].length)
  }
  return path
}

function literal(raw) {
  const text = raw.trim()
  if (!text || /\{\{|\$\{|[\\\x60]/.test(text)) unsupported()
  if (text[0] === '"' || text[0] === "'") {
    if (text.length < 2 || text.slice(-1) !== text[0] || text.startsWith("'''")) unsupported()
    return text.slice(1, -1)
  }
  if (text === 'true') return true
  if (text === 'false') return false
  if (text === 'null') return null
  if (text === 'undefined') return undefined
  if (!Number.isNaN(Number(text))) {
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) unsupported()
    const number = Number(text)
    if (number > Number.MAX_SAFE_INTEGER) return text
    if (number < Number.MIN_SAFE_INTEGER) unsupported()
    return number
  }
  if (/[\[\]{}();'"]/.test(text)) unsupported()
  return text
}

function comparison(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || /[\x00-\x1f\u2028\u2029]/.test(value)) unsupported()
  const space = value.indexOf(' ')
  const op = space < 0 ? value : value.slice(0, space)
  if (unary.has(op)) {
    if (space >= 0) unsupported()
    return { op }
  }
  if (!binary.has(op)) {
    // Bruno also accepts a bare literal as implicit equality.
    if (op === 'matches' || op === 'notMatches' || (space >= 0 && !/^['"]/.test(value))) unsupported()
    return { op: 'eq', rhs: literal(value) }
  }
  if (space < 0) unsupported()
  let raw = value.slice(space + 1).trim()
  if (op === 'in' || op === 'notIn' || op === 'between') {
    if (op !== 'between' && raw.startsWith('[') && raw.endsWith(']')) raw = raw.slice(1, -1)
    const rhs = raw.split(',').map(literal)
    if (op === 'between' && (rhs.length !== 2 || rhs.some(v => typeof v !== 'number'))) unsupported()
    return { op, rhs }
  }
  const rhs = literal(raw)
  if (['gt', 'gte', 'lt', 'lte'].includes(op) && typeof rhs !== 'number') unsupported()
  if (op === 'length' && (!Number.isSafeInteger(rhs) || rhs < 0)) unsupported()
  return { op, rhs }
}

// bruno-lang/v2/src/bruToJson.js keeps duplicate assertions and uses ~ for disabled rows.
export function parseAssertions(lines) {
  if (!Array.isArray(lines)) unsupported()
  const rows = []
  for (const line of lines) {
    if (typeof line !== 'string' || /[\r\n\0]/.test(line)) unsupported()
    if (!line.trim()) continue
    const match = /^  (~?)([^:]+):[ \t]*(.*)$/.exec(line)
    if (!match) unsupported()
    const name = match[2].trim()
    const value = match[3].trim()
    fieldPath(name)
    comparison(value)
    rows.push({ name, value, enabled: !match[1] })
  }
  return rows
}

function compare(lhs, op, rhs) {
  const numeric = typeof lhs === 'number'
  const string = typeof lhs === 'string'
  const array = Array.isArray(lhs)
  const json = typeof lhs === 'object' && lhs !== null
  switch (op) {
    case 'eq': return lhs === rhs
    case 'neq': return lhs !== rhs
    case 'gt': return numeric && lhs > rhs
    case 'gte': return numeric && lhs >= rhs
    case 'lt': return numeric && lhs < rhs
    case 'lte': return numeric && lhs <= rhs
    case 'between': return numeric && lhs >= rhs[0] && lhs <= rhs[1]
    case 'in': return rhs.includes(lhs)
    case 'notIn': return !rhs.includes(lhs)
    case 'contains': return (string || array) && lhs.includes(rhs)
    case 'notContains': return (string || array) && !lhs.includes(rhs)
    case 'startsWith': return string && lhs.startsWith(rhs)
    case 'endsWith': return string && lhs.endsWith(rhs)
    case 'length': return (string || array) && lhs.length === rhs
    case 'isEmpty':
    case 'isNotEmpty': {
      if (!string && !json) return false
      const size = string || array ? lhs.length : Object.keys(lhs).length
      return op === 'isEmpty' ? size === 0 : size !== 0
    }
    case 'isNull': return lhs === null
    case 'isUndefined': return lhs === undefined
    case 'isDefined': return lhs !== undefined
    // Bruno uses Chai's strict .true and .false for these two operators.
    case 'isTruthy': return lhs === true
    case 'isFalsy': return lhs === false
    case 'isJson': return json
    case 'isNumber': return numeric
    case 'isString': return string
    case 'isBoolean': return typeof lhs === 'boolean'
    case 'isArray': return array
  }
}

export function evaluateAssertions(rows, response) {
  const active = rows.filter(row => row.enabled)
  if (!active.length) return []
  const headers = Object.create(null)
  for (const header of response.headers) headers[header.name.toLowerCase()] = header.value
  // Electron's utils/common.js parseDataFromResponse tries JSON regardless of MIME type.
  let body = response.text.replace(/^\ufeff/, '')
  if (!response.truncated) {
    try { body = JSON.parse(body) } catch { /* Plain text remains a string. */ }
  }
  const fields = { status: response.status, responseTime: response.elapsed, headers, body }
  return active.map(row => {
    const path = fieldPath(row.name)
    const { op, rhs } = comparison(row.value)
    const name = row.name + ': ' + op
    if (path[0] === 'body' && response.truncated) return { name, passed: false }
    let value = fields
    for (const key of path) {
      if (value == null) return { name, passed: false }
      value = Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined
    }
    return { name, passed: compare(value, op, rhs) }
  })
}
