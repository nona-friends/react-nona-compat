import { getBrunoDefaultHeaders } from './upstream/packages/bruno-common/src/headers/default-headers.ts'

// Match the pinned app version. The native client asks for identity until
// response decompression is available in all preview and streaming readers.
export const defaults = getBrunoDefaultHeaders().map(header => ({
  ...header, value: header.name === 'User-Agent' ? 'bruno-runtime/2.0.0' :
    header.name === 'Accept-Encoding' ? 'identity' : header.previewValue
}))

export function withDefaults(headers, omissions = []) {
  const names = new Set(headers.map(([name]) => name.toLowerCase()))
  const omitted = new Set(omissions.map(name => name.toLowerCase()))
  const fields = [...headers]
  let direct = false
  for (const { name, value, omittable } of defaults) {
    const key = name.toLowerCase()
    if (!omittable || names.has(key)) continue
    if (omitted.has(key)) direct = true
    else fields.push([name, value])
  }
  return { fields, direct }
}

// fetch inserts Accept and Accept-Encoding even when intentionally omitted.
// ClientRequest exposes removeHeader for the automatic Connection field.
// Keep the same cancellation, body-reader interface and no-redirect policy.
export function requestWithOmissions(url, method, fields, body, signal) {
  const { Buffer } = process.getBuiltinModule('node:buffer')
  const { Readable } = process.getBuiltinModule('node:stream')
  const transport = process.getBuiltinModule(new URL(url).protocol === 'https:' ? 'node:https' : 'node:http')
  if (signal?.aborted) throw signal.reason
  return new Promise((resolve, reject) => {
    const headers = Object.fromEntries(fields.map(([key, value]) => [key.toLowerCase(), value]))
    if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body))
    const outgoing = transport.request(url, { method, headers, agent: false })
    let incoming, bridge
    function cleanup() { signal?.removeEventListener('abort', abort) }
    function failed(reason) {
      cleanup()
      if (bridge && !bridge.destroyed) bridge.destroy(reason)
      if (incoming && !incoming.destroyed) incoming.destroy()
      outgoing.destroy()
      reject(reason)
    }
    function abort() { failed(signal.reason) }
    outgoing.on('error', failed)
    outgoing.on('upgrade', (_res, socket) => {
      socket.destroy()
      failed(new Error('Unexpected protocol upgrade'))
    })
    outgoing.on('response', res => {
      incoming = res
      res.on('error', failed)
      if (signal?.aborted) { abort(); return }
      try {
        const headers = new Map()
        // IncomingMessage.headers drops some repeated fields. Match the
        // Nona fetch adapter by joining the raw values in wire order.
        const raw = res.rawHeaders
        for (let i = 0; i < raw.length; i += 2) {
          const key = raw[i].toLowerCase()
          const value = raw[i + 1]
          headers.set(key, headers.has(key) ? headers.get(key) + ', ' + value : value)
        }
        const empty = method === 'HEAD' || [204, 205, 304].includes(res.statusCode)
        if (empty) {
          cleanup()
          res.destroy()
          resolve({ status: res.statusCode, headers, body: null })
          return
        }
        // Nona's IncomingMessage supports pause/resume but does not own
        // Readable's internal state. Bound both queues and propagate cancel.
        let ended = false
        res.pause()
        bridge = new Readable({
          highWaterMark: 16384,
          read() { res.resume() },
          destroy(error, done) {
            cleanup()
            if (!ended && !res.destroyed) res.destroy()
            done(error)
          }
        })
        const stream = Readable.toWeb(bridge, {
          strategy: { highWaterMark: 16384, size: chunk => chunk.byteLength }
        })
        res.on('data', chunk => { if (!bridge.push(chunk)) res.pause() })
        res.on('end', () => {
          ended = true
          cleanup()
          bridge.push(null)
        })
        res.on('close', () => {
          if (!ended && !bridge.destroyed) failed(new Error('Response body closed prematurely'))
        })
        resolve({ status: res.statusCode, headers, body: stream })
      } catch (error) { failed(error) }
    })
    try {
      signal?.addEventListener('abort', abort)
      if (!headers.connection) outgoing.removeHeader('connection')
      outgoing.end(body)
    } catch (error) { failed(error) }
  })
}
