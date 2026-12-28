// Bruno JSON v1 at the revision pinned in fetch.mjs. See bruno-schema/src/collections
// and bruno-app/src/utils/{collections/export,importers/bruno-collection,importers/common}.
// Project fields in both directions. Neither filesystem snapshots nor generated UIDs
// belong to the transfer model. Script bodies are plain data throughout conversion.
import { checkEditorText, validateRequest } from './bru.js'
import { scopeCredentials } from './scope-auth.js'
import { parseAssertions } from './assertions.js'
import { isRowBody } from './bodies.js'
import { validateOmitHeaders, validateScopeHeaders } from './inherited-headers.js'

function fail(message, code = 'BRU_UNSUPPORTED') {
  const error = new Error(message)
  error.code = code
  throw error
}
function invalid() { fail('Invalid Bruno collection JSON v1.', 'BRU_INVALID') }
function object(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  if (Object.keys(value).some(key => !keys.includes(key))) fail('Unsupported field in Bruno collection.')
  return value
}
function list(value = []) {
  if (!Array.isArray(value)) invalid()
  return value
}
function empty(value) {
  return value == null || value === '' || (Array.isArray(value) && !value.length)
}
function text(value) {
  checkEditorText(value, true)
  if (value.includes('\r')) fail('Use LF line endings in Bruno text fields.')
  return value
}
function line(value) {
  checkEditorText(value)
  if (value.trim() !== value || value.startsWith("'''")) invalid()
  return value
}
function label(value) {
  if (!line(value) || /[\x00-\x1f\x7f\u2028\u2029]/.test(value)) invalid()
  return value
}
function sequence(value) {
  if (!Number.isSafeInteger(value) || value < 1) invalid()
  return value
}

function pair(row, extra = []) {
  object(row, ['name', 'value', 'enabled', 'uid', 'annotations', 'description', ...extra])
  if (!empty(row.annotations) || !empty(row.description)) fail('Annotated Bruno rows are unsupported.')
  if (typeof row.enabled !== 'boolean') invalid()
  return { name: label(row.name), value: text(row.value), enabled: row.enabled }
}
function variables(rows, scope) {
  const seen = new Set()
  return list(rows).map(row => {
    const entry = pair(row, ['secret', 'scope', 'type', 'local', 'dataType'])
    const { name, value } = entry
    if (!/^[\w.-]+$/.test(name) || name === 'process' || name.startsWith('process.') ||
        name.split('.').some(k => !k || ['__proto__', 'prototype', 'constructor'].includes(k)) ||
        seen.has(name) || value.trim() !== value || value.includes("'''")) invalid()
    seen.add(name)
    if ((row.secret !== undefined && typeof row.secret !== 'boolean') ||
        (row.scope !== undefined && row.scope !== scope)) invalid()
    if (row.local || (row.type != null && row.type !== 'text') ||
        (row.dataType != null && row.dataType !== 'string')) fail('Unsupported Bruno variable type.')
    if (row.secret && (scope || value)) fail('Use empty environment secret references only.')
    if (scope) {
      line(value)
      if (scope !== 'request' && value.includes('{{')) fail('Unsupported inherited variable expression.')
      entry.scope = scope
    }
    entry.secret = row.secret === true
    return entry
  })
}

function readCode(target, data, scope) {
  const vars = object(data.vars ?? {}, ['req', 'res'])
  if (!empty(vars.res)) fail('Post-response variables are unsupported.')
  const rows = variables(vars.req ?? [], scope)
  if (rows.length || scope !== 'request') target.variables = rows
  const script = object(data.script ?? {}, ['req', 'res'])
  const pre = text(script.req ?? '')
  const post = text(script.res ?? '')
  const tests = text(data.tests ?? '')
  if (pre || post || tests) target.scripts = { pre, post, tests }
}
function writeCode(source, scope) {
  const scripts = object(source.scripts ?? {}, ['pre', 'post', 'tests'])
  const req = variables(source.variables, scope).map(({ name, value, enabled }) =>
    ({ name, value, enabled, local: false }))
  return { vars: { req, res: [] }, script: { req: text(scripts.pre ?? ''), res: text(scripts.post ?? '') },
    tests: text(scripts.tests ?? '') }
}

