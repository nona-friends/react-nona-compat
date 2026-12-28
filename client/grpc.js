import { resolver } from './environment.js'
import { validateRequest } from './bru.js'
import { credentials, displayText, traceAllowed } from './http.js'

const { Buffer } = process.getBuiltinModule('node:buffer')
const { StringDecoder } = process.getBuiltinModule('node:string_decoder')
const { dirname, join } = process.getBuiltinModule('node:path')
const { spawn } = process.getBuiltinModule('node:child_process')

function fail(message) {
  const error = new Error(message)
  error.code = 'BRU_INVALID'
  throw error
}

function endpoint(address) {
  const match = /^(?:(grpc|grpcs|http|https):\/\/)?(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d+))?\/?$/i.exec(address)
  if (!match) fail('Enter a gRPC host and optional port, without a path.')
  const [, scheme, host, port] = match
  let parsed
  try { parsed = new URL('http://' + host) } catch { fail('Invalid gRPC address.') }
  if (parsed.hostname !== host.toLowerCase() && !host.startsWith('[')) fail('Use a canonical gRPC hostname.')
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(parsed.hostname)
  const secure = scheme ? scheme.toLowerCase().endsWith('s') : !local
  const number = port == null ? secure ? 443 : 80 : Number(port)
  if (!Number.isInteger(number) || number <= 0 || number > 65535) fail('Choose a port from 1 to 65535.')
  return { secure, target: parsed.hostname + ':' + number }
}

export function rpcConfig(draft, { environment, variables = [], trace, schema = '', imports = '',
  timeout = 15000, list = false, message = 0, ca } = {}) {
  // Local inspection does not contact the server or forward metadata.
  if (list && schema) return { schema, imports, timeout, list }
  const expand = resolver(environment, variables, draft.variables ?? [])
  const url = expand(draft.url)
  const { secure, target } = endpoint(url)
  const headers = draft.headers.filter(h => h.enabled).map(h => ({
    name: expand(h.name).toLowerCase(), value: expand(h.value), enabled: true
  }))
  let auth
  if (draft.auth) {
    const { type, username, password, token, key, value, placement } = draft.auth
    auth = type === 'basic' ? { type, username: expand(username), password: expand(password) }
      : type === 'apikey' ? { type, key: expand(key).toLowerCase(), value: expand(value), placement }
      : { type, token: expand(token) }
  }
  const method = list ? '' : draft.grpcMethod
  const first = list ? '' : expand(draft.messages[message]?.content.trim() || '{}', true)
  validateRequest({ ...draft, url, auth, headers, grpcMethod: method || (list ? '/list/Methods' : ''),
    messages: list ? [] : [{ name: 'Request', content: first }] })
  // Bruno uses Buffer.from(value, 'base64') for binary metadata. Send
  // canonical padding across the private pipe, including for legacy files.
  const metadata = headers.map(h => [h.name, h.name.endsWith('-bin')
    ? Buffer.from(h.value, 'base64').toString('base64') : h.value])
  if (trace && !traceAllowed({ url: 'http://' + target, auth, headers })) {
    fail('Trace requires a loopback URL and synthetic data without credentials.')
  }
  if (auth?.type === 'apikey') metadata.push([auth.key, auth.value])
  else if (auth) metadata.push(['authorization', auth.type === 'basic'
    ? 'Basic ' + Buffer.from(auth.username + ':' + auth.password).toString('base64') : 'Bearer ' + auth.token])
  return { secure, target, timeout, list, method, metadata, first, schema, imports, ca: secure ? ca : undefined }
}

export function visibleMetadata(fields, trace) {
  if (!fields || !trace) return fields
  return Object.fromEntries(Object.entries(fields).map(([key, values]) =>
    [key, credentials.test(key) ? ['[redacted]'] : values]))
}

// GtkTextView's per-control limit is 65,535 UTF-16 units. Move a page
// boundary left one unit if the next page would start on a low surrogate.
export function replyPage(text, part) {
  const size = 22000
  const pages = Math.max(1, Math.ceil(text.length / size))
  const page = Math.min(part, pages - 1)
  const edge = i => {
    const code = text.charCodeAt(i)
    return code >= 0xdc00 && code <= 0xdfff ? i - 1 : i
  }
  return { pages, page, text: text.slice(edge(page * size), edge((page + 1) * size)) }
}

// One private child per RPC. Never pass request content or credentials
// through the command line, environment or a shell.
export function rpc(draft, options) {
  const config = rpcConfig(draft, options)
  const { update, variables, environment } = options
  const expand = resolver(environment, variables ?? [], draft.variables ?? [])
  const child = spawn(join(dirname(process.execPath), 'bruno-grpc'), [], {
    env: { GOMAXPROCS: '2', GOMEMLIMIT: '96MiB' }, stdio: ['pipe', 'pipe', 'ignore']
  })
  let done = false, writable = false, pending = true, timer
  const decoder = new StringDecoder('utf8')
  let buffer = ''
  function stop(message) {
    if (done) return
    done = true
    clearTimeout(timer)
    child.kill()
    if (message) update({ type: 'end', message })
  }
  function failed() { stop('gRPC transport unavailable or stopped unexpectedly') }
  function write(data) {
    const line = JSON.stringify(data) + '\n'
    if (Buffer.byteLength(line) > 2 * 1024 * 1024) fail('gRPC input exceeds 2 MiB.')
    pending = true
    child.stdin.write(line)
  }
  child.on('error', failed)
  child.on('close', failed)
  child.stdin?.on('error', failed)
  child.stdout?.on('error', failed)
  child.stdout?.on('data', bytes => {
    if (done) return
    buffer += decoder.write(bytes)
    if (buffer.length > 8 * 1024 * 1024) return stop('gRPC result exceeds 8 MiB.')
    let end
    while (!done && (end = buffer.indexOf('\n')) !== -1) {
      let event
      try { event = JSON.parse(buffer.slice(0, end)) } catch { return failed() }
      buffer = buffer.slice(end + 1)
      if (event.type === 'ready') {
        writable = ['bidi-streaming', 'client-streaming'].includes(event.kind)
        event.secure = config.secure
        event.customCA = !!config.ca
      }
      if (event.type === 'sent' || event.type === 'invalid') pending = false
      if (event.type === 'headers') event.metadata = visibleMetadata(event.metadata, options.trace)
      if (event.type === 'end') event.trailers = visibleMetadata(event.trailers, options.trace)
      if (event.message) event.message = displayText(event.message).text.replace(/[\r\n]/g, ' ').slice(0, 240)
      if (event.type === 'end') {
        done = true
        clearTimeout(timer)
        child.stdin.end()
      }
      update(event)
    }
  })
  // Include a grace period for the helper to return its gRPC status and
  // trailers when the protocol deadline expires.
  timer = setTimeout(() => stop('gRPC timed out'), config.timeout + 1500)
  try { write(config) } catch (error) { stop(); throw error }
  return {
    send(content) {
      if (done || !writable || pending) fail('The stream is not ready for another message.')
      write({ body: expand(content.trim() || '{}', true) })
    },
    finish() {
      if (done || !writable || pending) return
      write({ finish: true })
      writable = false
    },
    cancel: () => stop('Cancelled'),
    dispose: () => stop()
  }
}
