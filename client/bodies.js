// Bruno 67a5b48: bruno-lang/v2/src/{bruToJson,jsonToBru}.js and
// bruno-electron/src/{ipc/network/prepare-request,utils/form-data}.js.
const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')
const utf8 = new TextEncoder()
const maxFiles = 8
const maxBytes = 8 * 1024 * 1024
const maxRows = 64
const controls = /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/

function reject(message, code = 'BRU_UNSUPPORTED') {
  const error = new Error(message)
  error.code = code
  throw error
}

export function isRowBody(type) {
  return type === 'formUrlEncoded' || type === 'multipartForm' || type === 'file'
}

export function bodyBlock(type) {
  return 'body:' + (type === 'formUrlEncoded' ? 'form-urlencoded' : type === 'multipartForm' ? 'multipart-form' : type)
}

export function needsFiles(request) {
  return request.bodyRows?.some(row => request.bodyType === 'file' ? row.selected :
    request.bodyType === 'multipartForm' && row.enabled && row.type === 'file') ?? false
}

function field(value) {
  if (typeof value !== 'string' || !value.isWellFormed() || controls.test(value) ||
      value.length > 2048 || (value.length > 1024 && Array.from(value).length > 1024)) {
    reject('Use single-line form fields and file paths of up to 1024 characters.')
  }
}

function mediaType(value) {
  field(value)
  if (value && !/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+(?:; *[\w.-]+=[\w.+-]+)*$/.test(value)) {
    reject('Use a media type such as application/json or text/plain; charset=UTF-8.')
  }
}