// bruno-schema/src/collections/index.js authSchema allows null inactive
// methods. Any populated inactive dictionary must survive or block export.
const credentials = { basic: ['username', 'password'], bearer: ['token'], apikey: ['key', 'value', 'placement'] }
function readAuth(target, auth, scope) {
  if (auth == null) return
  object(auth, ['mode', ...Object.keys(credentials), 'awsv4', 'digest', 'ntlm', 'oauth1', 'oauth2', 'wsse', 'akamaiEdgegrid'])
  const { mode } = auth
  if (scope !== 'request' && !Object.keys(auth).length) return
  if (typeof mode !== 'string') invalid()
  if (Object.keys(auth).some(key => key !== 'mode' && key !== mode && auth[key] != null)) {
    fail('Inactive Bruno authentication data.')
  }
  if (mode === 'inherit' && scope !== 'collection') target.inherit = true
  else if (mode === 'none') {
    if (scope !== 'request') target.auth = { type: 'none' }
  } else if (Object.hasOwn(credentials, mode)) {
    const fields = object(auth[mode], credentials[mode])
    target.auth = scopeCredentials({ type: mode, ...fields })
  } else fail('Unsupported Bruno authentication.')
}

function writeAuth(source, scope) {
  const { auth, inherit } = source
  if (inherit !== undefined && typeof inherit !== 'boolean') invalid()
  if (inherit) {
    if (auth || scope === 'collection') invalid()
    return { auth: { mode: 'inherit' } }
  }
  // Preserve an absent folder selector. Emitting mode:none here would
  // silently stop requests inheriting from an ancestor after re-import.
  if (auth == null) return scope === 'request' ? { auth: { mode: 'none' } } : {}
  if (auth.type === 'none' && scope !== 'request') {
    object(auth, ['type'])
    return { auth: { mode: 'none' } }
  }
  const { type, ...fields } = scopeCredentials(auth)
  return { auth: { mode: type, [type]: fields } }
}

// Bruno stores raw declarations on each root.request, including disabled rows.
// Never merge them into descendants or resolve template values when transferring.
function scopedHeaders(rows) {
  return validateScopeHeaders(list(rows).map(row => pair(row)))
}

function readRoot(target, root, scope) {
  object(root, ['meta', 'docs', 'request'])
  const meta = object(root.meta ?? {}, ['name', 'seq', 'tags'])
  if (meta.name != null && meta.name !== target.name) fail('Conflicting Bruno names.')
  if (scope === 'folder') {
    if (meta.seq != null) {
      if (target.seq && target.seq !== meta.seq) fail('Conflicting Bruno folder order.')
      target.seq = sequence(meta.seq)
    }
    if (meta.tags != null) {
      const tags = list(meta.tags).map(label)
      if (target.tags.length && JSON.stringify(target.tags) !== JSON.stringify(tags)) fail('Conflicting folder tags.')
      target.tags = tags
    }
  } else if (meta.seq != null || !empty(meta.tags)) fail('Collection tags or order are unsupported.')
  const data = object(root.request ?? {}, ['headers', 'auth', 'script', 'tests', 'vars'])
  const headers = scopedHeaders(data.headers ?? [])
  if (headers.length) target.headers = headers
  if (root.docs != null && text(root.docs)) target.docs = root.docs
  readAuth(target, data.auth, scope)
  readCode(target, data, scope)
}
function writeRoot(source, scope) {
  const root = { docs: text(source.docs ?? ''), request: { headers: scopedHeaders(source.headers), ...writeAuth(source, scope),
    ...writeCode(source, scope) } }
  if (scope === 'folder') {
    root.meta = { name: label(source.name), tags: list(source.tags).map(label) }
    if (source.seq != null) root.meta.seq = sequence(source.seq)
  }
  return root
}

