import { checkEditorText, encodeBru, readBruSource, replaceBruSource } from './bru.js'
import { revision, scan, scopePolicy, scopeVariable } from './collection.js'
import { scopeAuth, scopeCredentials } from './scope-auth.js'
import { readScopeHeaders } from './inherited-headers.js'

const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')
const snapshots = new WeakMap()
const vars = 'vars:pre-request'
const maxBytes = 1024 * 1024

function fail(message, code = 'BRU_INVALID') {
  const error = new Error(message)
  error.code = code
  throw error
}
function conflict() {
  fail('The collection or request changed. Reload before saving.', 'BRU_CONFLICT')
}
function access(action) {
  try { return action() } catch (error) {
    if (error?.code?.startsWith('BRU_')) throw error
    if (error?.code === 'EEXIST') conflict()
    fail('Could not access the collection settings. Check the path and permissions.', 'BRU_IO')
  }
}

// Never accept an output path from a draft. Walk the selected entry from its
// collection root, verifying each parent before looking up a child. Include
// absent files in the revision so an intervening creation is a conflict.
function inspect(entry, index) {
  if (typeof entry?.directory !== 'string' || !entry.directory.trim() ||
      !entry.directory.isWellFormed() || /[\0\r\n]/.test(entry.directory)) fail('Choose a collection.')
  const root = path.resolve(entry.directory)
  if (entry.relative !== undefined && typeof entry.relative !== 'string') fail('Choose a request in this collection.')
  const parts = entry.relative === undefined ? [] : entry.relative.split('/')
  if (parts.some(name => !name || name === '.' || name === '..' || /[\\:\0]/.test(name)) ||
      (parts.length ? !parts.at(-1).endsWith('.bru') || path.join(root, ...parts) !== entry.path
        : entry.path !== undefined)) fail('Choose a request inside this collection.')
  const versions = []
  const targets = []
  let policy, source
  for (let i = 0; i < Math.max(1, parts.length); i++) {
    const prefix = parts.slice(0, i)
    const folder = path.join(root, ...prefix)
    const dir = fs.lstatSync(folder)
    if (!dir.isDirectory() || dir.isSymbolicLink() || fs.realpathSync(folder) !== folder) {
      fail('Choose a collection without linked folders.')
    }
    versions.push([dir.dev, dir.ino])
    if (!i) {
      policy = scopePolicy(root)
      versions.push(policy.revision)
    } else if (fs.lstatSync(path.join(folder, 'bruno.json'), { throwIfNoEntry: false })) {
      fail('Open the nested collection separately.')
    }
    if (parts.length && !policy.accepts(parts[i], parts.slice(0, i + 1).join('/'))) {
      fail('The selected request is excluded from this collection.')
    }
    const scope = i ? 'folder' : 'collection'
    const relative = [...prefix, scope + '.bru'].join('/')
    const file = path.join(folder, scope + '.bru')
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1)) {
      fail('Choose regular settings files without links.')
    }
    if (index === i && policy.ignored(relative)) fail('This settings file is ignored by bruno.json.')
    const yaml = i ? ['folder.yml', 'folder.yaml'] :
      ['collection.yml', 'collection.yaml', 'opencollection.yml', 'opencollection.yaml']
    if (yaml.some(name => !policy.ignored([...prefix, name].join('/')) &&
        fs.lstatSync(path.join(folder, name), { throwIfNoEntry: false }))) {
      fail('Cannot edit BRU settings alongside inherited YAML.', 'BRU_UNSUPPORTED')
    }
    targets.push({ scope, relative, path: file, exists: !!stat })
    if (index !== undefined) {
      const text = stat ? readBruSource(file) : ''
      versions.push(stat ? [stat.dev, stat.ino, revision(text)] : null)
      if (index === i) source = text
    }
  }
  if (parts.length) {
    if (policy.ignored(entry.relative) || revision(readBruSource(entry.path)) !== entry.revision) conflict()
  }
  return { targets, source, version: JSON.stringify(versions) }
}

export function scopeTargets(entry) {
  return access(() => inspect(entry).targets)
}