function checkPath(value) {
  field(value)
  if (!value || value.trim() !== value || /[|"]|\{\{|@contentType\(/.test(value) ||
      /(?:^|[\\/])\.\.(?:[\\/]|$)|[\\/]$/.test(value) ||
      (process.platform === 'win32' ? /^(?:[\\/]|[A-Za-z]:(?![\\/]))|^.{2,}:/.test(value) : value.includes('\\'))) {
    reject('Use literal local file paths without parent traversal, quotes or pipes.')
  }
}

// During parsing and saving the rows must be representable in Bruno. On
// send, a resolved text value is data even if it happens to read "@file(...)".
export function checkBodyRows(type, rows, template) {
  if (!Array.isArray(rows) || rows.length > maxRows) reject('Use at most 64 form fields or file rows.')
  let count = 0
  for (const row of rows) {
    if (type === 'file') {
      if (typeof row?.selected !== 'boolean') reject('Expected a file selection.')
      mediaType(row.contentType ?? '')
      checkPath(row.filePath)
      if (row.selected && ++count > 1) reject('Choose a single binary upload.')
      continue
    }
    field(row?.name)
    if (typeof row.enabled !== 'boolean' || !row.name || row.name.trim() !== row.name ||
        row.name.startsWith('~') || row.name === '__proto__' || row.name.includes('\\') ||
        (type === 'multipartForm' && row.name.includes('"'))) {
      reject('Invalid form field name or enabled flag.')
    }
    if (!template && row.enabled && row.name.includes('{{')) reject('Unresolved form field name.')
    if (type === 'multipartForm') {
      mediaType(row.contentType ?? '')
      if (row.type === 'file') {
        if (!Array.isArray(row.value) || !row.value.length || row.value.length > maxFiles) {
          reject('Choose one to eight files per file field.')
        }
        for (const value of row.value) checkPath(value)
        field(row.value.join('|'))
        if (row.enabled) count += row.value.length
        continue
      }
      if (row.type !== 'text') reject('Expected a text or file part.')
    } else if (row.type === 'file' || row.contentType) {
      reject('URL encoded fields can only contain text.')
    }
    field(row.value)
    if (template && (row.value.trim() !== row.value || row.value.startsWith("'''") ||
        (type === 'multipartForm' && (row.value.startsWith('@file(') || row.value.includes('@contentType('))))) {
      reject('Use a single-line form value without surrounding spaces or file annotations.')
    }
    if (!template && row.enabled && row.value.includes('{{')) reject('Unresolved form field value.')
  }
  if (count > maxFiles) reject('Use at most eight active files per request.')
  if (!template && type === 'file' && count === 0) reject('Select a file for the binary body.')
}

export function parseBodyRows(type, lines) {
  const rows = []
  for (const line of lines) {
    if (!line.trim()) continue
    if (rows.length === maxRows) reject('Use at most 64 form fields or file rows.')
    const pair = /^  (~?)(?:"((?:[^"\\]|\\")*)"|([^:"{} \t]+))[ \t]*:[ \t]*(.*)$/.exec(line)
    if (!pair) reject('Unsupported form row or annotation.')
    const name = pair[3] ?? pair[2].replaceAll('\\"', '"')
    const enabled = !pair[1]
    let value = pair[4].trim()
    if (type === 'formUrlEncoded') {
      rows.push({ name, value, enabled })
      continue
    }
    let contentType = ''
    const at = value.indexOf('@contentType(')
    if (at >= 0) {
      if (!value.endsWith(')')) reject('Malformed part content type.')
      contentType = value.slice(at + '@contentType('.length, -1)
      value = value.slice(0, at).trimEnd()
    }
    const file = /^@file\((.*)\)$/.exec(value)
    if (type === 'file') {
      if (!file || !/^file\d*$/.test(name)) reject('Use file: @file(path) in a binary body.')
      rows.push({ filePath: file[1], selected: enabled, contentType })
    } else {
      rows.push({ name, enabled, type: file ? 'file' : 'text', contentType,
        value: file ? file[1].split('|') : value })
    }
  }
  return rows
}

export function renderBodyRows(type, rows) {
  return rows.map(row => {
    const suffix = row.contentType ? ' @contentType(' + row.contentType + ')' : ''
    if (type === 'file') return '  ' + (row.selected ? '' : '~') + 'file: @file(' + row.filePath + ')' + suffix
    const key = /[:"{} ]/.test(row.name) ? '"' + row.name.replaceAll('"', '\\"') + '"' : row.name
    const value = row.type === 'file' ? '@file(' + row.value.join('|') + ')' : row.value
    return '  ' + (row.enabled ? '' : '~') + key + ': ' + value + suffix
  })
}

function absolute(request, value) {
  let file
  if (path.isAbsolute(value)) file = path.resolve(value)
  else {
    const root = request.collectionPath || (request.path && path.dirname(request.path))
    if (!root) reject('Choose an absolute file path or open a saved request.')
    file = path.resolve(root, value)
  }
  checkPath(file)
  if (/^\/(?:proc|sys|dev)(?:\/|$)/.test(file)) reject('Choose a regular local data file.')
  return file
}

function readUpload(file, remaining) {
  try {
    const before = fs.lstatSync(file)
    if (!before.isFile() || before.nlink > 1 || fs.realpathSync(file) !== file) {
      reject('Choose regular files without links or symbolic directories.')
    }
    if (before.size > remaining) reject('The combined file limit is 8 MiB.')
    const bytes = fs.readFileSync(file)
    const after = fs.lstatSync(file)
    if (bytes.byteLength !== before.size || !after.isFile() || after.nlink > 1 ||
        after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.dev !== before.dev ||
        after.ino !== before.ino || fs.realpathSync(file) !== file) {
      reject('An upload file changed while reading. Check the file and retry.')
    }
    return bytes
  } catch (error) {
    if (error.code === 'BRU_UNSUPPORTED') throw error
    reject('Could not read an upload file. Check the path and permissions.', 'BRU_IO')
  }
}

// form-data infers common media types when an explicit part type is absent.
const media = new Map([
  ['.txt', 'text/plain'], ['.csv', 'text/csv'], ['.html', 'text/html'], ['.xml', 'application/xml'],
  ['.json', 'application/json'], ['.pdf', 'application/pdf'], ['.zip', 'application/zip'],
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'],
  ['.gif', 'image/gif'], ['.svg', 'image/svg+xml']
])

function multipart(parts) {
  const boundary = '--------------------------' + crypto.randomUUID().replaceAll('-', '')
  const chunks = []
  let remaining = maxBytes
  for (const part of parts) {
    let header = '--' + boundary + '\r\nContent-Disposition: form-data; name="' + part.name + '"'
    let mime = part.contentType
    if (part.file) {
      header += '; filename="' + path.basename(part.file) + '"'
      mime ||= media.get(path.extname(part.file).toLowerCase()) || 'application/octet-stream'
    }
    if (mime) header += '\r\nContent-Type: ' + mime
    const bytes = part.file ? readUpload(part.file, remaining) : utf8.encode(part.value)
    if (part.file) remaining -= bytes.byteLength
    chunks.push(utf8.encode(header + '\r\n\r\n'), bytes, utf8.encode('\r\n'))
  }
  chunks.push(utf8.encode('--' + boundary + '--\r\n'))
  const body = new Uint8Array(chunks.reduce((total, bytes) => total + bytes.byteLength, 0))
  let offset = 0
  for (const bytes of chunks) {
    body.set(bytes, offset)
    offset += bytes.byteLength
  }
  return { body, contentType: 'multipart/form-data; boundary=' + boundary }
}

// Resolve the complete immutable approval list without even statting a path.
// The transport must approve it for this destination before calling encode.
// Capture primitives, never the mutable editor rows, across the async dialog.
export function prepareBody(request) {
  const { bodyType: type, bodyRows: rows, body } = request
  const files = []
  let encode
  if (type === 'xml' || type === 'sparql') {
    const contentType = type === 'xml' ? 'application/xml' : 'application/sparql-query'
    encode = () => ({ body: utf8.encode(body), contentType })
  } else {
    if (!isRowBody(type)) reject('Unsupported body mode.')
    checkBodyRows(type, rows, false)
    if (type === 'file') {
      const selected = rows.find(row => row.selected)
      const file = absolute(request, selected.filePath)
      const contentType = selected.contentType || 'application/octet-stream'
      files.push(file)
      encode = () => ({ body: readUpload(file, maxBytes), contentType })
    } else if (type === 'formUrlEncoded') {
      // packages/bruno-common/src/utils/form-data.ts preserves duplicate keys.
      const params = new URLSearchParams()
      for (const row of rows) if (row.enabled) params.append(row.name, row.value)
      encode = () => ({ body: utf8.encode(params.toString()), contentType: 'application/x-www-form-urlencoded' })
    } else {
      const parts = []
      for (const { name, value, type, enabled, contentType } of rows) {
        if (!enabled) continue
        if (type === 'text') parts.push({ name, value, contentType })
        else for (const item of value) {
          const file = absolute(request, item)
          files.push(file)
          parts.push({ name, file, contentType })
        }
      }
      encode = () => multipart(parts)
    }
  }
  return { files: Object.freeze(files), encode }
}
