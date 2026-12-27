// Opt-in local response previews. The body is plaintext and may echo secrets.
const fs = process.getBuiltinModule('node:fs')
const { resolve } = process.getBuiltinModule('node:path')
const { createHash } = process.getBuiltinModule('node:crypto')
const format = 'nona-bruno-history-v1'
const maxBytes = 2 * 1024 * 1024
const maxGroups = 32
const maxEntries = 5

function fail(message = 'Invalid response history. The file was left unchanged.', code = 'BRU_INVALID') {
  const error = new Error(message)
  error.code = code
  throw error
}

function requestId(file, request) {
  for (const path of [file, request]) {
    if (typeof path !== 'string' || !path.trim() || !path.isWellFormed() || /[\0\r\n]/.test(path)) fail()
  }
  if (/\.bru$/i.test(file) || !request.endsWith('.bru')) fail('Use a separate history file for .bru requests.')
  return createHash('sha256').update(resolve(request)).digest('hex')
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
  return { status, method, elapsed, bytes, truncated, text, headers, ...stream, checks: Array.from(checks, check => {
    if (typeof check?.passed !== 'boolean') fail()
    return { passed: check.passed }
  }) }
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

function access(file, request, entries, append = false) {
  try {
    const id = requestId(file, request)
    const original = read(file, entries !== undefined)
    const groups = parse(original)
    const saved = groups.find(group => group.id === id)?.entries || []
    if (entries === undefined) return saved
    if (append) entries = [...entries, ...saved]
    const recent = Array.from(entries.slice(0, maxEntries), preview)
    const next = groups.filter(group => group.id !== id)
    if (recent.length) next.unshift({ id, entries: recent })
    if (!recent.length && next.length === groups.length) return
    // Evict the least recently saved request groups first.
    const doc = { format, groups: [] }
    const encoder = new TextEncoder()
    let size = JSON.stringify(doc).length
    for (const group of next.slice(0, maxGroups)) {
      size += encoder.encode(JSON.stringify(group)).length + (doc.groups.length ? 1 : 0)
      if (size > maxBytes) break
      doc.groups.push(group)
    }
    if (recent.length && !doc.groups.length) fail('Response history is too large.')
    // A successful mkdir grants ownership of the temporary path, including
    // when writing the file fails partway through. Never clear another lock.
    const lock = file + '.nona-save'
    const temp = lock + '/previews'
    fs.mkdirSync(lock, { mode: 0o700 })
    let moved = false
    try {
      fs.writeFileSync(temp, encoder.encode(JSON.stringify(doc)), { flag: 'wx', mode: 0o600 })
      if (read(file, true) !== original) fail('History changed. Reopen before saving.', 'BRU_CONFLICT')
      fs.renameSync(temp, file)
      moved = true
    } finally {
      if (!moved) {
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
  return access(historyPath, requestPath)
}

export function appendHistory(historyPath, requestPath, response) {
  access(historyPath, requestPath, [response], true)
}

export function saveHistory(historyPath, requestPath, entries) {
  if (!Array.isArray(entries)) fail()
  access(historyPath, requestPath, entries)
}
