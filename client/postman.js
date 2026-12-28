// Postman Collection v2.0 / v2.1. See usebruno/bruno 67a5b48,
// packages/bruno-converters/src/postman/{postman-to-bruno,bruno-to-postman}.js.
// Only convert what the native editor can preserve. Never translate or run code.
import { checkEditorText, validateAuth, validateRequest } from './bru.js'
import { isRowBody } from './bodies.js'
import { scopeCredentials } from './scope-auth.js'
import { validateOmitHeaders } from './inherited-headers.js'

const schema = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
const supported = /^https:\/\/schema\.(?:get)?postman\.com\/json\/collection\/v2\.[01]\.0\/collection\.json$/
const authKeys = { basic: ['username', 'password'], bearer: ['token'], apikey: ['key', 'value', 'in'] }

function reject(message = 'Unsupported or incomplete Postman data.') {
  const error = new Error(message)
  error.code = 'BRU_UNSUPPORTED'
  throw error
}

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) reject()
}

function list(value) {
  if (!Array.isArray(value)) reject()
  return value
}

function text(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0')) reject()
  return value
}

function label(value) {
  checkEditorText(value)
  if (!value || value.trim() !== value || value.startsWith("'''") || /[\x00-\x1f\x7f]/.test(value)) reject()
  return value
}

function description(value) {
  if (value == null || value === '') return {}
  if (typeof value === 'object') {
    fields(value, ['content', 'type', 'version'])
    value = value.content
  }
  const docs = text(value).replace(/\r\n/g, '\n')
  checkEditorText(docs, true)
  if (docs.includes('\r')) reject()
  return { docs }
}

function variableName(name) {
  if (!/^[\w.-]+$/.test(label(name)) || name.split('.').some(k =>
    !k || ['constructor', 'prototype', '__proto__'].includes(k)) || name.split('.')[0] === 'process') {
    reject('Use literal variable names without dynamic providers.')
  }
  return name
}

function template(value) {
  text(value)
  let start = 0
  while ((start = value.indexOf('{{', start)) !== -1) {
    const end = value.indexOf('}}', start + 2)
    if (end < 0) reject('Incomplete Postman variable reference.')
    variableName(value.slice(start + 2, end).trim())
    start = end + 2
  }
}

function enabled(row) {
  if (row.disabled !== undefined && typeof row.disabled !== 'boolean') reject()
  return !row.disabled
}

function scalar(value) {
  if (value == null) return ''
  return typeof value === 'boolean' || Number.isFinite(value) ? String(value) : text(value)
}

function variables(rows, importing) {
  const names = new Set()
  return list(rows).map(row => {
    if (importing) {
      fields(row, ['key', 'id', 'type', 'value', 'disabled', 'description', 'system'])
      if (row.system || row.description || ![undefined, 'string', 'default', 'number', 'boolean', 'any'].includes(row.type)) {
        reject('Unsupported Postman variable type or metadata.')
      }
    } else {
      fields(row, ['name', 'value', 'enabled', 'secret', 'scope'])
      if (row.secret || (row.scope && row.scope !== 'collection') || typeof row.enabled !== 'boolean') {
        reject('Only plain collection variables can be exported.')
      }
    }
    const name = variableName(importing ? row.key ?? row.id : row.name)
    const value = importing ? scalar(row.value) : text(row.value)
    checkEditorText(value)
    if (names.has(name) || value.trim() !== value || value.startsWith("'''") || value.includes('{{')) {
      reject('Use unique, single-line literal collection variables.')
    }
    names.add(name)
    return importing ? { name, value, enabled: enabled(row) }
      : { key: name, value, type: 'string', disabled: !row.enabled }
  })
}

function pair(row) {
  fields(row, ['key', 'value', 'type', 'description', 'disabled'])
  if (row.description || ![undefined, 'text', 'default', 'string'].includes(row.type)) reject()
  return { name: label(row.key), value: scalar(row.value), enabled: enabled(row) }
}

function headers(value) {
  if (typeof value === 'string') value = value.split(/\r?\n/).filter(Boolean)
  return list(value ?? []).map(row => {
    if (typeof row !== 'string') return pair(row)
    const colon = row.indexOf(':')
    if (colon < 1) reject('Invalid Postman header.')
    return { name: row.slice(0, colon).trim(), value: row.slice(colon + 1).trim(), enabled: true }
  })
}

