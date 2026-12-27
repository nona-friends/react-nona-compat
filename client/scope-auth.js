import { readAuthBlock, validateAuth } from './bru.js'

function invalid() {
  const error = new Error('Incomplete, conflicting or unsupported inherited authentication.')
  error.code = 'BRU_INVALID'
  throw error
}

// A reusable credential must be complete even if every current request
// overrides it. Validate templates before they enter a transferable tree.
export function scopeCredentials(auth) {
  validateAuth(auth, [], '', true)
  // Both Basic fields are required. One may be explicitly empty for token-only services.
  if (auth.type === 'basic' && !auth.username && !auth.password) invalid()
  if (Object.values(auth).some(value => /[\x00-\x1f\x7f\u2028\u2029]/.test(value))) invalid()
  if (auth.type === 'bearer' && !/^[!-~]+$/.test(auth.token.replace(/\{\{\s*[^{}\r\n]+?\s*\}\}/g, 'v'))) invalid()
  return auth
}

// Bruno 67a5b48, utils/collection.js mergeAuth and collectionBruToJson.js.
// No auth dictionary on a folder leaves its parent in effect. An empty
// dictionary is mode:none. Keep the local selector separate for export.
export function scopeAuth(blocks, parent, scope, local) {
  const selector = blocks.get('auth')
  const payloads = Array.from(blocks.keys()).filter(name => name.startsWith('auth:'))
  if (!selector && !payloads.length) return parent
  if (!selector || selector.length > 1) invalid()
  const field = selector.length ? /^mode[ \t]*:[ \t]*([a-z0-9-]*)$/.exec(selector[0].trim()) : null
  if (selector.length && !field) invalid()
  const mode = field?.[1] || 'none'
  if (mode === 'inherit' || mode === 'none') {
    if (payloads.length || (mode === 'inherit' && scope !== 'folder')) invalid()
    if (mode === 'inherit') {
      if (local) local.inherit = true
      return parent
    }
    if (local) local.auth = { type: 'none' }
    return undefined
  }
  if (payloads.length !== 1 || payloads[0] !== 'auth:' + mode) invalid()
  const auth = scopeCredentials(readAuthBlock(mode, blocks.get(payloads[0])))
  if (local) local.auth = auth
  return auth
}

// Resolve only on a disposable send draft, before variable expansion. The
// request editor, saved files and exports keep their original selectors.
export function withInheritedAuth(request, entry) {
  if (!request.inherit) return request
  if (!entry && request.bodyType !== 'ws' && request.bodyType !== 'grpc') invalid()
  if (request.inherit !== true || request.auth || entry?.blockedReason) invalid()
  const { inherit, ...draft } = request
  if (entry?.inheritedAuth) draft.auth = { ...scopeCredentials(entry.inheritedAuth) }
  return draft
}
