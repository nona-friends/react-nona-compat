import { checkEditorText, readBruSource, replaceBruSource, validateRequest } from './bru.js'
import { variablesText } from './graphql.js'
import { isRowBody } from './bodies.js'

// Bruno v2 envToJson/jsonToEnv at the client/fetch.mjs revision. Secret
// declarations are references only. This adapter never consults process.env,
// a credential store, scripts or the dynamic mock-variable providers.
function fail(message, code = 'BRU_INVALID') {
  const error = new Error(message)
  error.code = code
  throw error
}
function unsupported() {
  fail('Unsupported environment syntax. Use vars, vars:secret and optional color.', 'BRU_UNSUPPORTED')
}

function checkName(name) {
  checkEditorText(name)
  if (!/^[a-zA-Z0-9_.-]+$/.test(name) ||
      name.split('.').some(key => !key || ['__proto__', 'prototype', 'constructor'].includes(key)) ||
      name === 'process' || name.startsWith('process.')) {
    fail('Expected a literal variable name without dynamic providers.')
  }
}

function checkRows(rows) {
  if (!Array.isArray(rows)) fail('Missing environment variables.')
  const names = new Set()
  for (const row of rows) {
    checkName(row?.name)
    if (names.has(row.name)) fail('Duplicate environment variable.')
    names.add(row.name)
    if (typeof row.enabled !== 'boolean' || (row.secret !== undefined && typeof row.secret !== 'boolean')) {
      fail('Invalid environment variable flags.')
    }
    checkEditorText(row.value, true)
    if (row.secret && row.value !== '') fail('Secret values cannot be stored in an environment file.')
    if (row.value.trim() !== row.value || row.value.includes('\r') || row.value.includes("'''")) {
      fail('Remove surrounding whitespace, carriage returns or triple quotes from the value.')
    }
  }
}

function row(key, value, secret) {
  const enabled = !key.startsWith('~')
  return { name: enabled ? key : key.slice(1), value, enabled, secret }
}

function parse(path, source) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const bom = source.startsWith('\ufeff') ? '\ufeff' : ''
  const lines = source.slice(bom.length).split(eol)
  if (lines.some(line => /[\r\n\0]/.test(line))) unsupported()
  const variables = []
  let start = -1
  let end = -1
  let secrets = false
  let color
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
    if (line.startsWith('color:') && color === undefined) {
      color = line.slice(6).trim()
    } else if (/^vars:secret\s*\[/.test(line) && !secrets) {
      secrets = true
      let list = line.slice(line.indexOf('[') + 1)
      while (!list.endsWith(']')) {
        if (++i >= lines.length) unsupported()
        list += '\n' + lines[i].trim()
      }
      list = list.slice(0, -1).trim()
      if (list) for (const key of list.split(',')) variables.push(row(key.trim(), '', true))
    } else if (/^vars\s*\{$/.test(line) && start === -1) {
      start = i
      while (++i < lines.length && lines[i] !== '}') {
        const entry = lines[i].trim()
        if (!entry) continue
        const colon = entry.indexOf(':')
        if (colon <= 0 || entry.startsWith('@')) unsupported()
        const key = entry.slice(0, colon).trim()
        let value = entry.slice(colon + 1).trim()
        if (value === "'''") {
          const parts = []
          while (++i < lines.length && lines[i].trim() !== "'''") {
            if (lines[i] && !lines[i].startsWith('    ')) unsupported()
            parts.push(lines[i].slice(4))
          }
          if (i === lines.length) unsupported()
          value = parts.join('\n').trim()
        }
        variables.push(row(key, value, false))
      }
      if (i >= lines.length) unsupported()
      end = i
    } else unsupported()
  }
  if (start < 0 && !secrets) unsupported()
  checkRows(variables)
  const name = path.split(/[\\/]/).pop().slice(0, -4)
  const environment = { path, name, variables, color: color ?? '', _source: source }
  return { environment, bom, lines, eol, start, end }
}

export function loadEnvironment(path) {
  return parse(path, readBruSource(path)).environment
}

