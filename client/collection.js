// Desktop BRU discovery, pinned to usebruno/bruno 67a5b48.
// See packages/bruno-electron/src/{utils/mount,services/mount/tree-builder}.js.
import { isScriptBlock, readBruSource, readScripts, loadRequest } from './bru.js'
import { loadEnvironment } from './environment.js'
import { scopeAuth } from './scope-auth.js'
import { readScopeHeaders, scopeHeaders } from './inherited-headers.js'
import { getEffectiveTags } from './upstream/packages/bruno-common/src/tags/index.ts'

export { withInheritedAuth } from './scope-auth.js'

const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')
const { createHash } = process.getBuiltinModule('node:crypto')
export function revision(source) {
  return createHash('sha256').update(source).digest('hex')
}
const unsupported = 'Unsupported inherited settings in collection.bru or folder.bru.'
const excluded = new Set(['.git', '.svn', '.hg', '.bruno', 'node_modules', '.env', 'folder.bru', 'collection.bru'])
const requestBlocks = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options',
  'connect', 'trace', 'http', 'grpc', 'ws']

function invalid(message) {
  const error = new Error(message)
  error.code = 'BRU_INVALID'
  throw error
}

function validName(name) {
  return typeof name === 'string' && name.length <= 1024 && name.trim() !== '' &&
    name.isWellFormed() && !/[\x00-\x1f\x7f\u2028\u2029]/.test(name)
}

function regular(stat) {
  return stat.isFile() && !stat.isSymbolicLink() && stat.nlink <= 1
}

function configAt(directory, snapshot) {
  const file = path.join(directory, 'bruno.json')
  const stat = fs.lstatSync(file)
  const limit = 1024 * 1024
  if (!regular(stat) || stat.size > limit) invalid('Expected a regular bruno.json up to 1 MiB.')
  const bytes = fs.readFileSync(file)
  if (bytes.length > limit) invalid('Collection configuration is too large.')
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const encoded = new TextEncoder().encode(text)
  if (encoded.length !== bytes.length) invalid('Invalid bruno.json encoding.')
  for (let i = 0; i < bytes.length; i++) {
    if (encoded[i] !== bytes[i]) invalid('Invalid bruno.json encoding.')
  }
  const config = JSON.parse(text.startsWith('\ufeff') ? text.slice(1) : text)
  if (!validName(config?.name) || (config.type !== undefined && config.type !== 'collection') ||
      (config.version !== undefined && String(config.version) !== '1') ||
      (config.ignore != null && !Array.isArray(config.ignore))) {
    invalid('Expected a named Bruno collection in bruno.json.')
  }
  if (snapshot) snapshot.revision = revision(text)
  return config
}

