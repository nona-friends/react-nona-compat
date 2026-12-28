// Bruno v2, pinned in fetch.mjs. See packages/bruno-lang/v2/src/bruToJson.js
// and jsonToBru.js. Disk headers use "~", unlike the bulk editor's "//".
import { parseAssertions } from './assertions.js'
import { parseVariables, variablesText } from './graphql.js'
import { bodyBlock, checkBodyRows, isRowBody, parseBodyRows, renderBodyRows } from './bodies.js'
import { checkWebSocket, readWsMessage, readWsSettings, updateWebSocket } from './ws-file.js'
import { checkGrpc, readGrpcMessage, updateGrpc } from './grpc-file.js'
import { reservedHeaders, validateApiKey } from './auth.js'

const fs = process.getBuiltinModule('node:fs')
const methods = ['get', 'head', 'post', 'put', 'patch', 'delete', 'options']
const authFields = { basic: ['username', 'password'], bearer: ['token'], apikey: ['key', 'value', 'placement'] }
const maxBytes = 1024 * 1024
const bodyModes = ['json', 'text', 'graphql', 'xml', 'sparql', 'formUrlEncoded', 'multipartForm', 'file']
const bodyBlocks = bodyModes.map(bodyBlock)
const scriptKinds = { pre: 'script:pre-request', post: 'script:post-response', tests: 'tests' }
const scriptBlocks = Object.values(scriptKinds)
export const isScriptBlock = kind => scriptBlocks.includes(kind)

function fail(code, message) {
  const error = new Error(message)
  error.code = code
  throw error
}
function invalid(message) { fail('BRU_INVALID', message) }
function unsupported(message) { fail('BRU_UNSUPPORTED', message) }
function conflict() { fail('BRU_CONFLICT', 'File changed or busy. Reload before saving.') }

// GtkEntry counts Unicode code points. Nona's multiline control instead
// budgets UTF-16 code units. Refuse oversize data before GTK can truncate it.
export function checkEditorText(value, multiline = false) {
  if (typeof value !== 'string' || value.includes('\0') || !value.isWellFormed()) {
    invalid('Expected valid Unicode text without NUL characters.')
  }
  if (multiline) {
    if (value.length > 65535) unsupported('Multiline text exceeds 65535 UTF-16 units.')
  } else {
    if (/[\r\n]/.test(value)) invalid('Expected a single-line field.')
    if (value.length > 2048 || (value.length > 1024 && Array.from(value).length > 1024)) {
      unsupported('URL and header fields are limited to 1024 characters each.')
    }
  }
}

// Request, collection and folder scripts share Bruno's v2 text-block grammar.
// Preserve blank lines and remove exactly one indentation level (src/utils.js).
function checkScript(text) {
  checkEditorText(text, true)
  if (text.includes('\r')) invalid('Use LF line endings in scripts.')
}

export function readScripts(rowsFor) {
  const scripts = { pre: '', post: '', tests: '' }
  let found = false
  for (const [field, kind] of Object.entries(scriptKinds)) {
    const rows = rowsFor(kind)
    if (!rows) continue
    found = true
    const text = rows.map(line => line.replace(/^  /, '')).join('\n')
    checkScript(text)
    scripts[field] = text
  }
  return found ? scripts : undefined
}

function decodeSource(bytes) {
  let source
  try {
    // Keep the BOM as part of the source snapshot, including on the first edit.
    source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    invalid('The .bru file must use UTF-8.')
  }
  // Reject even a decoder's silent substitutions. A literal U+FFFD encoded
  // correctly on disk survives this check, unlike a repaired invalid byte.
  const encoded = new TextEncoder().encode(source)
  if (encoded.length !== bytes.length) invalid('The .bru file must use UTF-8.')
  for (let i = 0; i < bytes.length; i++) {
    if (encoded[i] !== bytes[i]) invalid('The .bru file must use UTF-8.')
  }
  return source
}

export function readBruSource(path) {
  try { return read(path) } catch (error) {
    if (typeof error.code === 'string' && error.code.startsWith('BRU_')) throw error
    fail('BRU_IO', 'Could not read the .bru file.')
  }
}

function read(path) {
  if (typeof path !== 'string' || !path.endsWith('.bru') || path.includes('\0') || !path.isWellFormed()) {
    invalid('Choose an existing .bru file.')
  }
  const stat = fs.lstatSync(path)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1) {
    unsupported('Choose a regular .bru file without links.')
  }
  if (stat.size > maxBytes) unsupported('The .bru file exceeds 1 MiB.')
  const bytes = fs.readFileSync(path)
  if (bytes.length > maxBytes) unsupported('The .bru file exceeds 1 MiB.')
  return decodeSource(bytes)
}