// Pinned bruno-converters maps automatic header exclusions at item level.
// Explicit collection/folder headers have no equivalent in a Postman group.
function readExclusions(item) {
  const disabled = item.protocolProfileBehavior?.disabledSystemHeaders
  if (disabled == null) return {}
  if (typeof disabled !== 'object' || Array.isArray(disabled)) reject()
  const names = validateOmitHeaders(Object.keys(disabled))
  if (names.some(name => name.toLowerCase() === '__proto__' || typeof disabled[name] !== 'boolean')) reject()
  const omitHeaders = names.filter(name => disabled[name])
  return omitHeaders.length ? { omitHeaders } : {}
}

function writeExclusions(request) {
  if (request.omitHeaders === undefined) return {}
  const names = validateOmitHeaders(request.omitHeaders)
  if (!names.length) return {}
  const disabledSystemHeaders = {}
  for (const name of names) {
    const key = name.toLowerCase()
    if (key === '__proto__') reject()
    disabledSystemHeaders[key] = true
  }
  return { protocolProfileBehavior: { disabledSystemHeaders } }
}

function checkScopeHeaders(node) {
  if (node.headers !== undefined && list(node.headers).length) {
    reject('Postman cannot preserve collection or folder headers. Use Bruno JSON.')
  }
}

function checkedAuth(auth) {
  scopeCredentials(auth)
  for (const value of Object.values(auth)) template(value)
  return auth
}

// Preserve the declaring scope, including unused credentials and explicit
// noauth barriers. Postman represents inheritance by a missing or null auth.
function authorization(auth, scope) {
  if (auth == null) return scope === 'collection' ? {} : { inherit: true }
  const type = auth.type
  if (type === 'noauth') {
    fields(auth, ['type', 'noauth'])
    if (auth.noauth != null) reject()
    return scope === 'request' ? {} : { auth: { type: 'none' } }
  }
  if (typeof type !== 'string' || !Object.hasOwn(authKeys, type)) reject('Unsupported Postman authentication.')
  fields(auth, ['type', type])
  const keys = authKeys[type]
  const result = { type }
  const values = auth[type]
  if (Array.isArray(values)) {
    for (const row of values) {
      const field = pair(row)
      if (!field.enabled || row.value == null || !keys.includes(field.name) || Object.hasOwn(result, field.name)) reject()
      result[field.name] = field.value
    }
  } else {
    fields(values, keys)
    for (const key of keys) {
      if (!Object.hasOwn(values, key)) continue
      if (values[key] == null) reject()
      result[key] = scalar(values[key])
    }
  }
  if (type === 'apikey') {
    // postman-to-bruno.js defaults an absent "in" to a header.
    if (![undefined, 'header', 'query'].includes(result.in)) reject('Unsupported API key placement.')
    result.placement = result.in === 'query' ? 'queryparams' : 'header'
    delete result.in
  }
  return { auth: checkedAuth(result) }
}

function exportAuth(source, scope) {
  const { auth, inherit } = source
  if (inherit !== undefined && typeof inherit !== 'boolean') reject()
  if (inherit && (auth || scope === 'collection')) reject()
  if (auth == null) return scope === 'request' && !inherit ? { auth: { type: 'noauth' } } : {}
  if (auth.type === 'none' && scope !== 'request') {
    fields(auth, ['type'])
    return { auth: { type: 'noauth' } }
  }
  const { type } = checkedAuth(auth)
  const rows = authKeys[type].map(key => {
    const value = key === 'in' ? (auth.placement === 'queryparams' ? 'query' : 'header') : auth[key]
    return { key, value, type: 'string' }
  })
  return { auth: { type, [type]: rows } }
}

function effective(node, parent) {
  return node.auth?.type === 'none' ? undefined : node.auth ?? parent
}