// A plain ignore applies to a whole subtree. A glob matches each file path.
function ignoreRules(patterns) {
  const paths = new Set()
  const globs = []
  for (const pattern of patterns || []) {
    if (typeof pattern !== 'string') invalid('Expected ignore paths in bruno.json.')
    const normalized = pattern.split('\\').join('/')
    if (/[*?\[\]{}]/.test(normalized)) {
      // Nona expands brace alternatives up front. Bound their product on disk input.
      if (normalized.length > 1024 || /\{.*\{/.test(normalized)) invalid('Unsupported ignore pattern.')
      globs.push(normalized)
    } else paths.add(normalized.replace(/\/+$/, ''))
  }
  return { paths, matches: file => paths.has(file) || globs.some(g => path.matchesGlob(file, g)) }
}

// Reuse collection discovery's path and ignore rules without traversing
// unrelated folders each time the editor selects a different ancestor.
export function scopePolicy(directory) {
  const snapshot = {}
  const config = configAt(directory, snapshot)
  const ignored = ignoreRules(config.ignore)
  return {
    revision: snapshot.revision,
    ignored: ignored.matches,
    accepts(name, relative) {
      return validName(name) && !excluded.has(name) && name !== 'environments' &&
        !name.startsWith('.env.') && relative !== 'mocks' && !ignored.paths.has(relative)
    }
  }
}

// Discover a name even if the editor cannot interpret the request payload.
// Only top-level blocks count. Never treat indented script or docs as metadata.
export function scan(source, spans) {
  const blocks = new Map()
  const lines = source.replace(/^\ufeff/, '').split(/\r?\n/)
  let malformed = lines.some(line => /[\0\r]/.test(line))
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    const match = /^([a-z][a-z0-9:-]*)[ \t]*\{[ \t]*$/.exec(lines[i])
    if (!match) {
      malformed = true
      continue
    }
    const start = i
    const script = isScriptBlock(match[1])
    if (script && (!lines[i].endsWith('{') || lines[i + 1] === '')) malformed = true
    while (++i < lines.length && lines[i] !== '}') {
      if (lines[i] && !lines[i].startsWith('  ')) malformed = true
    }
    if (blocks.has(match[1]) && match[1] === 'meta') invalid('Ambiguous Bruno metadata.')
    // WebSocket and gRPC requests store each message in its own body block.
    // This scan only needs the block names. loadRequest reads every message.
    if (i === lines.length || (blocks.has(match[1]) && !['body:ws', 'body:grpc'].includes(match[1]))) malformed = true
    const rows = lines.slice(start + 1, i)
    spans?.set(match[1], { start, end: i })
    blocks.set(match[1], script || match[1] === 'docs' ? rows : rows.filter(line => line.trim()))
  }
  const meta = Object.create(null)
  const labels = []
  let tags = false
  for (const line of blocks.get('meta') || []) {
    if (tags) {
      if (line.trim() === ']') tags = false
      else labels.push(line.trim())
      continue
    }
    if (/^tags\s*:\s*\[$/.test(line.trim())) {
      tags = true
      continue
    }
    const field = /^[ \t]+(name|seq|type)[ \t]*:[ \t]*(.*)$/.exec(line)
    if (!field) {
      if (!/^[ \t]+[^:\s]+[ \t]*:/.test(line)) invalid('Invalid Bruno metadata.')
      continue
    }
    if (meta[field[1]] !== undefined || field[2].startsWith("'''")) {
      invalid('Ambiguous Bruno metadata.')
    }
    meta[field[1]] = field[2].trim()
  }
  if (tags) invalid('Unterminated Bruno tag list.')
  const seq = Number(meta.seq)
  return { blocks, malformed, tags: labels, name: meta.name, type: meta.type || 'http',
    seq: Number.isSafeInteger(seq) && seq > 0 ? seq : undefined }
}

export function scopeVariable(line) {
  const pair = /^[ \t]+(~?)([a-zA-Z0-9_.-]+)[ \t]*:(.*)$/.exec(line)
  if (!pair || pair[2] === '__proto__' || pair[3].includes('{{') ||
      pair[3].trim().startsWith("'''") || pair[3].includes('\0')) return null
  return { name: pair[2], enabled: pair[1] !== '~', value: pair[3].trim() }
}

function inherit(file, parent, scope, fallbackName, relative, localData) {
  if (!file) return parent
  try {
    const item = scan(readBruSource(file))
    const variables = new Map(parent.variables.map(v => [v.name, v]))
    let blockedReason = parent.blockedReason
    if (item.malformed) blockedReason = unsupported
    let inheritedAuth
    try {
      inheritedAuth = scopeAuth(item.blocks, parent.inheritedAuth, scope, localData)
    } catch {
      blockedReason = 'Invalid or unsupported authentication in collection.bru or folder.bru.'
    }
    const headers = readScopeHeaders(item.blocks)
    const inheritedHeaders = scopeHeaders(parent.inheritedHeaders, headers, scope, relative)
    if (localData && headers.length) localData.headers = headers
    for (const [key, lines] of item.blocks) {
      if (key === 'meta' || key === 'docs' || isScriptBlock(key)) continue
      if (key === 'auth' || key.startsWith('auth:')) continue
      if (key === 'headers') continue
      if (key !== 'vars:pre-request') {
        blockedReason = unsupported
        continue
      }
      for (const line of lines) {
        const variable = scopeVariable(line)
        if (!variable) {
          blockedReason = unsupported
          continue
        }
        const { name, enabled } = variable
        if (localData) localData.variables.push({ ...variable, secret: false, scope })
        // Inactive overrides do not erase an enabled ancestor's value.
        if (enabled || !variables.has(name)) {
          variables.set(name, { ...variable, secret: false, scope })
        }
      }
    }
    const tags = scope === 'folder' ? getEffectiveTags(item.tags, parent.tags) : []
    const local = readScripts(kind => item.blocks.get(kind))
    if (localData) {
      if (local) localData.scripts = local
      if (item.tags.length) localData.tags = item.tags
      if (item.blocks.has('docs')) localData.docs = item.blocks.get('docs').map(line => line.slice(2)).join('\n')
    }
    const name = validName(item.name) ? item.name : fallbackName
    // Keep each scope separate, in collection-to-request order. Bruno's
    // sandwich flow reverses only the post-response and test phases.
    const scripts = local ? [...(parent.scripts || []), { scope, name, ...local }] : parent.scripts
    return { name, seq: item.seq, tags, variables: Array.from(variables.values()),
      scripts, inheritedAuth, inheritedHeaders, blockedReason }
  } catch {
    return { variables: parent.variables, scripts: parent.scripts, blockedReason: unsupported }
  }
}

function byName(a, b) {
  return a.name.localeCompare(b.name) || a.relative.localeCompare(b.relative)
}

// An explicit folder sequence is a one-based position in the alphabetical
// list. Equal positions form one group so later positions are unaffected.
function orderFolders(folders) {
  folders.sort(byName)
  const ordered = folders.filter(f => !f.seq).map(f => [f])
  for (const folder of folders.filter(f => f.seq).sort((a, b) => a.seq - b.seq)) {
    const at = folder.seq - 1
    if (ordered[at]?.[0].seq === folder.seq) ordered[at].push(folder)
    else ordered.splice(at, 0, [folder])
  }
  return ordered.flat()
}

function discover(directory, validateConfig) {
  const detailed = !!validateConfig
  if (!validName(directory)) invalid('Choose a Bruno collection directory.')
  const root = path.resolve(directory)
  const stat = fs.lstatSync(root)
  if (!stat.isDirectory() || stat.isSymbolicLink()) invalid('Choose a directory without links.')
  const config = configAt(root)
  if (detailed) validateConfig(config, config.name)
  // packages/bruno-electron/src/ipc/network/prepare-request.js, mergeScripts.
  const scriptFlow = config.scripts?.flow === 'sequential' ? 'sequential' : 'sandwich'
  const ignored = ignoreRules(config.ignore)
  const result = { name: config.name, directory: root, requests: [], environments: [], skipped: 0 }
  const configured = (config.proxy && !config.proxy.inherit) ||
    (config.clientCertificates?.enabled && config.clientCertificates.certs?.length !== 0) ||
    config.headers || config.auth || config.vars
  const base = { variables: [], blockedReason: configured ? 'Unsupported bruno.json transport settings.' : '' }
  let collectionVariables
  let count = 0
  let bytes = 0

  function visit(folder, relative, parent, depth = 0) {
    if (detailed && depth > 32) invalid('The collection exceeds 32 folder levels.')
    const data = detailed ? { variables: [] } : undefined
    const names = fs.readdirSync(folder).sort()
    if (relative && names.includes('bruno.json')) {
      if (detailed) invalid('A nested collection requires a separate export.')
      result.skipped++
      return { name: path.basename(folder), relative, requests: [] }
    }
    const control = relative ? 'folder.bru' : 'collection.bru'
    const present = file => names.includes(file) && !ignored.matches(relative ? relative + '/' + file : file)
    const hasControl = relative !== 'environments' && present(control)
    let scope = inherit(hasControl ? path.join(folder, control) : null, parent,
      relative ? 'folder' : 'collection', relative ? path.basename(folder) : config.name,
      relative ? relative + '/' + control : control, data)
    if (!relative) collectionVariables = scope.variables
    const alternatives = relative ? ['folder.yml', 'folder.yaml'] :
      ['collection.yml', 'collection.yaml', 'opencollection.yml']
    if (alternatives.some(present)) {
      scope = { ...scope, blockedReason: 'Unsupported inherited YAML settings in this collection.' }
    }
    const folders = []
    const entries = []
    if (detailed && scope.blockedReason) invalid(scope.blockedReason)
    for (const name of names) {
      const rel = relative ? relative + '/' + name : name
      if (detailed && (name === 'mocks' || /\.ya?ml$/i.test(name) ||
          (relative && name === 'environments') || (relative === 'environments' && excluded.has(name)))) {
        invalid('Export cannot preserve YAML, mocks or nested environment trees.')
      }
      if (ignored.paths.has(rel) || excluded.has(name) || name.startsWith('.env.') ||
          (!relative && name === 'mocks')) continue
      if (!validName(name) || name.includes('\\') || name.includes('/') || name === '.' || name === '..') {
        result.skipped++
        continue
      }
      const full = path.join(folder, name)
      const info = fs.lstatSync(full)
      if (detailed && (++count > 10000 || ((bytes += info.size) > 32 * 1024 * 1024))) {
        invalid('Collection export is limited to 10,000 entries and 32 MiB.')
      }
      if (info.isSymbolicLink()) {
        result.skipped++
        continue
      }
      if (info.isDirectory()) {
        if (detailed && relative === 'environments') invalid('Nested environment directories cannot be exported.')
        if (relative === 'environments' || (relative && name === 'environments')) continue
        const child = visit(full, rel, scope, depth + 1)
        if (rel !== 'environments' && (detailed || child.requests.length || child.hasControl)) folders.push(child)
        continue
      }
      if (!name.endsWith('.bru') || ignored.matches(rel)) continue
      if (!regular(info) || !validName(name.slice(0, -4))) {
        result.skipped++
        continue
      }
      if (relative === 'environments') {
        result.environments.push({ name: name.slice(0, -4), relative: rel, path: full })
        continue
      }
      try {
        const source = readBruSource(full)
        const item = scan(source)
        if (!validName(item.name) || !validName(item.type) ||
            ['app', 'collection', 'folder', 'environment'].includes(item.type) ||
            !requestBlocks.some(k => item.blocks.has(k))) {
          result.skipped++
          continue
        }
        const protocol = item.type === 'ws' ? 'WebSocket' : item.type === 'grpc' ? 'gRPC' : ''
        const blockedScripts = protocol && scope.scripts?.some(s => s.pre || s.post || s.tests)
        entries.push({ name: item.name, relative: rel, path: full, seq: item.seq ?? 1,
          directory: root, revision: revision(source),
          type: item.type, tags: getEffectiveTags(item.tags, scope.tags),
          ...(detailed ? { ownTags: item.tags } : {}),
          ...(scope.scripts ? { scripts: scope.scripts, scriptFlow } : {}),
          ...(scope.inheritedAuth && !scope.blockedReason ? { inheritedAuth: scope.inheritedAuth } : {}),
          ...(scope.inheritedHeaders?.length && !scope.blockedReason ? { inheritedHeaders: scope.inheritedHeaders } : {}),
          ...(collectionVariables.length ? { collectionVariables } : {}),
          variables: scope.variables, blockedReason: scope.blockedReason ||
            (blockedScripts ? protocol + ' requests cannot run inherited scripts.' : '') })
      } catch {
        result.skipped++
      }
    }
    const requests = []
    const sorted = orderFolders(folders)
    for (const child of sorted) {
      for (const entry of child.requests) requests.push(entry)
    }
    for (const entry of entries.sort((a, b) => a.seq - b.seq || byName(a, b))) requests.push(entry)
    if (detailed) {
      data.name = relative ? (hasControl && validName(scope.name) ? scope.name : path.basename(folder)) : config.name
      if (relative && hasControl && scope.seq) data.seq = scope.seq
      data.items = sorted.map(child => child.data)
      for (const entry of entries) {
        if (entry.type === 'ws') invalid('Collection export cannot preserve WebSocket requests.')
        if (entry.type === 'grpc') invalid('Collection export cannot preserve gRPC requests.')
        const request = loadRequest(entry.path, { collection: true })
        if (revision(request._source) !== entry.revision) invalid('Request changed while preparing export.')
        delete request.path
        delete request._source
        data.items.push({ name: entry.name, seq: entry.seq, tags: entry.ownTags, request })
      }
    }
    return { name: hasControl && validName(scope.name) ? scope.name : path.basename(folder),
      relative, hasControl, seq: hasControl ? scope.seq : undefined, requests, data }
  }
  const snapshot = visit(root, '', base)
  result.requests = snapshot.requests
  result.environments.sort(byName)
  if (detailed) {
    if (result.skipped) invalid('Resolve skipped files and links before exporting.')
    return { ...snapshot.data, scriptFlow, environments: result.environments.map(entry => {
      const { name, variables, color } = loadEnvironment(entry.path)
      return { name, variables, color }
    }) }
  }
  return result
}

export function loadCollection(directory) {
  try {
    return discover(directory)
  } catch (error) {
    if (error?.code === 'BRU_INVALID') throw error
    invalid('Could not open this collection. Check the directory and bruno.json.')
  }
}

export function collectionTree(directory, validateConfig = () => {}) {
  return discover(directory, validateConfig)
}