// Enabled query parameters are already in the URL. Keep its exact escaping,
// duplicates and order. Never silently enable a disabled row on import.
function activeParams(url) {
  const index = url.indexOf('?')
  if (index < 0 || index === url.length - 1) return []
  return url.slice(index + 1).split('&').map(part => {
    const at = part.indexOf('=')
    return { name: label(at < 0 ? part : part.slice(0, at)), value: at < 0 ? '' : part.slice(at + 1),
      enabled: true, type: 'query' }
  })
}
function query(row) {
  const item = pair(row, ['type'])
  if (row.type != null && row.type !== 'query') fail('Path parameters are unsupported.')
  line(item.value)
  if (/^[~@]|[&=]/.test(item.name) || (item.enabled ? item.name.includes(':') : item.name.includes('\\'))) {
    fail('Unsupported query parameter name.')
  }
  return item
}
function readParams(data, request) {
  if (!empty(data.params) && !empty(data.query)) fail('Ambiguous query parameters.')
  const params = list(empty(data.params) ? data.query ?? [] : data.params).map(query)
  const active = params.filter(p => p.enabled)
  const url = activeParams(request.url)
  if (params.length && (active.length !== url.length ||
      active.some((p, i) => p.name !== url[i].name || p.value !== url[i].value))) {
    fail('Enabled query parameters must match the URL.')
  }
  const disabled = params.filter(p => !p.enabled)
  if (disabled.length) request.query = disabled
}

// Strip UI-only row ids and copy file references without opening any files.
function bodyRows(mode, input) {
  const rows = list(input)
  if (!rows.length) fail('A form or file body needs at least one row.')
  return rows.map(row => {
    if (mode === 'formUrlEncoded') return pair(row)
    const base = ['contentType', 'uid', 'annotations', 'description']
    object(row, base.concat(mode === 'file' ? ['filePath', 'selected'] : ['name', 'value', 'enabled', 'type']))
    if (!empty(row.annotations) || !empty(row.description)) fail('Annotated body rows are unsupported.')
    const contentType = line(row.contentType ?? '')
    if (mode === 'file') {
      if (typeof row.selected !== 'boolean') invalid()
      return { filePath: label(row.filePath), selected: row.selected, contentType }
    }
    const { type, enabled } = row
    if (typeof enabled !== 'boolean' || !['text', 'file'].includes(type)) invalid()
    const value = type === 'file' ? list(row.value).map(label) : text(row.value)
    return { name: label(row.name), value, enabled, type, contentType }
  })
}

function readRequest(item) {
  const data = object(item.request, ['method', 'url', 'headers', 'params', 'query', 'body', 'auth',
    'script', 'vars', 'tests', 'assertions', 'docs'])
  const body = object(data.body ?? { mode: 'none' }, ['mode', 'json', 'text', 'graphql', 'xml',
    'sparql', 'multipartForm', 'formUrlEncoded', 'file'])
  const mode = body.mode
  if ((!['json', 'text', 'xml', 'sparql', 'graphql', 'none'].includes(mode) && !isRowBody(mode)) ||
      (mode === 'graphql') !== (item.type === 'graphql')) fail('Unsupported or mismatched Bruno request body.')
  for (const key of Object.keys(body)) {
    if (key !== 'mode' && key !== mode && !empty(body[key])) fail('Inactive Bruno request body data.')
  }
  const request = { name: item.name, method: line(data.method).toUpperCase(), url: line(data.url),
    headers: list(data.headers).map(row => pair(row)), bodyType: mode, body: '' }
  if (mode === 'graphql') {
    const graphql = object(body.graphql, ['query', 'variables'])
    request.body = text(graphql.query ?? '')
    request.graphqlVariables = text(graphql.variables ?? '')
  } else if (isRowBody(mode)) request.bodyRows = bodyRows(mode, body[mode])
  else if (mode !== 'none') request.body = text(body[mode])
  readAuth(request, data.auth, 'request')
  if (data.docs != null && text(data.docs)) request.docs = data.docs
  readCode(request, data, 'request')
  readParams(data, request)
  const assertions = list(data.assertions ?? []).map(row => pair(row))
  if (assertions.length) {
    if (assertions.some(a => /^~|:/.test(a.name))) invalid()
    request.assertions = parseAssertions(assertions.map(a => '  ' + (a.enabled ? '' : '~') + a.name + ': ' + line(a.value)))
  }
  // settings is a sibling of request in Bruno JSON v1. These are exclusions
  // for automatic transport headers, independent of explicit request headers.
  const omit = item.settings?.omitHeaders
  if (omit != null && validateOmitHeaders(omit).length) request.omitHeaders = [...omit]
  if (validateRequest(request, true).bodyType !== mode) invalid()
  return request
}

