// Opt-in local response previews. The body is plaintext and may echo secrets.
const fs = process.getBuiltinModule('node:fs')
const { resolve } = process.getBuiltinModule('node:path')
const { createHash } = process.getBuiltinModule('node:crypto')
const format = 'nona-bruno-history-v1'
const maxBytes = 2 * 1024 * 1024
const maxGroups = 32
const maxEntries = 5
const bodyTypes = ['none', 'json', 'text', 'graphql', 'xml', 'sparql', 'formUrlEncoded', 'multipartForm', 'file']

function fail(message = 'Invalid response history. The file was left unchanged.', code = 'BRU_INVALID') {
  const error = new Error(message)
  error.code = code
  throw error
}

function checkPath(path) {
  if (typeof path !== 'string' || !path.trim() || !path.isWellFormed() || /[\0\r\n]/.test(path)) fail()
}

function digest(text) {
  return createHash('sha256').update(text).digest('hex')
}

function requestId(path) {
  checkPath(path)
  if (!path.endsWith('.bru')) fail('Select a .bru request for response history.')
  return digest(resolve(path))
}

// Allow only protocol metadata with known values. Custom fields, cookies,
// redirects, authentication challenges and media-type parameters can leak data.
function safeHeaders(fields) {
  if (!Array.isArray(fields)) fail()
  const kept = new Map()
  for (const field of fields) {
    if (typeof field?.name !== 'string' || typeof field.value !== 'string') fail()
    const name = field.name.toLowerCase()
    let value = field.value.trim().toLowerCase()
    if (name === 'content-type') {
      value = value.split(';', 1)[0].trim()
      if (!['application/json', 'application/problem+json', 'application/xml',
        'application/octet-stream', 'text/plain', 'text/html', 'text/xml', 'text/csv', 'text/event-stream'].includes(value)) continue
    } else if (name === 'content-length') {
      if (!/^\d{1,20}$/.test(value)) continue
    } else if (name === 'content-encoding') {
      if (!['identity', 'gzip', 'br', 'deflate', 'zstd'].includes(value)) continue
    } else continue
    kept.set(name, { name, value })
  }
  return Array.from(kept.values())
}

function streamEvents(events) {
  if (!Array.isArray(events) || events.length > 256) fail()
  let size = 0
  return events.map(item => {
    const valid = text => typeof text === 'string' && text.length <= 65535 && !text.includes('\0') && text.isWellFormed()
    if (!valid(item?.data) || (item.event !== undefined && !valid(item.event)) ||
        !Number.isSafeInteger(item.elapsed) || item.elapsed < 0) fail()
    size += item.data.length + (item.event?.length || 0)
    if (size > 65536) fail()
    const event = { data: item.data, elapsed: item.elapsed }
    if (item.event) event.event = item.event
    return event
  })
}

function preview(entry) {
  if (!entry || !Number.isInteger(entry.status) || entry.status < 100 || entry.status > 999 ||
      !['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'].includes(entry.method) ||
      !Number.isSafeInteger(entry.elapsed) || entry.elapsed < 0 ||
      !Number.isInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > 32768 ||
      typeof entry.truncated !== 'boolean' || typeof entry.text !== 'string' ||
      entry.text.length > 65535 || entry.text.includes('\0') || !entry.text.isWellFormed()) fail()
  const { status, method, elapsed, bytes, truncated, text } = entry
  const headers = safeHeaders(entry.headers)
  const checks = entry.checks ?? []
  if (!Array.isArray(checks) || checks.length > 4096) fail()
  const stream = entry.events !== undefined && headers.some(h => h.name === 'content-type' && h.value === 'text/event-stream')
    ? { events: streamEvents(entry.events) } : {}
  const result = { status, method, elapsed, bytes, truncated, text, headers, ...stream, checks: Array.from(checks, check => {
    if (typeof check?.passed !== 'boolean') fail()
    return { passed: check.passed }
  }) }
  if (entry.requestShape !== undefined) {
    const { bodyType, headerCount } = entry.requestShape ?? {}
    if (!bodyTypes.includes(bodyType) || !Number.isSafeInteger(headerCount) || headerCount < 0 || headerCount > 1048576) fail()
    result.requestShape = { bodyType, headerCount }
  }
  if (entry.recordedAt !== undefined) {
    // Epoch milliseconds, within the representable range of Date.
    if (!Number.isSafeInteger(entry.recordedAt) || entry.recordedAt < 0 || entry.recordedAt > 8640000000000000) fail()
    result.recordedAt = entry.recordedAt
  }
  return result
}

function read(file, writing) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return null
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > maxBytes) fail()
  if (process.platform !== 'win32' && ((stat.mode & 0o077) || !(stat.mode & 0o400))) {
    fail('History requires a private file readable only by its owner.', 'BRU_IO')
  }
  if (writing && !(stat.mode & 0o200)) fail('Response history is read-only.', 'BRU_IO')
  const bytes = fs.readFileSync(file)
  if (bytes.length > maxBytes) fail()
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  // Some runtimes substitute invalid UTF-8 even with fatal decoding.
  const encoded = new TextEncoder().encode(text)
  if (encoded.length !== bytes.length) fail()
  for (let i = 0; i < bytes.length; i++) if (encoded[i] !== bytes[i]) fail()
  return text
}

function parse(source) {
  if (source === null) return []
  let data
  try { data = JSON.parse(source) } catch { fail() }
  if (data?.format !== format || !Array.isArray(data.groups) || data.groups.length > maxGroups) fail()
  const seen = new Set()
  const groups = data.groups.map(group => {
    if (typeof group?.id !== 'string' || !/^[a-f0-9]{64}$/.test(group.id) || seen.has(group.id) ||
        !Array.isArray(group.entries) || group.entries.length > maxEntries) fail()
    seen.add(group.id)
    return { id: group.id, entries: group.entries.map(preview) }
  })
  // Never carry unknown fields or unsafe header values into the next write.
  if (JSON.stringify({ format, groups }) !== JSON.stringify(data)) fail()
  return groups
}