function variables(rows) {
  if (!Array.isArray(rows)) fail('Expected a list of variables.')
  const names = new Set()
  return rows.map(item => {
    checkEditorText(item?.name)
    checkEditorText(item.value)
    const { name, value, enabled } = item
    if (typeof enabled !== 'boolean' || item.secret || !/^[\w.-]+$/.test(name) ||
        name.split('.').some(k => !k || ['__proto__', 'prototype', 'constructor'].includes(k)) ||
        /^process(\.|$)/.test(name)) fail('Expected a literal variable name and enabled flag.')
    if (names.has(name)) fail('Duplicate variable name in this scope.')
    names.add(name)
    if (value.trim() !== value || value.includes('{{') || value.startsWith("'''") ||
        /[\x00-\x1f\x7f\u2028\u2029]/.test(value)) fail('Use a single-line literal variable value without outer spaces.')
    return { name, value, enabled }
  })
}

function parse(source, scope) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const bom = source.startsWith('\ufeff') ? '\ufeff' : ''
  const lines = source.slice(bom.length).split(eol)
  const spans = new Map()
  const { blocks, malformed } = scan(source, spans)
  if (malformed || lines.some(line => /[\r\n\0]/.test(line))) fail('Malformed or ambiguous scope file.')
  const local = {}
  scopeAuth(blocks, undefined, scope, local)
  const auth = local.auth?.type === 'none' ? undefined : local.auth
  const inherit = !!local.inherit || (scope === 'folder' && !blocks.has('auth'))
  const rows = (blocks.get(vars) || []).map(scopeVariable)
  if (rows.includes(null)) fail('Unsupported variable syntax in this scope.', 'BRU_UNSUPPORTED')
  return { lines, spans, bom, eol, draft: { auth, inherit, variables: variables(rows),
    headers: readScopeHeaders(blocks) } }
}

export function loadScope(entry, index) {
  return access(() => {
    if (!Number.isSafeInteger(index) || index < 0) fail('Choose a collection or folder.')
    const { targets, version, source } = inspect(entry, index)
    const target = targets[index]
    if (!target) fail('Choose a collection or folder.')
    const snapshot = { ...target, index, ...parse(source, target.scope).draft }
    const { directory, path, relative, revision } = entry
    snapshots.set(snapshot, { target, index, version, entry: { directory, path, relative, revision } })
    return snapshot
  })
}

function canonical(draft, scope) {
  const { auth, inherit } = draft
  if (typeof inherit !== 'boolean' || (inherit && (scope !== 'folder' || auth))) {
    fail('Only a folder can inherit authentication. Clear local credentials first.')
  }
  if (auth !== undefined) scopeCredentials(auth)
  const rows = variables(draft.variables)
  return {
    auth: encodeBru(inherit ? { inherit } : { auth: auth ?? { type: 'none' } }, 1, true),
    headers: encodeBru({ headers: draft.headers }, 1, true),
    vars: encodeBru({ variables: rows }, 1, true)
  }
}

// Reuse the source row's whitespace, preserving the file's key order for
// credential dictionaries. Variable and header lists follow the editor's order.
function indexRows(lines) {
  // Repeated headers are distinct on disk, even when only the final enabled
  // value is effective. Keep their casing, quoted keys and spacing separate.
  const rows = new Map()
  const counts = new Map()
  for (const line of lines) {
    if (!line.trim()) continue
    const key = line.slice(0, line.indexOf(':')).trim().replace(/^~/, '').replace(/^"(.*)"$/, '$1')
    const occurrence = counts.get(key) || 0
    counts.set(key, occurrence + 1)
    rows.set(key + ':' + occurrence, line)
  }
  return rows
}

function patchRows(original, desired, dictionary) {
  const previous = indexRows(original)
  const next = indexRows(desired)
  const order = dictionary && previous.size ? Array.from(previous.keys()) : Array.from(next.keys())
  function write(name) {
    const line = next.get(name)
    const old = previous.get(name)
    if (!old) return line
    const match = /^([ \t]*)[^:]+?([ \t]*:[ \t]*)(.*?)([ \t]*)$/.exec(old)
    if (!match) fail('Unsupported field formatting.')
    const at = line.indexOf(':')
    const value = line.slice(at + 1).trim()
    const key = old.slice(0, old.indexOf(':')).trim()
    const label = (line.trimStart().startsWith('~') ? '~' : '') + key.replace(/^~/, '')
    if (key === label && match[3] === value) return old
    return match[1] + label + match[2] + value + match[4]
  }
  const result = []
  let current = 0
  for (const row of original) {
    if (!row.trim()) result.push(row)
    else if (current < order.length) result.push(write(order[current++]))
  }
  for (; current < order.length; current++) result.push(write(order[current]))
  return result
}