function writeRequest(request) {
  object(request, ['name', 'path', '_source', 'method', 'url', 'headers', 'body', 'bodyType',
    'bodyRows', 'graphqlVariables', 'auth', 'inherit', 'query', 'scripts', 'variables', 'docs', 'assertions', 'omitHeaders'])
  const { method, url, headers, body, bodyType, graphqlVariables } = validateRequest(request, true)
  const payload = { mode: bodyType, formUrlEncoded: [], multipartForm: [], file: [] }
  if (bodyType === 'graphql') payload.graphql = { query: body, variables: graphqlVariables ?? '' }
  else if (isRowBody(bodyType)) payload[bodyType] = bodyRows(bodyType, request.bodyRows)
  else if (bodyType !== 'none') payload[bodyType] = body
  const params = activeParams(url)
  for (const row of list(request.query)) {
    if (row?.enabled !== false) fail('Put enabled query parameters in the URL.')
    params.push({ ...query(row), type: 'query' })
  }
  return { method, url, headers: headers.map(row => pair(row)), params, body: payload, ...writeAuth(request, 'request'),
    ...writeCode(request, 'request'), docs: text(request.docs ?? ''),
    assertions: list(request.assertions).map(row => pair(row)) }
}

function readItems(items, depth = 0) {
  if (depth > 32) fail('Bruno folder nesting is too deep.')
  let next = 1
  return list(items).map(item => {
    object(item, ['type', 'name', 'seq', 'tags', 'uid', 'filename', 'pathname', 'request', 'items',
      'root', 'settings', 'description', 'examples'])
    if (!empty(item.examples) || !empty(item.description)) fail('Bruno examples or descriptions are unsupported.')
    const result = { name: label(item.name), tags: list(item.tags ?? []).map(label) }
    if (item.seq != null) result.seq = sequence(item.seq)
    const settings = object(item.settings ?? {}, ['encodeUrl', 'timeout', 'omitHeaders'])
    if ((settings.encodeUrl ?? true) !== true || ![0, '0'].includes(settings.timeout ?? 0)) {
      fail('Custom request settings are unsupported.')
    }
    if (item.type === 'folder') {
      if (item.request != null) invalid()
      if (list(settings.omitHeaders ?? []).length) fail('Header exclusions require a request.')
      readRoot(result, item.root ?? {}, 'folder')
      result.items = readItems(item.items, depth + 1)
    } else {
      if (!['http', 'graphql'].includes(item.type)) fail('Expected HTTP or GraphQL requests.')
      if (item.root != null || !empty(item.items)) invalid()
      if (!result.seq) result.seq = next++
      result.request = readRequest(item)
    }
    return result
  })
}
function writeItems(items, depth = 0) {
  if (depth > 32) fail('Bruno folder nesting is too deep.')
  let next = 1
  return list(items).map(item => {
    const name = label(item?.name)
    if (item.items !== undefined) {
      object(item, ['name', 'items', 'tags', 'seq', 'scripts', 'docs', 'variables', 'inherit', 'auth', 'headers'])
      const folder = { name, type: 'folder', root: writeRoot(item, 'folder'), items: writeItems(item.items, depth + 1) }
      if (item.seq != null) folder.seq = sequence(item.seq)
      return folder
    }
    object(item, ['name', 'tags', 'seq', 'request'])
    if (!item.request || (item.request.name != null && item.request.name !== name)) invalid()
    const request = writeRequest(item.request)
    const omit = validateOmitHeaders(list(item.request.omitHeaders))
    return { name, type: request.body.mode === 'graphql' ? 'graphql' : 'http',
      ...(omit.length ? { settings: { omitHeaders: [...omit] } } : {}),
      tags: list(item.tags).map(label), seq: sequence(item.seq ?? next++), request }
  })
}