function access(file, writing, action) {
  try {
    checkPath(file)
    if (/\.bru$/i.test(file)) fail('Use a separate history file for .bru requests.')
    if (!writing) {
      const source = read(file, false)
      return action(parse(source), source)
    }
    // Acquire the writer lock before checking a selection or merging an
    // append. A separate comparison catches edits made outside this store.
    const lock = file + '.nona-save'
    const temp = lock + '/previews'
    fs.mkdirSync(lock, { mode: 0o700 })
    let cleanup = false
    try {
      const original = read(file, true)
      const groups = action(parse(original), original)
      if (groups === undefined) return
      const bytes = new TextEncoder().encode(JSON.stringify({ format, groups }))
      if (bytes.length > maxBytes) fail('Response history is too large.')
      cleanup = true
      fs.writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 })
      if (read(file, true) !== original) conflict()
      fs.renameSync(temp, file)
      cleanup = false
    } finally {
      if (cleanup) {
        try { fs.unlinkSync(temp) } catch (error) { if (error.code !== 'ENOENT') throw error }
      }
      fs.rmdirSync(lock)
    }
  } catch (error) {
    if (error?.code === 'EEXIST') fail('Response history is busy.', 'BRU_CONFLICT')
    if (['BRU_INVALID', 'BRU_IO', 'BRU_CONFLICT'].includes(error?.code)) throw error
    fail('Could not read or update response history.', 'BRU_IO')
  }
}

export function loadHistory(historyPath, requestPath) {
  const id = requestId(requestPath)
  return access(historyPath, false, groups => groups.find(group => group.id === id)?.entries || [])
}

function store(historyPath, requestPath, entries, append) {
  const id = requestId(requestPath)
  access(historyPath, true, groups => {
    const saved = groups.find(group => group.id === id)?.entries || []
    const recent = Array.from(entries.slice(0, maxEntries), preview)
    // Do not assign today's date to an old v1 response during a bulk save.
    const legacy = append ? [] : saved.filter(entry => entry.recordedAt === undefined).map(entry => JSON.stringify(entry))
    const now = Date.now()
    for (const entry of recent) {
      if (entry.recordedAt !== undefined) continue
      const match = legacy.indexOf(JSON.stringify(entry))
      if (match >= 0) legacy.splice(match, 1)
      else entry.recordedAt = now
    }
    if (append) recent.push(...saved.slice(0, maxEntries - recent.length))
    const next = groups.filter(group => group.id !== id)
    if (!recent.length) return saved.length ? next : undefined
    next.unshift({ id, entries: recent })
    // Only an insertion can evict old groups. Scoped deletion never does.
    const kept = []
    const encoder = new TextEncoder()
    let size = JSON.stringify({ format, groups: [] }).length
    for (const group of next.slice(0, maxGroups)) {
      size += encoder.encode(JSON.stringify(group)).length + (kept.length ? 1 : 0)
      if (size > maxBytes) break
      kept.push(group)
    }
    if (!kept.length) fail('Response history is too large.')
    return kept
  })
}

export function appendHistory(historyPath, requestPath, response, draft) {
  // Save only the shape of the editable request. The URL, auth, headers,
  // file paths, scripts, variables and body are deliberately never copied.
  if (draft !== undefined) {
    if (!Array.isArray(draft?.headers)) fail()
    const bodyType = draft.bodyType ?? (draft.body ? 'text' : 'none')
    const headerCount = draft.headers.filter(row => row?.enabled === true).length
    response = { ...response, requestShape: { bodyType, headerCount } }
  }
  store(historyPath, requestPath, [response], true)
}

export function saveHistory(historyPath, requestPath, entries) {
  if (!Array.isArray(entries)) fail()
  store(historyPath, requestPath, entries, false)
}

function conflict() {
  fail('History changed. Refresh before editing.', 'BRU_CONFLICT')
}

function scope(paths) {
  if (!Array.isArray(paths)) fail()
  const known = new Map()
  for (const path of paths) {
    const id = requestId(path)
    if (!known.has(id)) known.set(id, path)
  }
  return known
}

export function listHistory(historyPath, paths) {
  const known = scope(paths)
  return access(historyPath, false, (groups, source) => {
    const entries = []
    for (const group of groups) {
      const path = known.get(group.id)
      if (!path) continue
      group.entries.forEach((response, index) => entries.push({ path, index, response }))
    }
    // Keep group recency and within-group order for ties and legacy records.
    entries.sort((a, b) => (b.response.recordedAt ?? -1) - (a.response.recordedAt ?? -1))
    return { entries, revision: digest(source ?? '') }
  })
}

export function removeHistory(historyPath, path, index, revision) {
  const id = requestId(path)
  if (!Number.isSafeInteger(index) || index < 0 || index >= maxEntries) fail()
  access(historyPath, true, (groups, source) => {
    if (revision !== digest(source ?? '')) conflict()
    const group = groups.find(group => group.id === id)
    if (!group || index >= group.entries.length) conflict()
    group.entries.splice(index, 1)
    return group.entries.length ? groups : groups.filter(row => row !== group)
  })
}

export function clearHistory(historyPath, paths, revision) {
  const known = scope(paths)
  access(historyPath, true, (groups, source) => {
    if (revision !== digest(source ?? '')) conflict()
    const kept = groups.filter(group => !known.has(group.id))
    if (kept.length !== groups.length) return kept
  })
}