// Split before URL parsing can escape {{variables}}, normalize paths or lose
// repeated keys. Keep key-only flags distinct from an explicit empty value.
function splitUrl(raw) {
  checkEditorText(raw)
  const parts = /^(?:([^:/?#]+):\/\/)?(\[[^\]]+\]|[^:/?#]+)(?::([^/?#]+))?(?:\/([^?#]*))?(?:\?([^#]*))?$/.exec(raw)
  if (!parts) reject('Expected a Postman HTTP URL without fragments.')
  const [, protocol, host, port, path, query] = parts
  if ((protocol ? !/^(?:https?|\{\{[\w.-]+\}\})$/i.test(protocol) : !host.startsWith('{{')) ||
      host.includes('@') || (port && !/^(?:\d+|\{\{[\w.-]+\}\})$/.test(port))) {
    reject('Expected an HTTP URL without embedded credentials.')
  }
  return { protocol, host, port, path, query }
}

function urlOf(url) {
  if (typeof url === 'string') return { url }
  fields(url, ['raw', 'protocol', 'host', 'port', 'path', 'query', 'variable', 'hash'])
  if (url.hash || list(url.variable ?? []).length) reject('Postman path variables and fragments are unsupported.')
  const host = Array.isArray(url.host) ? url.host.map(text).join('.') : text(url.host ?? '')
  const path = Array.isArray(url.path) ? url.path.map(text).join('/') : text(url.path ?? '').replace(/^\//, '')
  const protocol = text(url.protocol ?? '')
  const port = scalar(url.port)
  const scheme = protocol ? protocol + '://' : host.startsWith('{{') ? '' : 'http://'
  const raw = text(url.raw ?? '') || scheme + host + (port ? ':' + port : '') + (path ? '/' + path : '')
  const parts = splitUrl(raw)
  if ((host && host !== parts.host && host !== parts.host + ':' + parts.port) ||
      (protocol && protocol !== parts.protocol) || (port && port !== parts.port) ||
      (path && path !== parts.path)) reject('Conflicting Postman URL components.')
  const query = list(url.query ?? [])
  if (!query.length) return { url: raw }
  const all = [], active = [], disabled = []
  for (const row of query) {
    const field = pair(row)
    const name = field.name.replace(/[\s&#=]/gu, encodeURIComponent)
    const value = field.value.replace(/[\s&#]/gu, encodeURIComponent)
    const part = name + (row.value == null ? '' : '=' + value)
    all.push(part)
    if (field.enabled) active.push(part)
    else disabled.push(field)
  }
  const encoded = active.join('&')
  if (parts.query && parts.query !== encoded && parts.query !== all.join('&')) {
    reject('Conflicting raw and structured Postman query parameters.')
  }
  const base = raw.split('?')[0]
  return { url: base + (encoded ? '?' + encoded : ''), ...(disabled.length ? { query: disabled } : {}) }
}

function formBody(body) {
  fields(body, ['mode', body.mode, 'disabled'])
  const rows = list(body[body.mode])
  if (!rows.length) reject('Empty Postman forms cannot be converted.')
  const multipart = body.mode === 'formdata'
  const bodyRows = rows.map(row => {
    if (!multipart) return pair(row)
    fields(row, ['key', 'type', 'disabled', 'description', 'value', 'src', 'contentType'])
    const type = row.type ?? 'text'
    const common = { name: label(row.key), type, enabled: enabled(row), contentType: text(row.contentType ?? '') }
    if (row.description) reject('Form annotations cannot be preserved.')
    if (type === 'text' && row.src == null) return { ...common, value: scalar(row.value) }
    if (type !== 'file' || row.value != null) reject('Invalid Postman form row.')
    const value = Array.isArray(row.src) ? row.src.map(label) : [label(row.src)]
    if (!value.length) reject('A Postman file row requires a path.')
    return { ...common, value }
  })
  return { bodyType: multipart ? 'multipartForm' : 'formUrlEncoded', body: '', bodyRows }
}

function bodyOf(body, headers) {
  if (body == null) return { bodyType: 'none', body: '' }
  if (body.disabled) reject('Disabled Postman bodies cannot be converted.')
  if (body.mode === 'formdata' || body.mode === 'urlencoded') return formBody(body)
  if (body.mode === 'file') {
    fields(body, ['mode', 'file', 'disabled'])
    fields(body.file, ['src'])
    return { bodyType: 'file', body: '',
      bodyRows: [{ filePath: label(body.file.src), selected: true, contentType: '' }] }
  }
  if (body.mode === 'graphql') {
    fields(body, ['mode', 'graphql', 'disabled'])
    let operation = body.graphql
    if (typeof operation === 'string') {
      try { operation = JSON.parse(operation) } catch { reject('Invalid Postman GraphQL payload.') }
    }
    fields(operation, ['query', 'variables'])
    const values = operation.variables ?? ''
    return { bodyType: 'graphql', body: text(operation.query).replace(/\r\n/g, '\n'),
      graphqlVariables: typeof values === 'string' ? values.replace(/\r\n/g, '\n') : JSON.stringify(values) }
  }
  if (body.mode !== 'raw') reject('Unsupported Postman body mode.')
  fields(body, ['mode', 'raw', 'options', 'disabled'])
  fields(body.options ?? {}, ['raw'])
  fields(body.options?.raw ?? {}, ['language'])
  const language = body.options?.raw?.language
  if (![undefined, 'text', 'json', 'xml'].includes(language)) reject('Unsupported Postman raw body language.')
  const mime = headers.find(h => h.enabled && h.name.toLowerCase() === 'content-type')?.value ?? ''
  const json = language ? language === 'json' : /\/(?:[\w.-]+\+)?json(?:;|$)/i.test(mime)
  if (json && body.raw === '') reject('An empty JSON request body is unsupported.')
  return { bodyType: json ? 'json' : language === 'xml' ? 'xml' : 'text', body: text(body.raw).replace(/\r\n/g, '\n') }
}

function checked(request, parent) {
  const result = validateRequest(request, true)
  splitUrl(result.url)
  template(result.url)
  template(result.body)
  for (const row of result.bodyRows ?? []) {
    if (result.bodyType === 'file') continue
    template(row.name)
    if (row.type !== 'file') template(row.value)
  }
  if (result.graphqlVariables) template(result.graphqlVariables)
  for (const row of [...result.headers, ...list(result.query ?? [])]) {
    fields(row, ['name', 'value', 'enabled'])
    template(row.name)
    template(row.value)
  }
  for (const row of result.query ?? []) {
    if (row.enabled !== false || /^~|\\/.test(label(row.name))) reject('Unsupported disabled query key.')
    checkEditorText(row.value)
    if (row.value.trim() !== row.value || row.value.startsWith("'''")) reject()
  }
  if (result.inherit && parent) validateAuth(parent, result.headers, result.url, true)
  return result
}

function exportUrl(request) {
  const raw = request.url
  const { protocol, host, port, path, query } = splitUrl(raw)
  const url = { raw, host: host.includes('{{') || host.startsWith('[') ? [host] : host.split('.') }
  if (protocol) url.protocol = protocol
  if (port) url.port = port
  if (path !== undefined) url.path = path.split('/')
  const entries = query ? query.split('&').map(part => {
    const index = part.indexOf('=')
    const key = label(index < 0 ? part : part.slice(0, index))
    return { key, value: index < 0 ? null : part.slice(index + 1) }
  }) : []
  for (const { name, value } of request.query ?? []) entries.push({ key: name, value, disabled: true })
  if (entries.length) url.query = entries
  return url
}

function docs(value) {
  return value?.docs ? { description: text(value.docs) } : {}
}

function exportRequest(source, parent) {
  if (source?.scripts || source?.assertions?.length || source?.variables?.length) {
    reject('Postman export cannot preserve request scripts, tests, assertions or variables.')
  }
  fields(source, ['name', 'path', '_source', 'method', 'url', 'headers', 'omitHeaders', 'query', 'auth', 'inherit',
    'body', 'bodyType', 'bodyRows', 'graphqlVariables', 'docs', 'assertions', 'variables'])
  const req = checked(source, parent)
  const item = { method: req.method.toUpperCase(), url: exportUrl(req), ...docs(req),
    header: req.headers.map(h => ({ key: h.name, value: h.value, disabled: !h.enabled })) }
  if (req.bodyType === 'graphql') {
    item.body = { mode: 'graphql', graphql: { query: req.body, variables: req.graphqlVariables ?? '' } }
  } else if (req.bodyType === 'file') {
    const [row] = req.bodyRows
    if (req.bodyRows.length !== 1 || !row.selected || row.contentType) {
      reject('Postman binary bodies require a single file with no per-file type.')
    }
    item.body = { mode: 'file', file: { src: row.filePath } }
  } else if (isRowBody(req.bodyType)) {
    if (!req.bodyRows.length) reject('Empty Postman forms cannot be converted.')
    const mode = req.bodyType === 'multipartForm' ? 'formdata' : 'urlencoded'
    const entries = req.bodyRows.map(row => {
      const form = { key: row.name, type: row.type ?? 'text', disabled: !row.enabled }
      if (row.contentType) form.contentType = row.contentType
      if (row.type === 'file') form.src = row.value.length === 1 ? row.value[0] : [...row.value]
      else form.value = row.value
      return form
    })
    item.body = { mode, [mode]: entries }
  } else if (req.bodyType === 'sparql') {
    reject('Postman raw bodies cannot preserve the SPARQL mode. Use Bruno JSON.')
  } else if (req.bodyType !== 'none') {
    item.body = { mode: 'raw', raw: req.body, options: { raw: { language: req.bodyType } } }
  }
  return { ...item, ...exportAuth(req, 'request') }
}

export function exportPostman(tree, { inRunnerOrder = false } = {}) {
  function items(rows, parent, depth) {
    if (depth > 32) reject('Bruno folders are nested too deeply.')
    const entries = list(rows).map((item, index) => {
      if (item?.scripts || item?.variables?.length || item?.tags?.length) {
        reject('Postman export cannot preserve folder scripts, scoped variables or tags.')
      }
      const common = ['name', 'seq', 'tags']
      const seq = item?.seq ?? index + 1
      if (!Number.isSafeInteger(seq) || seq < 1) reject('Invalid Bruno sequence.')
      const name = label(item?.name)
      if (item.items !== undefined) {
        fields(item, [...common, 'items', 'docs', 'variables', 'auth', 'inherit', 'headers'])
        checkScopeHeaders(item)
        return { seq, value: { name, ...docs(item), ...exportAuth(item, 'folder'),
          item: items(item.items, effective(item, parent), depth + 1) } }
      }
      fields(item, [...common, 'request'])
      const request = exportRequest(item.request, parent)
      if (request.method === 'OPTIONS' && request.body) reject('Postman would prune this OPTIONS body.')
      return { seq, value: { name, request, ...writeExclusions(item.request) } }
    })
    // Native discovery orders folders and requests independently. Its
    // effective run order takes precedence over their overlapping seq values.
    if (!inRunnerOrder) entries.sort((a, b) => a.seq - b.seq)
    return entries.map(row => row.value)
  }
  if (tree?.scripts || tree?.tags?.length || (tree?.scriptFlow && tree.scriptFlow !== 'sandwich')) {
    reject('Postman export cannot preserve collection scripts, custom flow or tags.')
  }
  fields(tree, ['name', 'docs', 'variables', 'items', 'tags', 'environments', 'scriptFlow', 'auth', 'headers'])
  checkScopeHeaders(tree)
  if (list(tree.environments ?? []).length) reject('Postman collections cannot include environments.')
  return { info: { name: label(tree.name), schema, ...docs(tree) }, ...exportAuth(tree, 'collection'),
    variable: variables(tree.variables ?? [], false), item: items(tree.items, effective(tree), 0) }
}

function common(node, allowed, behavior = []) {
  if (list(node?.event ?? []).length) reject('Postman scripts and tests cannot be translated safely.')
  if (list(node?.response ?? []).length) reject('Postman response examples are unsupported.')
  fields(node, [...allowed, 'event', 'protocolProfileBehavior'])
  fields(node.protocolProfileBehavior ?? {}, behavior)
}

export function importPostman(input) {
  if (input?.collection) {
    fields(input, ['collection'])
    input = input.collection
  }
  if (typeof input?.info?.schema !== 'string' || !supported.test(input.info.schema)) {
    reject('Expected a Postman v2.0 or v2.1 collection.')
  }
  common(input, ['info', 'item', 'auth', 'variable'])
  function items(rows, parent, depth) {
    if (depth > 32) reject('Postman folders are nested too deeply.')
    return list(rows).map(item => {
      const name = label(item?.name)
      if (item.item !== undefined) {
        common(item, ['name', 'id', 'item', 'description', 'auth', 'variable'])
        if (list(item.variable ?? []).length) reject('Folder variables are unsupported.')
        const local = authorization(item.auth, 'folder')
        return { name, ...description(item.description), ...local,
          items: items(item.item, effective(local, parent), depth + 1) }
      }
      common(item, ['name', 'id', 'request', 'response', 'variable', 'description'], ['disabledSystemHeaders'])
      if (list(item.variable ?? []).length) reject('Request variables are unsupported.')
      const src = typeof item.request === 'string' ? { url: item.request } : item.request
      fields(src, ['url', 'method', 'header', 'description', 'auth', 'body'])
      if (item.description && src.description) reject('Duplicate Postman request documentation.')
      const method = text(src.method ?? 'GET').toUpperCase()
      const rows = headers(src.header)
      const request = checked({ name, method, ...urlOf(src.url), headers: rows, ...bodyOf(src.body, rows),
        ...readExclusions(item), ...authorization(src.auth, 'request'), ...description(src.description || item.description) }, parent)
      return { name, request }
    })
  }
  const root = authorization(input.auth, 'collection')
  return { name: label(input.info.name), ...description(input.info.description), ...root,
    variables: variables(input.variable ?? [], true), items: items(input.item, effective(root), 0) }
}