export function readConfig(config, name) {
  object(config, ['version', 'type', 'name', 'scripts', 'proxy', 'ignore', 'size', 'filesCount'])
  if ((config.version ?? '1') !== '1' || (config.type ?? 'collection') !== 'collection' ||
      (config.name ?? name) !== name) invalid()
  if (list(config.ignore).some(pattern => !['node_modules', '.git'].includes(pattern))) {
    fail('Custom collection ignore rules are unsupported.')
  }
  if (config.proxy != null) {
    const p = object(config.proxy, ['enabled', 'protocol', 'port', 'hostname', 'auth', 'bypassProxy', 'inherit'])
    const auth = object(p.auth ?? {}, ['enabled', 'username', 'password'])
    if ((p.enabled !== false && p.inherit !== true) || p.enabled || p.hostname || p.port != null ||
        p.bypassProxy || auth.enabled || auth.username || auth.password) fail('Custom proxy settings are unsupported.')
  }
  const flow = object(config.scripts ?? {}, ['flow']).flow ?? 'sandwich'
  if (!['sandwich', 'sequential'].includes(flow)) fail('Unsupported script flow.')
  return flow
}

export function importBruno(data) {
  object(data, ['version', 'name', 'items', 'environments', 'root', 'brunoConfig', 'exportedUsing',
    'exportedAt', 'uid', 'pathname', 'activeEnvironmentUid'])
  if (data.version !== '1' || !Array.isArray(data.items)) invalid()
  const name = label(data.name)
  const result = { name, scriptFlow: readConfig(data.brunoConfig ?? {}, name), items: readItems(data.items) }
  readRoot(result, data.root ?? {}, 'collection')
  result.environments = list(data.environments).map(env => {
    object(env, ['name', 'color', 'variables', 'uid'])
    if (!Array.isArray(env.variables)) invalid()
    return { name: label(env.name), color: line(env.color ?? ''), variables: variables(env.variables) }
  })
  return result
}

export function exportBruno(tree) {
  object(tree, ['name', 'items', 'tags', 'scripts', 'docs', 'variables', 'scriptFlow', 'environments', 'auth', 'headers'])
  if (!Array.isArray(tree.items)) invalid()
  if (!empty(tree.tags)) fail('Collection tags are unsupported.')
  const name = label(tree.name)
  const environments = list(tree.environments).map(env => {
    object(env, ['name', 'variables', 'color', 'path', '_source'])
    if (!Array.isArray(env.variables)) invalid()
    return { name: label(env.name), color: line(env.color ?? ''),
      variables: variables(env.variables).map(row => ({ ...row, type: 'text' })) }
  })
  const data = { name, version: '1', items: writeItems(tree.items), environments,
    root: writeRoot(tree, 'collection'), brunoConfig: { version: '1', name, type: 'collection',
      ignore: ['node_modules', '.git'], scripts: { flow: tree.scriptFlow ?? 'sandwich' } } }
  // Ensure the same representability checks cover both native and imported trees.
  importBruno(data)
  return data
}