function fields(lines, allowed) {
  const result = Object.create(null)
  for (const line of lines) {
    if (!line.trim()) continue
    const pos = line.indexOf(':')
    const key = line.slice(0, pos).trim()
    const value = line.slice(pos + 1).trim()
    if (pos < 0 || !allowed.includes(key) || value.startsWith("'''")) {
      unsupported('Unsupported .bru field, annotation or comment.')
    }
    if (result[key] !== undefined) invalid('Duplicate .bru field.')
    result[key] = value
  }
  return result
}

// Distinguish a source document with expressions from the literal HTTP input.
// Never pass the interpolated copy to the file writer.
const expression = /\{\{\s*[^{}\r\n]+?\s*\}\}/g

export function validateAuth(auth, headers, url, template = false) {
  if (typeof auth?.type !== 'string' || !Object.hasOwn(authFields, auth.type)) unsupported('Unsupported authentication type.')
  const keys = authFields[auth.type]
  if (Object.keys(auth).some(k => k !== 'type' && !keys.includes(k))) unsupported('Unexpected authentication field.')
  if (auth.type === 'apikey') return validateApiKey(auth, headers, url, template)
  for (const field of keys) {
    const value = auth[field]
    checkEditorText(value)
    if (value.trim() !== value || value.startsWith("'''") || (!template && value.includes('{{'))) {
      invalid('Invalid authentication field.')
    }
  }
  if (auth.type === 'basic' && auth.username.includes(':')) invalid('A Basic username cannot contain a colon.')
  if (auth.type === 'bearer' && (!auth.token || (!template && !/^[!-~]+$/.test(auth.token)))) invalid('Invalid bearer token.')
  if (headers.some(h => h.enabled && h.name.toLowerCase() === 'authorization')) {
    invalid('Use either the Authorization header or the authentication panel.')
  }
}

// Requests, folders and collections use the same credential dictionaries.
export function readAuthBlock(type, rows) {
  if (typeof type !== 'string' || !Object.hasOwn(authFields, type)) unsupported('Unsupported authentication type.')
  if (!Array.isArray(rows)) invalid('Missing authentication block.')
  const auth = { type, ...fields(rows, authFields[type]) }
  validateAuth(auth, [], '', true)
  return auth
}

function authRows(auth) {
  return ['auth:' + auth.type + ' {', ...authFields[auth.type].map(k => '  ' + k + ': ' + auth[k]), '}']
}

export function readHeaderRows(lines) {
  const headers = []
  for (const line of lines) {
    if (!line.trim()) continue
    const pos = line.indexOf(':')
    if (pos < 0) unsupported('Unsupported .bru header or comment.')
    const key = line.slice(0, pos).trim()
    const enabled = !key.startsWith('~')
    const name = enabled ? key : key.slice(1)
    // getKeyString in bruno-lang/v2/src/utils.js quotes template keys.
    const quoted = /^"([^"\\]+)"$/.exec(name)
    headers.push({ name: quoted ? quoted[1] : name, value: line.slice(pos + 1).trim(), enabled })
  }
  return headers
}

function headerRows(headers) {
  return headers.map(row => {
    const key = row.name.includes('{') ? '"' + row.name + '"' : row.name
    return '  ' + (row.enabled ? '' : '~') + key + ': ' + row.value
  })
}

function checkHeaders(headers, { template, socket, grpc, scope }) {
  if (!Array.isArray(headers)) invalid('Expected header rows.')
  const seen = new Set()
  for (const row of headers) {
    checkEditorText(row?.name)
    checkEditorText(row?.value)
    if (typeof row.enabled !== 'boolean' || row.name.startsWith('~') ||
        !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(template ? row.name.replace(/\{\{[ \t]*[\w.-]+[ \t]*\}\}/g, 'var') : row.name)) {
      invalid('Invalid header name or missing enabled flag.')
    }
    const key = row.name.toLowerCase()
    if (key === '__proto__') unsupported('Header cannot round-trip through Bruno.')
    if (grpc && !/^[\w.-]+$/.test(template ? row.name.replace(expression, 'var') : row.name)) {
      invalid('Invalid gRPC metadata name.')
    }
    if (!scope && !grpc && seen.has(key) && !(socket && key === 'sec-websocket-protocol')) {
      unsupported('Duplicate header names are unsupported.')
    }
    seen.add(key)
    if (reservedHeaders.includes(key) || (key === 'accept-encoding' && row.value !== 'identity')) {
      unsupported('This header is managed by the HTTP transport.')
    }
    if (row.value !== row.value.trim() || /[^\t\x20-\x7e\x80-\xff]/.test(row.value) ||
        (!template && row.value.includes('{{')) || row.value.startsWith("'''")) {
      unsupported('Use single-line header values without surrounding whitespace.')
    }
  }
}

