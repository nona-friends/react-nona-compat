// Bruno v2 uses "queryparams" on disk, including for WebSocket handshakes.
// Keep credentials separate from the editable URL and regular header rows.
export const reservedHeaders = ['host', 'content-length', 'transfer-encoding', 'connection',
  'keep-alive', 'proxy-connection', 'te', 'trailer', 'upgrade', 'expect']

function invalid(message) {
  const error = new Error(message)
  error.code = 'BRU_INVALID'
  throw error
}

export function validateApiKey(auth, headers = [], url = '', template = false) {
  if (auth?.type !== 'apikey' || !['header', 'queryparams'].includes(auth.placement)) {
    invalid('Choose an API key header or query parameter.')
  }
  const { key, value } = auth
  for (const field of [key, value]) {
    if (typeof field !== 'string' || !field || !field.isWellFormed() ||
        field.length > 2048 || Array.from(field).length > 1024 || /[\x00-\x1f\x7f\u2028\u2029]/.test(field) ||
        field.trim() !== field || field.startsWith("'''") || (!template && field.includes('{{'))) {
      invalid('Enter a single-line API key name and value, up to 1024 characters each.')
    }
  }
  if (auth.placement === 'header') {
    const name = template ? key.replace(/\{\{\s*[^{}\r\n]+?\s*\}\}/g, 'var') : key
    const lower = key.toLowerCase()
    if (!/^[!#$%&'*+.^_\x60|~\w-]+$/.test(name) || /[^\x20-\x7e\x80-\xff]/.test(value) ||
        reservedHeaders.includes(lower) || ['__proto__', 'content-type', 'accept-encoding'].includes(lower)) {
      invalid('Invalid or reserved API key header.')
    }
    if (headers.some(h => h.enabled && h.name.toLowerCase() === lower)) {
      invalid('Remove the duplicate API key header.')
    }
  } else {
    if (url.includes('#')) invalid('Remove the URL fragment before using an API key.')
    const index = url.indexOf('?')
    if (index >= 0 && new URLSearchParams(url.slice(index)).has(key)) {
      invalid('Remove the duplicate API key query parameter.')
    }
  }
}

// Like bruno-electron/src/ipc/network/index.js, encode the expanded key
// and value with URLSearchParams. Refuse collisions instead of overwriting
// an existing value. Do not re-encode other (possibly signed) parameters.
export function applyApiKey(auth, headers, url) {
  validateApiKey(auth, headers.map(([name]) => ({ name, enabled: true })), url)
  if (auth.placement === 'header') return { headers: [...headers, [auth.key, auth.value]], url }
  const pair = new URLSearchParams()
  pair.append(auth.key, auth.value)
  const index = url.indexOf('?')
  const separator = index < 0 ? '?' : index === url.length - 1 || url.endsWith('&') ? '' : '&'
  return { headers: [...headers], url: url + separator + pair.toString() }
}