function render(target, source, draft) {
  const { scope } = target
  if (!target.exists && scope === 'folder') {
    const name = path.basename(path.dirname(target.path))
    if (name.trim() !== name || name.startsWith("'''")) fail('Unsupported folder name.')
    // No seq: creating settings must not reposition a previously implicit folder.
    source = 'meta {\n  name: ' + name + '\n}\n'
  }
  const { lines, spans, bom, eol, draft: before } = parse(source, scope)
  if (before.auth && !Object.hasOwn(draft, 'auth')) fail('Clear local credentials explicitly.')
  if (before.headers.length && draft.headers === undefined) fail('Clear local headers explicitly.')
  const original = canonical(before, scope)
  const requested = canonical(draft, scope)
  const changes = []
  const extra = []
  function edit(old, fresh, rows) {
    const span = spans.get(old)
    if (!span) {
      if (fresh) extra.push([fresh + ' {', ...rows, '}'])
      return
    }
    const { start, end } = span
    const body = old !== fresh ? rows : patchRows(lines.slice(start + 1, end), rows, old !== vars && old !== 'headers')
    const block = fresh ? [lines[start].replace(old, fresh), ...body, '}'] : []
    changes.push({ start, end, block })
  }
  if (original.auth !== requested.auth) {
    const blocks = scan(requested.auth).blocks
    edit('auth', 'auth', blocks.get('auth'))
    const previous = before.auth && 'auth:' + before.auth.type
    const next = draft.auth && 'auth:' + draft.auth.type
    if (previous || next) edit(previous, next, blocks.get(next))
  }
  if (original.vars !== requested.vars) edit(vars, vars, scan(requested.vars).blocks.get(vars) || [])
  if (original.headers !== requested.headers) {
    edit('headers', 'headers', scan(requested.headers).blocks.get('headers') || [])
  }
  let output = lines
  for (const { start, end, block } of changes.sort((a, b) => b.start - a.start)) {
    output = output.slice(0, start).concat(block, output.slice(end + 1))
  }
  let text = output.join(eol)
  if (extra.length) {
    const tail = text && !text.endsWith(eol) ? '' : eol
    text += (text ? (text.endsWith(eol) ? eol : eol + eol) : '') +
      extra.map(block => block.join(eol)).join(eol + eol) + tail
  }
  const next = bom + text
  const actual = canonical(parse(next, scope).draft, scope)
  if (actual.auth !== requested.auth || actual.vars !== requested.vars || actual.headers !== requested.headers) {
    fail('Cannot represent these settings in BRU.')
  }
  return next
}

export function saveScope(snapshot, draft, { create = false } = {}) {
  return access(() => {
    const state = snapshots.get(snapshot)
    if (!state || !draft || typeof draft !== 'object') conflict()
    const { entry, index, target, version } = state
    for (const key of ['path', 'scope', 'relative', 'exists', 'index']) {
      const expected = key === 'index' ? index : target[key]
      if (snapshot[key] !== expected || (Object.hasOwn(draft, key) && draft[key] !== expected)) conflict()
    }
    if (create !== !target.exists) fail('Explicitly choose Create for a missing settings file.')
    const current = inspect(entry, index)
    if (current.version !== version) conflict()
    const next = render(target, current.source, draft)
    const bytes = new TextEncoder().encode(next)
    if (bytes.length > maxBytes) fail('The settings file exceeds 1 MiB.')
    if (fs.lstatSync(target.path + '.nona-save', { throwIfNoEntry: false }) ||
        inspect(entry, index).version !== version) conflict()
    if (create) fs.writeFileSync(target.path, bytes, { flag: 'wx', mode: 0o600 })
    else replaceBruSource(target.path, current.source, next)
    try { return loadScope(entry, index) }
    catch {
      // The write has already succeeded. Invalidate every previous scope
      // even if another editor changed the tree during readback.
      const error = new Error('Settings written. Reload the collection to verify them.')
      error.code = 'BRU_CONFLICT'
      error.written = target.relative
      throw error
    }
  })
}

// A draft may never silently move to another revision of its request,
// or override a newly unsupported setting on an ancestor.
export function blockedDrafts(drafts, entries) {
  const current = new Map(entries.map(item => [item.path, item]))
  const blocked = []
  for (const [path, draft] of drafts) {
    const item = current.get(path)
    if (!item || item.blockedReason || !draft.request?._source || revision(draft.request._source) !== item.revision) {
      blocked.push({ path, reason: item?.blockedReason || (item ? 'Changed on disk' : 'Missing or unavailable') })
    }
  }
  return blocked
}