export function validateScopeHeaders(headers) {
  checkHeaders(headers, { template: true, scope: true })
  for (const row of headers) {
    if (Object.keys(row).some(key => !['name', 'value', 'enabled'].includes(key))) {
      unsupported('Unsupported inherited header field.')
    }
  }
  return headers
}

// settings.omitHeaders is the v2 list grammar (one token per line).
// It selects runtime defaults, independently of disabled dictionary rows.
export function validateOmitHeaders(names) {
  if (!Array.isArray(names)) invalid('Expected a list of omitted header names.')
  const seen = new Set()
  for (const name of names) {
    checkEditorText(name)
    if (!/^[\w-]+$/.test(name) || seen.has(name.toLowerCase())) {
      invalid('Use distinct names in omitHeaders.')
    }
    seen.add(name.toLowerCase())
  }
  return names
}

function readHttpSettings(block) {
  const other = []
  const rows = block.rows
  for (let i = 0; i < rows.length; i++) {
    if (!/^omitHeaders[ \t]*:[ \t]*\[$/.test(rows[i].trim())) {
      other.push(rows[i])
      continue
    }
    if (block.omit) invalid('Duplicate omitHeaders setting.')
    const start = i
    const names = []
    while (++i < rows.length && rows[i].trim() !== ']') {
      if (rows[i].trim()) names.push(rows[i].trim())
    }
    if (i === rows.length) invalid('Unclosed omitHeaders list.')
    block.omit = { start, end: i, names: validateOmitHeaders(names) }
  }
  // Bruno's own graphql/mutation.bru includes these default settings.
  const settings = fields(other, ['encodeUrl', 'timeout'])
  if ((settings.encodeUrl ?? 'true') !== 'true' || (settings.timeout ?? '0') !== '0') {
    unsupported('Custom request settings are unsupported.')
  }
  return block.omit?.names
}

function writeHttpSettings(block, names) {
  const rows = block ? block.rows.slice() : []
  const list = names.length ? ['  omitHeaders: [', ...names.map(name => '    ' + name), '  ]'] : []
  const { start, end } = block?.omit || { start: rows.length, end: rows.length - 1 }
  return [...rows.slice(0, start), ...list, ...rows.slice(end + 1)]
}

function check(request, template = false) {
  const { method, url, headers, body, bodyType, bodyRows, auth, graphqlVariables = '' } = request
  const socket = bodyType === 'ws'
  const grpc = bodyType === 'grpc'
  if (socket || grpc) {
    if (method !== bodyType.toUpperCase()) invalid('The request type must match its message format.')
  } else if (typeof method !== 'string' || !methods.includes(method.toLowerCase())) {
    unsupported('Unsupported HTTP method.')
  }
  if (!grpc && [request.grpcMethod, request.methodType, request.protoPath].some(value => value !== undefined)) {
    unsupported('gRPC settings cannot be saved to a different request type.')
  }
  checkEditorText(url)
  const target = template ? url.replace(expression, 'var') : url
  if (/[\s\\{}#]/.test(target)) invalid('Invalid URL or unresolved variable.')
  if (!grpc && (!template || target === url)) {
    if (socket) {
      if (!/^wss?:\/\//i.test(url)) invalid('Use an absolute ws:// or wss:// URL.')
    } else if (!/^https?:\/\//i.test(url)) invalid('Use an absolute HTTP(S) URL.')
    let parsed
    try { parsed = new URL(url) } catch { invalid('Invalid request URL.') }
    if (parsed.username || parsed.password) unsupported('Credentials in URLs are unsupported.')
  }
  checkHeaders(headers, { template, socket, grpc })
  if (request.omitHeaders !== undefined) {
    if (socket || grpc) unsupported('Header omissions require HTTP or GraphQL.')
    validateOmitHeaders(request.omitHeaders)
  }
  checkEditorText(body, true)
  if (body.includes('\r') || (!template && body.includes('{{'))) {
    unsupported('Unresolved variable or unsupported line ending in body.')
  }
  if (socket) checkWebSocket(request, template, checkEditorText)
  else if (grpc) checkGrpc(request, template, checkEditorText)
  else if (request.messages !== undefined || (bodyType !== 'none' && !bodyModes.includes(bodyType))) {
    unsupported('Unsupported body type.')
  }
  if (isRowBody(bodyType)) {
    if (body !== '') unsupported('Clear the text body before using form fields or files.')
    checkBodyRows(bodyType, bodyRows, template)
  } else if (bodyRows !== undefined && (!Array.isArray(bodyRows) || bodyRows.length)) {
    unsupported('Clear form fields and files before changing the body type.')
  }
  if (bodyType === 'graphql') {
    if (method.toLowerCase() !== 'post') unsupported('GraphQL requires POST.')
    if (!template && !body.trim()) invalid('Enter a GraphQL query or mutation.')
    checkEditorText(graphqlVariables, true)
    if (graphqlVariables.includes('\r')) invalid('Use LF line endings in GraphQL variables.')
    const json = variablesText(graphqlVariables)
    if (!json.includes('{{')) parseVariables(json)
    else if (!template) invalid('Unresolved GraphQL variable.')
  } else if (graphqlVariables !== '') {
    unsupported('Clear GraphQL variables before changing the body type.')
  }
  if (bodyType !== 'none' && ['get', 'head'].includes(method.toLowerCase())) {
    unsupported('GET and HEAD requests cannot have a body.')
  }
  if (bodyType === 'json' && !(template && body.includes('{{'))) {
    try { JSON.parse(body) } catch { invalid('Invalid JSON request body.') }
  }
  if (auth) {
    validateAuth(auth, headers, url, template)
    if (auth.type === 'apikey' && auth.placement === 'header') {
      const key = template ? auth.key.replace(expression, 'var') : auth.key
      if (socket && /^sec-websocket-/i.test(key)) invalid('Reserved WebSocket API key header.')
      if (grpc && (!/^[\w.-]+$/.test(key) || /^grpc-|^:|-bin$|^user-agent$/i.test(key))) invalid('Invalid API key metadata name.')
      if ((grpc || socket) && /[^\x20-\x7e]/.test(auth.value)) invalid('Use printable ASCII for the API key header.')
    } else if (grpc && auth.type === 'apikey') {
      unsupported('Use a metadata header for a gRPC API key.')
    }
  }
}

// Apply the editor's implicit body selector before either sending or saving.
export function validateRequest(request, template = false) {
  let bodyType = request.bodyType ?? 'none'
  if (request.body === '' && (bodyType === 'json' ||
      (bodyType === 'text' && ['GET', 'HEAD'].includes(request.method)))) bodyType = 'none'
  if (request.body && bodyType === 'none') bodyType = 'text'
  const result = { ...request, bodyType }
  check(result, template)
  return result
}

function parse(path, source, options) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const bom = source.startsWith('\ufeff') ? '\ufeff' : ''
  const lines = source.slice(bom.length).split(eol)
  if (lines.some(line => /[\n\r\0]/.test(line))) invalid('Mixed line endings or NUL in .bru file.')
  const blocks = Object.create(null)
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    const match = /^([a-z:-]+)[ \t]*\{[ \t]*$/.exec(lines[i])
    if (!match) unsupported('Unsupported .bru syntax or comment.')
    const kind = match[1]
    if (kind.startsWith('script:grpc:')) unsupported('gRPC lifecycle scripts are unsupported.')
    const key = methods.includes(kind) || kind === 'ws' || kind === 'grpc' ? 'request'
      : kind === 'body:ws' || kind === 'body:grpc' ? 'messages'
      : kind === 'metadata' ? 'headers'
      : bodyBlocks.includes(kind) ? 'body'
      : kind === 'body:graphql:vars' ? 'graphqlVars'
      : kind.startsWith('auth:') && Object.hasOwn(authFields, kind.slice(5)) ? 'auth' : kind
    if (key === kind && !isScriptBlock(key) &&
        !['meta', 'headers', 'docs', 'params:query', 'vars:pre-request', 'assert', 'settings'].includes(key)) {
      unsupported('This request contains unsupported .bru blocks.')
    }
    if (blocks[key] && key !== 'messages') invalid('Duplicate .bru block.')
    if ((key === 'body' || key === 'graphqlVars' || isScriptBlock(key)) &&
        (!lines[i].endsWith('{') || lines[i + 1] === '')) {
      unsupported('Use an opener without trailing spaces and indent blank text lines.')
    }
    const start = i
    while (++i < lines.length && lines[i] !== '}') {
      if (lines[i] && !lines[i].startsWith('  ')) unsupported('Use two-space .bru indentation.')
    }
    if (i === lines.length) invalid('Unclosed .bru block.')
    const block = { kind, start, end: i, rows: lines.slice(start + 1, i) }
    if (key === 'messages') (blocks.messages ??= []).push(block)
    else blocks[key] = block
  }
  if (!blocks.meta || !blocks.request) invalid('Missing metadata or request block.')
  const rows = []
  let inTags = false
  for (const line of blocks.meta.rows) {
    if (inTags) {
      if (line.trim() === ']') inTags = false
    } else if (/^tags\s*:\s*\[$/.test(line.trim())) inTags = true
    else rows.push(line)
  }
  if (inTags) invalid('Unclosed tags list.')
  const meta = fields(rows, ['name', 'type', 'seq'])
  const socket = meta.type === 'ws'
  const grpc = meta.type === 'grpc'
  const messages = socket || grpc
  if (!meta.name || (meta.type && !['http', 'graphql', 'ws', 'grpc'].includes(meta.type))) {
    unsupported('Expected a named HTTP, GraphQL, WebSocket or gRPC request.')
  }
  if (socket !== (blocks.request.kind === 'ws') || grpc !== (blocks.request.kind === 'grpc') ||
      blocks.messages?.some(block => !messages || block.kind !== 'body:' + meta.type) ||
      (messages && blocks.body) || (blocks.headers && grpc !== (blocks.headers.kind === 'metadata'))) {
    invalid('The metadata, request, headers and message blocks must match the request type.')
  }
  if (grpc && blocks.settings) unsupported('gRPC request settings are unsupported.')
  const omitHeaders = blocks.settings && !socket ? readHttpSettings(blocks.settings) : undefined
  const http = fields(blocks.request.rows, grpc ? ['url', 'method', 'body', 'protoPath', 'auth', 'methodType']
    : ['url', 'body', 'auth'])
  if (messages && http.body !== undefined && http.body !== meta.type) invalid('Incorrect message body selector.')
  const authType = http.auth || 'none'
  const inherited = authType === 'inherit' && (messages || options?.collection || options?.inspect)
  if (!inherited && authType !== 'none' && !Object.hasOwn(authFields, authType)) {
    unsupported('Unsupported auth. Open the collection for inherited settings.')
  }
  let auth
  if (Object.hasOwn(authFields, authType)) {
    if (blocks.auth?.kind !== 'auth:' + authType) invalid('The auth setting must match its block.')
    auth = readAuthBlock(authType, blocks.auth.rows)
  } else if (blocks.auth) unsupported('Inactive auth blocks cannot be edited safely.')
  const headers = readHeaderRows(blocks.headers?.rows || [])
  const bodyType = messages ? meta.type : http.body ?? 'none'
  if ((meta.type === 'graphql') !== (bodyType === 'graphql') ||
      (blocks.graphqlVars && bodyType !== 'graphql')) invalid('GraphQL request and body types must match.')
  if (blocks.body ? blocks.body.kind !== bodyBlock(bodyType) : bodyType === 'json') {
    invalid('The body selector must match its body block.')
  }
  const bodyLines = blocks.body?.rows || []
  const body = isRowBody(bodyType) ? '' : bodyLines.map(line => line.slice(2)).join('\n')
  const request = { path, name: meta.name, method: blocks.request.kind.toUpperCase(),
    url: http.url, headers, body, bodyType, _source: source }
  if (omitHeaders?.length) request.omitHeaders = omitHeaders
  if (socket) {
    request.messages = (blocks.messages || []).map(readWsMessage)
    if (blocks.settings) request.settings = readWsSettings(fields(blocks.settings.rows, ['timeout', 'keepAliveInterval']))
  }
  if (grpc) {
    request.grpcMethod = http.method ?? ''
    request.methodType = http.methodType ?? ''
    request.protoPath = http.protoPath ?? ''
    request.messages = (blocks.messages || []).map(readGrpcMessage)
  }
  if (isRowBody(bodyType)) request.bodyRows = parseBodyRows(bodyType, bodyLines)
  if (bodyType === 'graphql') {
    request.graphqlVariables = (blocks.graphqlVars?.rows || []).map(line => line.slice(2)).join('\n')
  }
  if (auth) request.auth = auth
  if (blocks.docs) request.docs = blocks.docs.rows.map(line => line.slice(2)).join('\n')
  if (blocks['params:query']) {
    request.query = blocks['params:query'].rows.filter(line => line.trim()).map(line => {
      const pair = /^  ~(?:"((?:[^"\\]|\\")*)"|([^:"{} \t]+)):[ \t]*(.*)$/.exec(line)
      if (!pair) unsupported('Use disabled query rows with quoted keys. Keep active parameters in the URL.')
      const name = pair[2] ?? pair[1].replace(/\\"/g, '"')
      return { name: plain(name), value: pair[3].trim(), enabled: false }
    })
  }
  if (blocks.assert) request.assertions = parseAssertions(blocks.assert.rows)
  const scripts = readScripts(kind => blocks[kind]?.rows)
  if (scripts) request.scripts = scripts
  if (inherited) request.inherit = true
  if (blocks['vars:pre-request']) {
    request.variables = []
    for (const line of blocks['vars:pre-request'].rows) {
      if (!line.trim()) continue
      const pair = /^  (~?)([\w.-]+):[ \t]*(.*)$/.exec(line)
      if (!pair || pair[3].startsWith("'''")) unsupported('Unsupported request variable syntax.')
      request.variables.push({ name: pair[2], value: pair[3].trim(), enabled: !pair[1],
        secret: false, scope: 'request' })
    }
  }
  check(request, true)
  return { request, blocks, lines, bom, eol }
}

function render(document, edits) {
  const { request, blocks, lines, bom, eol } = document
  const { method, url, headers, body, bodyType, auth, graphqlVariables = '' } = validateRequest(edits, true)
  if ((bodyType === 'ws') !== (request.bodyType === 'ws')) {
    unsupported('Cannot convert between HTTP and WebSocket files.')
  }
  if ((bodyType === 'grpc') !== (request.bodyType === 'grpc')) {
    unsupported('Cannot convert between gRPC and other request types.')
  }
  if (request.graphqlVariables && edits.graphqlVariables === undefined) {
    invalid('Clear GraphQL variables explicitly before removing them.')
  }
  if (request.bodyRows?.length && edits.bodyRows === undefined) {
    invalid('Clear form fields and files explicitly before changing the body type.')
  }
  if (request.omitHeaders?.length && edits.omitHeaders === undefined) {
    invalid('Clear header omissions explicitly before removing them.')
  }

  // Replace only edited blocks. Keep spacing, metadata, docs and unchanged
  // payloads verbatim, even if the original lacks a final newline.
  const updates = []
  function replace(key, rows, after = blocks.request) {
    const block = blocks[key]
    if (block) updates.push({ index: block.start, size: block.end - block.start + 1, rows })
    else if (rows.length) updates.push({ index: after.end + 1, size: 0, rows: ['', ...rows] })
  }
  if (bodyType === 'ws') updateWebSocket(document, edits, updates, replace)
  if (bodyType === 'grpc') updateGrpc(document, edits, updates)
  if (JSON.stringify(edits.omitHeaders || []) !== JSON.stringify(request.omitHeaders || [])) {
    const settings = blocks.settings
    const rows = writeHttpSettings(settings, edits.omitHeaders)
    if (settings && rows.some(row => row.trim())) {
      updates.push({ index: settings.start + 1, size: settings.rows.length, rows })
    } else replace('settings', rows.length && edits.omitHeaders.length ? ['settings {', ...rows, '}'] : [])
  }
  if (edits.scripts !== undefined) {
    const scripts = edits.scripts
    if (!scripts || typeof scripts !== 'object' || Array.isArray(scripts) ||
        Object.keys(scripts).some(field => !Object.hasOwn(scriptKinds, field))) {
      invalid('Expected pre-request, post-response and test scripts.')
    }
    // Missing fields preserve existing code. Only an explicit empty string
    // deletes a script. Indent every line, including blank lines and lone "}".
    let after = blocks.request
    for (const [key, block] of Object.entries(blocks)) {
      if (!isScriptBlock(key) && key !== 'docs' && key !== 'settings' && block.end > after.end) after = block
    }
    for (const [field, kind] of Object.entries(scriptKinds)) {
      const block = blocks[kind]
      if (block) after = block
      if (!Object.hasOwn(scripts, field)) continue
      const text = scripts[field]
      checkScript(text)
      if (text === (request.scripts?.[field] ?? '')) continue
      const rows = text.split('\n').map(line => '  ' + line)
      if (!text) replace(kind, [])
      else if (block) updates.push({ index: block.start + 1, size: block.rows.length, rows })
      // Later insertions at the same point are applied first.
      else updates.unshift({ index: after.end + 1, size: 0, rows: ['', kind + ' {', ...rows, '}'] })
    }
  }
  if ((bodyType === 'graphql') !== (request.bodyType === 'graphql')) {
    const type = bodyType === 'graphql' ? 'graphql' : 'http'
    const meta = blocks.meta
    const row = meta.rows.findIndex(line => /^type\s*:/.test(line.trim()))
    updates.push({ index: row < 0 ? meta.end : meta.start + 1 + row, size: row < 0 ? 0 : 1,
      rows: ['  type: ' + type] })
  }
  const mode = auth?.type || (edits.inherit ? 'inherit' : 'none')
  if (bodyType !== 'grpc' && (method !== request.method || url !== request.url || bodyType !== request.bodyType ||
      mode !== (request.auth?.type || (request.inherit ? 'inherit' : 'none')))) {
    const rows = [method.toLowerCase() + ' {', '  url: ' + url]
    // Older WS files select their body implicitly through body:ws blocks.
    if (bodyType !== 'ws' || blocks.request.rows.some(row => /^\s*body\s*:/.test(row))) {
      rows.push('  body: ' + bodyType)
    }
    replace('request', rows.concat('  auth: ' + mode, '}'))
  }
  if (JSON.stringify(auth) !== JSON.stringify(request.auth)) {
    replace('auth', auth ? authRows(auth) : [])
  }
  if (graphqlVariables !== (request.graphqlVariables ?? '') ||
      (bodyType !== 'graphql' && blocks.graphqlVars)) {
    replace('graphqlVars', !graphqlVariables ? [] : ['body:graphql:vars {',
      ...graphqlVariables.split('\n').map(line => '  ' + line), '}'], blocks.body)
  }
  if (body !== request.body || bodyType !== request.bodyType ||
      (isRowBody(bodyType) && JSON.stringify(edits.bodyRows) !== JSON.stringify(request.bodyRows))) {
    const payload = isRowBody(bodyType) ? renderBodyRows(bodyType, edits.bodyRows)
      : body ? body.split('\n').map(line => '  ' + line) : []
    replace('body', payload.length ? [bodyBlock(bodyType) + ' {', ...payload, '}'] : [])
  }
  if (JSON.stringify(headers) !== JSON.stringify(request.headers)) {
    replace('headers', headers.length === 0 ? [] : [bodyType === 'grpc' ? 'metadata {' : 'headers {',
      ...headerRows(headers), '}'])
  }
  updates.sort((a, b) => b.index - a.index || b.size - a.size)
  let result = lines
  for (const edit of updates) {
    result = result.slice(0, edit.index).concat(edit.rows, result.slice(edit.index + edit.size))
  }
  return bom + result.join(eol)
}

function plain(value) {
  checkEditorText(value)
  if (!value.trim() || value.trim() !== value || value.startsWith("'''")) invalid('Invalid imported name.')
  return value
}

function pairRows(rows, variables = false) {
  return rows.map(row => {
    const key = plain(row.name)
    checkEditorText(row.value)
    if (/^~|:/.test(key) || typeof row.enabled !== 'boolean' || row.secret ||
        row.value.trim() !== row.value || row.value.startsWith("'''") ||
        (variables && (!/^[\w.-]+$/.test(key) || key === '__proto__'))) {
      unsupported('A variable, assertion or query row cannot be represented in BRU.')
    }
    return '  ' + (row.enabled ? '' : '~') + key + ': ' + row.value
  })
}

function metaRows(item, seq, kind) {
  const tags = item.tags || []
  const rows = ['meta {', '  name: ' + plain(item.name)]
  if (kind) rows.push('  type: ' + kind)
  if (!Number.isSafeInteger(seq) || seq < 1) invalid('Expected a positive sequence number.')
  rows.push('  seq: ' + seq)
  if (tags.length) {
    rows.push('  tags: [')
    for (const tag of tags) {
      if (plain(tag) === ']') invalid('Invalid tag.')
      rows.push('    ' + tag)
    }
    rows.push('  ]')
  }
  return rows.concat('}')
}

function multiline(kind, value) {
  checkScript(value)
  return [kind + ' {', ...value.split('\n').map(line => '  ' + line), '}']
}

// New files are rendered from validated fields only. Never trust an imported
// filename, source snapshot or key as an unindented line of Bruno syntax.
export function encodeBru(item, seq, root = false) {
  const req = item.request
  const data = req || item
  const blocks = []
  if (!root) blocks.push(metaRows(item, seq, req ? 'http' : null))
  if (!req && item.headers !== undefined && validateScopeHeaders(item.headers).length) {
    blocks.push(['headers {', ...headerRows(item.headers), '}'])
  }
  if (!req && (item.inherit || item.auth)) {
    if (item.inherit && item.auth) invalid('Choose either inherited or local authentication.')
    const mode = item.inherit ? 'inherit' : item.auth.type
    if (item.auth) {
      if (mode !== 'none') validateAuth(item.auth, [], '', true)
      else if (Object.keys(item.auth).length !== 1) unsupported('Unexpected inactive authentication fields.')
    }
    blocks.push(['auth {', '  mode: ' + mode, '}'])
    if (item.auth && mode !== 'none') blocks.push(authRows(item.auth))
  }
  if (req) {
    // Use the same render path as the normal editor, then parse the result
    // before any files are created. The placeholder is never sent or saved.
    blocks.push(['get {', '  url: https://invalid.invalid/', '  body: none', '  auth: none', '}'])
    if (req.query?.length) {
      if (req.query.some(q => q.enabled !== false)) unsupported('Keep active query parameters in the URL.')
      const query = req.query.map(row => {
        const key = plain(row.name)
        checkEditorText(row.value)
        if (/[\\\t]/.test(key) || row.value !== row.value.trim() || row.value.startsWith("'''")) {
          unsupported('Invalid disabled query key or value.')
        }
        const name = /[:"{} ]/.test(key) ? '"' + key.replaceAll('"', '\\"') + '"' : key
        return '  ~' + name + ': ' + row.value
      })
      blocks.push(['params:query {', ...query, '}'])
    }
    if (req.assertions?.length) blocks.push(['assert {', ...pairRows(req.assertions), '}'])
  }
  if (data.variables?.length) {
    if (!req && data.variables.some(v => v.value.includes('{{'))) unsupported('Templated folder variables are unsupported.')
    blocks.push(['vars:pre-request {', ...pairRows(data.variables, true), '}'])
  }
  if (!req && data.scripts) {
    for (const [key, kind] of Object.entries(scriptKinds)) {
      if (data.scripts[key]) blocks.push(multiline(kind, data.scripts[key]))
    }
  }
  if (data.docs) blocks.push(multiline('docs', data.docs))
  const source = blocks.map(block => block.join('\n')).join('\n\n')
  if (!req) return source ? source + '\n' : ''
  const options = { collection: true }
  const next = render(parse('', source + '\n', options), req)
  parse('', next, options)
  return next
}

export function replaceBruSource(path, source, next) {
  try {
    if (read(path) !== source) conflict()
    if (next === source) return
    if (!(fs.lstatSync(path).mode & 0o222)) fail('BRU_IO', 'The .bru file is read-only.')
    const bytes = new TextEncoder().encode(next)
    if (bytes.length > maxBytes) unsupported('The .bru file exceeds 1 MiB.')
    if (decodeSource(bytes) !== next) invalid('Invalid UTF-8 content.')
    const temp = path + '.nona-save'
    fs.writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 })
    try {
      if (read(path) !== source) conflict()
      fs.renameSync(temp, path)
    } catch (error) {
      try { fs.unlinkSync(temp) } catch {}
      throw error
    }
  } catch (error) {
    if (error.code === 'EEXIST' || error.code === 'ENOENT') conflict()
    if (typeof error.code === 'string' && error.code.startsWith('BRU_')) throw error
    fail('BRU_IO', 'Could not save the .bru file.')
  }
}

export function loadRequest(path, options) { return parse(path, readBruSource(path), options).request }
export function saveRequest(path, request, options) {
  if (!request) invalid('Load a request before saving.')
  if (request.path !== path || typeof request._source !== 'string') conflict()
  const document = parse(path, request._source, options)
  const next = render(document, request)
  const saved = parse(path, next, options).request
  replaceBruSource(path, request._source, next)
  return saved
}