function environmentBlock(current) {
  const block = ['vars {']
  for (const [key, enabled, value] of current) {
    const prefix = '  ' + (enabled ? '' : '~') + key + ': '
    if (!value.includes('\n')) block.push(prefix + value)
    else {
      block.push(prefix + "'''")
      for (const part of value.split('\n')) block.push('    ' + part)
      block.push("  '''")
    }
  }
  block.push('}')
  return block
}

export function encodeEnvironment({ variables, color = '' }) {
  checkRows(variables)
  checkEditorText(color)
  const lines = environmentBlock(variables.filter(v => !v.secret).map(v => [v.name, v.enabled, v.value]))
  const keys = variables.filter(v => v.secret).map(v => (v.enabled ? '' : '~') + v.name)
  if (keys.length) lines.push('', 'vars:secret [', '  ' + keys.join(',\n  '), ']')
  if (color) lines.push('', 'color: ' + color)
  const source = lines.join('\n') + '\n'
  parse('environment.bru', source)
  return source
}

export function saveEnvironment(path, environment) {
  if (environment?.path !== path || typeof environment?._source !== 'string') {
    fail('Reload the environment before saving.', 'BRU_CONFLICT')
  }
  const { variables, _source } = environment
  checkRows(variables)
  const { environment: previous, bom, lines, eol, start, end } = parse(path, _source)
  const refs = rows => JSON.stringify(rows.filter(v => v.secret).map(v => [v.name, v.enabled]))
  if (refs(variables) !== refs(previous.variables) || previous.color !== environment.color) {
    fail('Secret references and color are read-only.', 'BRU_UNSUPPORTED')
  }
  let next = _source
  const literals = rows => rows.filter(v => !v.secret).map(v => [v.name, v.enabled, v.value])
  const current = literals(variables)
  if (JSON.stringify(current) !== JSON.stringify(literals(previous.variables))) {
    const block = environmentBlock(current)
    // Preserve the complete secret block, color, BOM and line ending style.
    const before = start < 0 ? [] : lines.slice(0, start)
    next = bom + before.concat(block, lines.slice(end + 1)).join(eol)
  }
  const saved = parse(path, next).environment
  replaceBruSource(path, _source, next)
  return saved
}

// mergeVars and interpolate-vars apply collection < environment < folder
// < request. Disabled rows do not mask an enabled parent. Unavailable secret
// references do mask it, to avoid silently sending a different credential.
export function resolver(environment, variables, requestRows) {
  const values = new Map()
  function add(item) {
    if (item?.enabled === false) return
    checkName(item?.name)
    if (item.secret) values.set(item.name, null)
    else {
      checkEditorText(item.value, true)
      values.set(item.name, item.value)
    }
  }
  if (environment) checkRows(environment.variables)
  for (const v of variables) {
    if (!v.scope || v.scope === 'collection') add(v)
    else if (!['folder', 'request'].includes(v.scope)) unsupported()
  }
  for (const v of environment?.variables ?? []) add(v)
  for (const scope of ['folder', 'request']) {
    for (const v of variables) if (v.scope === scope) add(v)
  }
  for (const v of requestRows) add(v)

  const resolved = new Map()
  const visiting = new Set()
  let budget = 1024 * 1024
  let references = 4096
  function lookup(key) {
    checkName(key)
    if (visiting.has(key)) fail('Circular variable reference.')
    if (visiting.size >= 32 || --references < 0) fail('Too many variable references.')
    if (!resolved.has(key)) {
      const value = values.get(key)
      if (value == null) fail('Variable is missing, disabled or requires a secret provider.')
      visiting.add(key)
      resolved.set(key, expand(value))
      visiting.delete(key)
    }
    const result = resolved.get(key)
    budget -= result.length
    if (budget < 0) fail('Variable expansion is too large.')
    return result
  }

  function jsonValue(value) {
    try { JSON.parse(value) } catch { fail('Invalid JSON variable or request body.') }
  }
  function expand(text, json = false, graphql = false) {
    if (typeof text !== 'string') fail('Expected a text field.')
    if (!text.includes('{{')) return text
    const parts = []
    const skeleton = []
    let quoted = false
    let escaped = false
    let position = 0
    for (;;) {
      const index = text.indexOf('{{', position)
      if (index < 0) break
      const close = text.indexOf('}}', index + 2)
      if (close < 0) fail('Unclosed variable reference.')
      const literal = text.slice(position, index)
      let value = lookup(text.slice(index + 2, close).trim())
      if (json || graphql) {
        for (const character of literal) {
          if (escaped) escaped = false
          else if (character === '\\' && quoted) escaped = true
          else if (character === '"') quoted = !quoted
        }
        if (escaped) fail('Invalid escape before a variable.')
        // Inside a string only insert escaped text. Outside, require one
        // complete JSON value, never a comma or injected sibling property.
        if (quoted) value = JSON.stringify(value).slice(1, -1)
        else if (json) jsonValue(value)
        if (json) skeleton.push(literal, quoted ? 'x' : 'null')
      }
      parts.push(literal, value)
      position = close + 2
    }
    const tail = text.slice(position)
    if (json) jsonValue(skeleton.join('') + tail)
    const output = parts.join('') + tail
    if (output.includes('{{')) fail('Unresolved variable reference.')
    if (json) jsonValue(output)
    return output
  }
  return expand
}

