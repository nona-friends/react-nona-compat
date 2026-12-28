import { graphqlBody } from './graphql.js'
import { isRowBody, prepareBody } from './bodies.js'
import { isEventStream, readEventStream } from './sse.js'
import { applyApiKey } from './auth.js'
import { withDefaults, requestWithOmissions } from './default-headers.js'

const previewLimit = 32768
export const credentials = /authorization|cookie|api[-_]?key|secret|token|password/i

// The synthetic GTK harness can read response text. Keep that path confined
// to loopback and never follow redirects with caller-supplied headers.
export function traceAllowed(request) {
  if (request.auth) return false
  const host = new URL(request.url).hostname
  return ['localhost', '127.0.0.1', '[::1]'].includes(host) &&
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

function refuse(message) {
  const error = new Error(message)
  error.code = 'BRU_INVALID'
  throw error
}

export async function fetchResponse(request, signal, approveUpload) {
  let headers = request.headers.filter(h => h.enabled).map(h => [h.name, h.value])
  let url = request.url
  const auth = request.auth
  if (auth?.type === 'basic') {
    const { Buffer } = process.getBuiltinModule('node:buffer')
    headers.push(['Authorization', 'Basic ' + Buffer.from(auth.username + ':' + auth.password, 'utf8').toString('base64')])
  } else if (auth?.type === 'bearer') {
    headers.push(['Authorization', 'Bearer ' + auth.token])
  } else if (auth?.type === 'apikey') {
    const target = applyApiKey(auth, headers, url)
    headers = target.headers
    url = target.url
  } else if (auth) refuse('Unsupported authentication type.')
  const type = request.bodyType
  const contentType = headers.find(h => h[0].toLowerCase() === 'content-type')
  let body, mime
  const method = request.method
  if (isRowBody(type) || type === 'xml' || type === 'sparql') {
    if (type === 'multipartForm' && contentType && !/^multipart\/form-data$/i.test(contentType[1])) {
      refuse('Remove the Content-Type override. The client generates a multipart boundary.')
    }
    const plan = prepareBody(request)
    const fileType = type === 'file' && request.bodyRows.find(row => row.selected)?.contentType
    if (plan.files.length) {
      if (signal?.aborted) throw signal.reason
      if (!approveUpload) refuse('Review local files before uploading.')
      const target = new URL(url)
      const approved = await approveUpload({ method, url: target.origin + target.pathname,
        hasQuery: !!target.search, files: plan.files, signal })
      if (signal?.aborted) throw signal.reason
      if (approved !== true) refuse('Upload cancelled')
    }
    const encoded = plan.encode()
    body = encoded.body
    mime = encoded.contentType
    if ((type === 'multipartForm' || fileType) && contentType) contentType[1] = mime
  } else {
    body = type === 'none' ? undefined : type === 'graphql' ? graphqlBody(request) : request.body
    mime = type === 'json' || type === 'graphql' ? 'application/json' : 'text/plain'
  }
  const omitMime = body !== undefined && !contentType &&
    request.omitHeaders?.some(name => name.toLowerCase() === 'content-type')
  if (body !== undefined && !contentType && !omitMime) headers.push(['Content-Type', mime])
  const { fields, direct } = withDefaults(headers, request.omitHeaders)
  if (direct || omitMime) return requestWithOmissions(url, method, fields, body, signal)
  return fetch(url, { method, headers: fields, body, signal, redirect: 'manual' })
}

export async function exchange(request, signal, trace, approveUpload, onStream) {
  if (trace && !traceAllowed(request)) refuse('Trace requires a loopback URL and synthetic data without credentials.')
  const start = Date.now()
  const response = await fetchResponse(request, signal, approveUpload)
  const fields = []
  response.headers.forEach((value, name) => {
    fields.push({
      name: displayText(name).text,
      value: trace && credentials.test(name) ? '[redacted]' : displayText(value).text
    })
  })
  const meta = { status: response.status, headers: fields, method: request.method }
  if (isEventStream(response)) {
    const preview = await readEventStream(response, {
      start, signal, limit: previewLimit, displayText,
      onUpdate: onStream && (partial => onStream({ ...meta, ...partial }))
    })
    return { ...meta, ...preview }
  }
  const preview = await readPreview(response.body)
  return { ...meta, elapsed: Date.now() - start, ...preview }
}
