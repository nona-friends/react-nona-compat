import { graphqlBody } from './graphql.js'

const previewLimit = 32768
const credentials = /authorization|cookie|api[-_]?key|secret|token|password/i

// The synthetic GTK harness can read response text. Keep that path confined
// to loopback and never follow redirects with caller-supplied headers.
export function traceAllowed(request) {
  const host = new URL(request.url).hostname
  return !request.auth && ['localhost', '127.0.0.1', '[::1]'].includes(host) &&
    !request.headers.some(h => h.enabled && credentials.test(h.name))
}

// Even a bounded byte preview can exceed GTK's text capacity after escaping
// NULs. Reserve space for a visible marker and never split a surrogate pair.
export function displayText(value) {
  const text = value.slice(0, 65536).toWellFormed().split('\0').join('\\0')
  if (text.length <= 65535) return { text, truncated: false }
  let end = 65534
  if (text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) end--
  return { text: text.slice(0, end) + '…', truncated: true }
}

export async function readPreview(body) {
  if (!body) return { text: '', bytes: 0, truncated: false }
  const { StringDecoder } = process.getBuiltinModule('node:string_decoder')
  const decoder = new StringDecoder('utf8')
  const reader = body.getReader()
  let bytes = 0
  let text = ''
  let truncated = false
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      const chunk = part.value
      const remaining = previewLimit - bytes
      if (chunk.byteLength > remaining) {
        text += decoder.write(chunk.subarray(0, remaining))
        bytes += remaining
        truncated = true
        await reader.cancel()
        break
      }
      text += decoder.write(chunk)
      bytes += chunk.byteLength
    }
    text += decoder.end()
  } finally {
    reader.releaseLock()
  }
  const preview = displayText(text)
  return { text: preview.text, bytes, truncated: truncated || preview.truncated }
}

export async function fetchResponse(request, signal) {
  const headers = request.headers.filter(h => h.enabled).map(h => [h.name, h.value])
  const auth = request.auth
  if (auth?.type === 'basic') {
    const { Buffer } = process.getBuiltinModule('node:buffer')
    headers.push(['Authorization', 'Basic ' + Buffer.from(auth.username + ':' + auth.password, 'utf8').toString('base64')])
  } else if (auth?.type === 'bearer') {
    headers.push(['Authorization', 'Bearer ' + auth.token])
  }
  const body = request.bodyType === 'none' ? undefined
    : request.bodyType === 'graphql' ? graphqlBody(request) : request.body
  if (body !== undefined && !headers.some(h => h[0].toLowerCase() === 'content-type')) {
    const json = request.bodyType === 'json' || request.bodyType === 'graphql'
    headers.push(['Content-Type', json ? 'application/json' : 'text/plain'])
  }
  return fetch(request.url, {
    method: request.method, headers, body, signal, redirect: 'manual'
  })
}

export async function exchange(request, signal, trace) {
  const start = Date.now()
  const response = await fetchResponse(request, signal)
  const preview = await readPreview(response.body)
  const fields = []
  response.headers.forEach((value, name) => {
    fields.push({
      name: displayText(name).text,
      value: trace && credentials.test(name) ? '[redacted]' : displayText(value).text
    })
  })
  return {
    status: response.status, headers: fields, elapsed: Date.now() - start,
    method: request.method, ...preview
  }
}