// Establish the destination from the saved template before script overrides.
// Path/query variables need not have been set yet (e.g. an earlier response id).
export function originalOrigin(request, environment, variables) {
  const expand = resolver(environment, variables, request.variables ?? [])
  const authority = request.url.match(/^(?:https?:\/\/)?[^/?#]+/i)?.[0]
  if (!authority) fail('Missing request origin.')
  let url
  try { url = new URL(expand(authority)) } catch { fail('Set the request origin outside scripts.') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) fail('Invalid request origin.')
  return url.origin
}

export function resolveRequest(request, environment = null, variables = []) {
  const expand = resolver(environment, variables, request.variables ?? [])
  const headers = []
  for (const header of request.headers) {
    if (header.enabled === false) continue
    if (header.enabled !== true) fail('Missing header enabled flag.')
    headers.push({ name: expand(header.name), value: expand(header.value), enabled: true })
  }
  const isJSON = request.bodyType === 'json' || request.bodyType === 'text' && headers.some(h =>
    h.name.toLowerCase() === 'content-type' && h.value.split(';')[0].toLowerCase().includes('json'))
  const graphql = request.bodyType === 'graphql'
  const result = { method: request.method, url: expand(request.url), headers,
    body: expand(request.body, !graphql && isJSON, graphql), bodyType: request.bodyType }
  if (request.omitHeaders !== undefined) result.omitHeaders = request.omitHeaders
  if (isRowBody(request.bodyType)) {
    if (!Array.isArray(request.bodyRows)) fail('Expected form fields or files.')
    // Only field names and text values expand. No environment, previous
    // response or script can supply a new path to a local file.
    result.bodyRows = request.bodyRows.map(row => {
      if (request.bodyType === 'file') return { ...row }
      const value = row.type === 'file' ? [...row.value] : row.enabled ? expand(row.value) : row.value
      return { ...row, name: row.enabled ? expand(row.name) : row.name, value }
    })
    if (request.path) result.path = request.path
  }
  if (graphql) result.graphqlVariables = expand(variablesText(request.graphqlVariables), true)
  else if (request.graphqlVariables) fail('Clear GraphQL variables before changing the body type.')
  if (request.auth) {
    const { type, username, password, token, key, value, placement } = request.auth
    if (type === 'basic') result.auth = { type, username: expand(username), password: expand(password) }
    else if (type === 'bearer') result.auth = { type, token: expand(token) }
    else if (type === 'apikey') result.auth = { type, key: expand(key), value: expand(value), placement }
    else fail('Unsupported authentication type.', 'BRU_UNSUPPORTED')
  }
  return validateRequest(result)
}
