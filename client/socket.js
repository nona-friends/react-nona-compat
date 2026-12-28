import { Receiver, Sender } from 'ws'
import { resolver } from './environment.js'
import { applyApiKey } from './auth.js'
import { traceAllowed, displayText } from './http.js'

const { Buffer } = process.getBuiltinModule('node:buffer')
const { randomBytes, createHash } = process.getBuiltinModule('node:crypto')
const magic = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const token = /^[!#$%&'*+.^_\x60|~\w-]+$/
const forbidden = ['connection', 'host', 'upgrade', 'content-length', 'transfer-encoding',
  'trailer', 'proxy-connection', 'expect', '__proto__']

function fail(message) {
  const error = new Error(message)
  error.code = 'BRU_INVALID'
  throw error
}

// Only an explicit launch option can select a trust bundle. Collections,
// templates and environment values never control this file path.
export function loadAuthority(path, option = '--ws-ca') {
  const fs = process.getBuiltinModule('node:fs')
  try {
    if (!path || path.startsWith('--')) throw new Error()
    const stat = fs.lstatSync(path)
    if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error()
    const source = fs.readFileSync(path, 'utf8')
    const cert = /-----BEGIN CERTIFICATE-----[\r\n]+[a-zA-Z0-9+/=\r\n]+-----END CERTIFICATE-----/g
    const certificates = source.match(cert)
    if (!certificates || source.replace(cert, '').trim()) throw new Error()
    const { X509Certificate } = process.getBuiltinModule('node:crypto')
    for (const pem of certificates) new X509Certificate(pem)
    return certificates
  } catch { fail('Use ' + option + ' with a readable PEM certificate bundle up to 1 MiB.') }
}

export function handshake(draft, environment, variables = [], trace = false) {
  const expand = resolver(environment, variables, draft.variables ?? [])
  const address = expand(draft.url)
  let url
  try { url = new URL(address) } catch { fail('Enter a WebSocket URL.') }
  if (url.port === '0') fail('Choose a WebSocket port from 1 to 65535.')
  if (!/^wss?:\/\//i.test(address) || !url.hostname || /[\s\\#\0]/.test(address) || url.username || url.password) {
    fail('Use ws:// or wss:// without credentials, whitespace or a fragment.')
  }
  const protocols = []
  const fields = []
  const headers = Object.create(null)
  for (const row of draft.headers) {
    if (!row.enabled) continue
    const name = expand(row.name).toLowerCase()
    const value = expand(row.value)
    if (!token.test(name) || forbidden.includes(name) || /[^\t\x20-\x7e]/.test(value) || value.trim() !== value) {
      fail('Invalid or reserved WebSocket header.')
    }
    if (name === 'sec-websocket-protocol') {
      for (const part of value.split(',')) {
        const item = part.trim()
        if (!token.test(item) || protocols.includes(item)) fail('Invalid or duplicate subprotocol.')
        protocols.push(item)
      }
      continue
    }
    if (name === 'sec-websocket-version' && value === '13') continue
    if (name.startsWith('sec-websocket-') || Object.hasOwn(headers, name)) fail('Reserved or duplicate handshake header.')
    fields.push({ name, value, enabled: true })
    headers[name] = value
  }
  const auth = draft.auth
  if (trace && !traceAllowed({ url: address, auth, headers: fields })) {
    fail('Trace requires a loopback URL and synthetic data without credentials.')
  }
  if (auth?.type === 'apikey') {
    const expanded = { ...auth, key: expand(auth.key), value: expand(auth.value) }
    const wire = applyApiKey(expanded, Object.entries(headers), address)
    if (expanded.placement === 'header') {
      if (/^sec-websocket-/i.test(expanded.key) || /[^\x20-\x7e]/.test(expanded.value)) {
        fail('Invalid or reserved WebSocket API key header.')
      }
      headers[expanded.key.toLowerCase()] = expanded.value
    } else url = new URL(wire.url)
  } else if (auth) {
    if (headers.authorization !== undefined) fail('Choose one authorization method.')
    if (auth.type === 'basic') {
      const username = expand(auth.username)
      const password = expand(auth.password)
      if (username.includes(':') || /[\r\n\0]/.test(username + password)) fail('Invalid Basic credentials.')
      headers.authorization = 'Basic ' + Buffer.from(username + ':' + password).toString('base64')
    } else if (auth.type === 'bearer') {
      const value = expand(auth.token)
      if (!/^[!-~]+$/.test(value)) fail('Invalid bearer token.')
      headers.authorization = 'Bearer ' + value
    } else fail('Unsupported authorization method.')
  }
  if (protocols.length) headers['sec-websocket-protocol'] = protocols.join(', ')
  const secure = url.protocol === 'wss:'
  const key = randomBytes(16).toString('base64')
  const expected = createHash('sha1').update(key + magic).digest('base64')
  headers.connection = 'Upgrade'
  headers.upgrade = 'websocket'
  headers['sec-websocket-key'] = key
  headers['sec-websocket-version'] = '13'
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const options = { hostname, port: Number(url.port || (secure ? 443 : 80)),
    path: url.pathname + url.search, method: 'GET', headers, agent: false }
  return { expected, secure, protocols, options }
}

// HTTP owns the socket until upgrade. Afterwards the pinned ws codec handles
// frame masks, continuations, UTF-8 validation and control frame decoding.
export function connectSocket(draft, { environment, variables, trace, timeout = 15000, update, socketCa }) {
  const { expected, secure, protocols, options } = handshake(draft, environment, variables, trace)
  if (secure && socketCa) options.ca = socketCa
  const transport = process.getBuiltinModule(secure ? 'node:https' : 'node:http')
  const wait = draft.settings?.timeout || timeout
  const period = draft.settings?.keepAliveInterval || 0
  const start = Date.now()
  let req, socket, receiver, deadline, timer, state = 'connecting', seq = 0, pending = false
  const elapsed = () => Math.max(0, Date.now() - start)
  function message(direction, bytes, binary = false) {
    const data = displayText(bytes.toString(binary ? 'base64' : 'utf8'))
    update({ item: { id: ++seq, direction, bytes: bytes.length, elapsed: elapsed(),
      binary, text: data.text, truncated: data.truncated } })
  }
  function finish(status) {
    if (state === 'closed') return
    state = 'closed'
    clearTimeout(deadline)
    clearInterval(timer)
    if (socket) socket.destroy()
    else req?.destroy()
    receiver?.destroy()
    update({ state, status })
  }
  function frame(opcode, data, done) {
    if (!socket || socket.destroyed || state === 'closed') {
      finish('Connection lost')
      return false
    }
    // Sender.frame may return separate header and body buffers. Submit one
    // masked write to Nona so a control frame cannot interleave them.
    const bytes = Buffer.concat(Sender.frame(data, { fin: true, opcode, mask: true, readOnly: true }))
    try { return socket.write(bytes, done) }
    catch { finish('Write failed'); return false }
  }
  function ping(manual = true) {
    if (state !== 'open' || pending !== false) return
    pending = manual ? 'ping' : ''
    deadline = setTimeout(() => finish('Pong timed out'), wait)
    frame(9, Buffer.from(pending))
  }
  function close() {
    if (state === 'connecting') return finish('Cancelled')
    if (state !== 'open') return
    state = 'closing'
    clearInterval(timer)
    clearTimeout(deadline)
    update({ state, status: 'Disconnecting' })
    deadline = setTimeout(() => finish('Close timed out'), 3000)
    frame(8, Buffer.from([3, 232]))
  }
  function upgrade(response, stream, head) {
    if (state !== 'connecting') return stream.destroy()
    clearTimeout(deadline)
    socket = stream
    socket.on('error', () => finish('Connection lost'))
    const h = response.headers
    const selected = h['sec-websocket-protocol']
    if (response.statusCode !== 101 || h.upgrade?.toLowerCase() !== 'websocket' ||
        !h.connection?.toLowerCase().split(',').some(t => t.trim() === 'upgrade') ||
        h['sec-websocket-accept'] !== expected || h['sec-websocket-extensions'] !== undefined ||
        (protocols.length ? !protocols.includes(selected) : selected !== undefined)) {
      return finish('Handshake rejected')
    }
    state = 'open'
    receiver = new Receiver({ isServer: false, maxPayload: 1024 * 1024, maxFragments: 4096, maxBufferedChunks: 4096 })
    receiver.on('error', () => finish('Invalid or oversized frame'))
    receiver.on('message', (data, binary) => {
      if (state === 'open') message('Received', data, binary)
    })
    receiver.on('ping', data => {
      if (state === 'open') {
        frame(10, data)
        update({ ping: true })
      }
    })
    receiver.on('pong', data => {
      if (state !== 'open') return
      if (pending !== false && pending === data.toString('utf8')) {
        clearTimeout(deadline)
        pending = false
      }
      update({ pong: true })
    })
    receiver.on('conclude', (code, reason) => {
      if (state === 'closed') return
      clearInterval(timer)
      clearTimeout(deadline)
      const status = 'Disconnected · ' + code + (reason.length ? ' · ' + displayText(reason.toString()).text : '')
      const reply = state === 'open'
      state = 'closing'
      if (reply) {
        const payload = code === 1005 ? Buffer.alloc(0) : Buffer.concat([Buffer.from([code >> 8, code & 255]), reason])
        frame(8, payload)
      }
      socket.end(() => finish(status))
      if (state !== 'closed') deadline = setTimeout(() => finish(status), 1000)
    })
    function receive(bytes) {
      if (state === 'closed') return
      // Nona may recycle the read buffer after the data callback returns.
      try { receiver.write(Buffer.from(bytes)) } catch { finish('WebSocket reader failed') }
    }
    socket.on('data', receive)
    socket.on('drain', () => { if (state === 'open') update({ paused: false }) })
    socket.on('end', () => { if (state === 'open') finish('Connection lost') })
    socket.on('close', () => finish('Connection lost'))
    if (period) timer = setInterval(() => ping(false), period)
    update({ state, secure, status: 'Connected' + (selected ? ' · ' + selected : '') })
    if (head.length) receive(head)
  }

  req = transport.request(options)
  req.on('upgrade', upgrade)
  req.on('response', response => {
    finish('Handshake HTTP ' + response.statusCode)
    response.destroy()
  })
  req.on('error', () => finish(secure ? 'Secure connection failed' : 'Connection failed'))
  deadline = setTimeout(() => finish('Handshake timed out'), wait)
  req.end()
  return {
    close, ping,
    dispose() { finish('Disconnected') },
    send(item) {
      if (state !== 'open') fail('Connect before sending.')
      const text = resolver(environment, variables || [], draft.variables || [])(item.content, item.type === 'json')
      if (!text.isWellFormed() || Buffer.byteLength(text) > 1024 * 1024) fail('Invalid or oversized message.')
      const data = Buffer.from(text)
      const writable = frame(1, data, error => {
        if (error) return finish('Write failed')
        if (state !== 'closed') message('Sent', data)
      })
      if (!writable && state === 'open') update({ paused: true })
    }
  }
}
