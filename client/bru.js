// Bruno v2, pinned in fetch.mjs. See packages/bruno-lang/v2/src/bruToJson.js
// and jsonToBru.js. Disk headers use "~", unlike the bulk editor's "//".
const fs = process.getBuiltinModule('node:fs')
const methods = ['get', 'head', 'post', 'put', 'patch', 'delete', 'options']
const reserved = ['host', 'content-length', 'transfer-encoding', 'connection',
  'keep-alive', 'proxy-connection', 'te', 'trailer', 'upgrade', 'expect']
const maxBytes = 1024 * 1024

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
    if (value.length > 65535) unsupported('Request body exceeds 65535 UTF-16 units.')
  } else {
    if (/[\r\n]/.test(value)) invalid('Expected a single-line field.')
    if (value.length > 2048 || (value.length > 1024 && Array.from(value).length > 1024)) {
      unsupported('URL and header fields are limited to 1024 characters each.')
    }
  }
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

function check({ method, url, headers, body, bodyType }) {
  if (typeof method !== 'string' || !methods.includes(method.toLowerCase())) {
    unsupported('Unsupported HTTP method.')
  }
  checkEditorText(url)
  if (!/^https?:\/\//i.test(url) || /[\s\\{}#]/.test(url)) {
    invalid('Use an absolute HTTP(S) URL without variables or fragments.')
  }
  let parsed
  try { parsed = new URL(url) } catch { invalid('Invalid request URL.') }
  if (parsed.username || parsed.password) unsupported('Credentials in URLs are unsupported.')
  if (!Array.isArray(headers)) invalid('Expected header rows.')
  const seen = new Set()
  for (const row of headers) {
    checkEditorText(row?.name)
    checkEditorText(row?.value)
    if (typeof row.enabled !== 'boolean' || row.name.startsWith('~') ||
        !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(row.name)) {
      invalid('Invalid header name or missing enabled flag.')
    }
    const key = row.name.toLowerCase()
    if (key === '__proto__') unsupported('Header cannot round-trip through Bruno.')
    if (seen.has(key)) unsupported('Duplicate header names are unsupported.')
    seen.add(key)
    if (reserved.includes(key) || (key === 'accept-encoding' && row.value !== 'identity')) {
      unsupported('This header is managed by the HTTP transport.')
    }
    if (row.value !== row.value.trim() || /[^\t\x20-\x7e\x80-\xff]/.test(row.value) ||
        row.value.includes('{{') || row.value.startsWith("'''")) {
      unsupported('Use literal single-line header values without surrounding whitespace.')
    }
  }
  checkEditorText(body, true)
  if (body.includes('\r') || body.includes('{{')) {
    unsupported('Use literal request bodies with LF line endings.')
  }
  if (!['none', 'json', 'text'].includes(bodyType)) unsupported('Unsupported body type.')
  if (bodyType !== 'none' && ['get', 'head'].includes(method.toLowerCase())) {
    unsupported('GET and HEAD requests cannot have a body.')
  }
  if (bodyType === 'json') {
    try { JSON.parse(body) } catch { invalid('Invalid JSON request body.') }
  }
}

// Apply the editor's implicit body selector before either sending or saving.
export function validateRequest(request) {
  let bodyType = request.bodyType ?? 'none'
  if (request.body === '' && (bodyType === 'json' || ['GET', 'HEAD'].includes(request.method))) bodyType = 'none'
  if (request.body && bodyType === 'none') bodyType = 'text'
  const result = { ...request, bodyType }
  check(result)
  return result
}

