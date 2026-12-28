// Bruno 67a5b48, RequestPane/RequestHeaders/getInheritedHeaders.js and
// bruno-electron/src/utils/collection.js. Keep local rows (including inactive
// ones) in the editor and export. Only the send draft contains merged rows.
import { readHeaderRows, validateScopeHeaders } from './bru.js'

export { validateScopeHeaders, validateOmitHeaders } from './bru.js'

export function readScopeHeaders(blocks) {
  return validateScopeHeaders(readHeaderRows(blocks.get('headers') || []))
}

// The nearest enabled row wins. Replacing a name also moves its display
// position to the winning group, keeping collection, outer, inner order.
export function scopeHeaders(parent = [], local, scope, relative) {
  // getInheritedHeaders.spec.js also checks duplicate rows within a scope:
  // keep the position of the first active name and the last active value.
  const active = new Map()
  for (const row of local) if (row.enabled) active.set(row.name.toLowerCase(), row)
  if (!active.size) return parent
  return [
    ...parent.filter(row => !active.has(row.name.toLowerCase())),
    ...Array.from(active.values(), row => ({ ...row, scope, relative }))
  ]
}

// Called during editing, including a newly added, still unnamed row. The
// runtime-default omitHeaders list never disables an explicit parent header.
export function inheritedHeaders(request, entry) {
  const inherited = entry?.inheritedHeaders
  if (!inherited?.length) return []
  const claimed = new Set()
  for (const row of request?.headers || []) {
    if (row?.enabled && typeof row.name === 'string') claimed.add(row.name.toLowerCase())
  }
  return inherited.filter(row => !claimed.has(row.name.toLowerCase()))
}

export function withInheritedHeaders(request, entry) {
  if (!Array.isArray(request?.headers)) return request
  const inherited = inheritedHeaders(request, entry)
  if (!inherited.length) return request
  const names = new Set(inherited.map(row => row.name.toLowerCase()))
  // A disabled child leaves its parent active. Do not let the validator
  // mistake both for duplicate local headers. Keep repeatable gRPC metadata
  // and WebSocket protocol rows intact. Never save the merged snapshot.
  const { _source, ...send } = request
  const local = request.headers.filter(row => row?.enabled !== false ||
    typeof row.name !== 'string' || !names.has(row.name.toLowerCase()))
  return { ...send, headers: [
    ...inherited.map(({ name, value }) => ({ name, value, enabled: true })),
    ...local
  ] }
}