function parse(path, source) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const bom = source.startsWith('\ufeff') ? '\ufeff' : ''
  const lines = source.slice(bom.length).split(eol)
  if (lines.some(line => /[\n\r\0]/.test(line))) invalid('Mixed line endings or NUL in .bru file.')
  const blocks = Object.create(null)
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    const match = /^([a-z:]+)[ \t]*\{[ \t]*$/.exec(lines[i])
    if (!match) unsupported('Unsupported .bru syntax or comment.')
    const kind = match[1]
    const key = methods.includes(kind) ? 'request'
      : ['body:json', 'body:text'].includes(kind) ? 'body' : kind
    if (key === kind && !['meta', 'headers', 'docs'].includes(key)) {
      unsupported('Only standalone HTTP requests without scripts, settings or extra blocks are supported.')
    }
    if (blocks[key]) invalid('Duplicate .bru block.')
    if (key === 'body' && (!lines[i].endsWith('{') || lines[i + 1] === '')) {
      unsupported('Use a body opener without trailing spaces and indent blank body lines.')
    }
    const start = i
    while (++i < lines.length && lines[i] !== '}') {
      if (lines[i] && !lines[i].startsWith('  ')) unsupported('Use two-space .bru indentation.')
    }
    if (i === lines.length) invalid('Unclosed .bru block.')
    blocks[key] = { kind, start, end: i, rows: lines.slice(start + 1, i) }
  }
  if (!blocks.meta || !blocks.request) invalid('Missing metadata or request block.')
  const meta = fields(blocks.meta.rows, ['name', 'type', 'seq'])
  if (!meta.name || (meta.type && meta.type !== 'http')) unsupported('Expected a named HTTP request.')
  const http = fields(blocks.request.rows, ['url', 'body', 'auth'])
  if (http.auth !== undefined && http.auth !== 'none') unsupported('Only auth: none is supported.')
  const headers = []
  for (const line of blocks.headers?.rows || []) {
    if (!line.trim()) continue
    const pos = line.indexOf(':')
    if (pos < 0) unsupported('Unsupported .bru header or comment.')
    const name = line.slice(0, pos).trim()
    const enabled = !name.startsWith('~')
    headers.push({ name: enabled ? name : name.slice(1), value: line.slice(pos + 1).trim(), enabled })
  }
  const bodyType = http.body ?? 'none'
  if (blocks.body ? blocks.body.kind !== 'body:' + bodyType : !['none', 'text'].includes(bodyType)) {
    invalid('The body selector must match its body block.')
  }
  const body = (blocks.body?.rows || []).map(line => line.slice(2)).join('\n')
  const request = { path, name: meta.name, method: blocks.request.kind.toUpperCase(),
    url: http.url, headers, body, bodyType, _source: source }
  check(request)
  return { request, blocks, lines, bom, eol }
}

function render(document, edits) {
  const { request, blocks, lines, bom, eol } = document
  const { method, url, headers, body, bodyType } = validateRequest(edits)

  // Replace only edited blocks. Keep spacing, metadata, docs and unchanged
  // payloads verbatim, even if the original lacks a final newline.
  const updates = []
  function replace(key, rows) {
    const block = blocks[key]
    if (block) updates.push({ index: block.start, size: block.end - block.start + 1, rows })
    else updates.push({ index: blocks.request.end + 1, size: 0, rows: ['', ...rows] })
  }
  if (method !== request.method || url !== request.url || bodyType !== request.bodyType) {
    replace('request', [method.toLowerCase() + ' {', '  url: ' + url, '  body: ' + bodyType, '  auth: none', '}'])
  }
  if (body !== request.body || bodyType !== request.bodyType) {
    replace('body', !body ? [] :
      ['body:' + bodyType + ' {', ...body.split('\n').map(line => '  ' + line), '}'])
  }
  if (JSON.stringify(headers) !== JSON.stringify(request.headers)) {
    replace('headers', headers.length === 0 ? [] : ['headers {',
      ...headers.map(h => '  ' + (h.enabled ? '' : '~') + h.name + ': ' + h.value), '}'])
  }
  updates.sort((a, b) => b.index - a.index || b.size - a.size)
  let result = lines
  for (const edit of updates) {
    result = result.slice(0, edit.index).concat(edit.rows, result.slice(edit.index + edit.size))
  }
  return bom + result.join(eol)
}

function transfer(path, edits) {
  try {
    const source = read(path)
    if (edits && (edits.path !== path || edits._source !== source)) conflict()
    const document = parse(path, source)
    if (!edits) return document.request
    const next = render(document, edits)
    if (next === source) return document.request
    if (!(fs.lstatSync(path).mode & 0o222)) fail('BRU_IO', 'The .bru file is read-only.')
    const bytes = new TextEncoder().encode(next)
    if (bytes.length > maxBytes) unsupported('The .bru file exceeds 1 MiB.')
    if (decodeSource(bytes) !== next) invalid('Invalid UTF-8 content.')
    const saved = parse(path, next).request
    const temp = path + '.nona-save'
    fs.writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 })
    try {
      if (read(path) !== source) conflict()
      fs.renameSync(temp, path)
    } catch (error) {
      try { fs.unlinkSync(temp) } catch {}
      throw error
    }
    return saved
  } catch (error) {
    if (error.code === 'EEXIST' || (edits && error.code === 'ENOENT')) conflict()
    if (typeof error.code === 'string' && error.code.startsWith('BRU_')) throw error
    fail('BRU_IO', edits ? 'Could not save the .bru file.' : 'Could not read the .bru file.')
  }
}

export function loadRequest(path) { return transfer(path, null) }
export function saveRequest(path, request) {
  if (!request) invalid('Load a request before saving.')
  return transfer(path, request)
}
