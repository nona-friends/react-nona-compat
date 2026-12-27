// Bruno 67a5b48, packages/bruno-electron/src/ipc/network/{prepare-request,
// interpolate-vars,index}.js. Strip comments before interpolation, then
// parse variables as an object. The query is a separate GraphQL document.
function invalid() {
  const error = new Error('GraphQL variables must be a valid JSON object.')
  error.code = 'BRU_INVALID'
  throw error
}

export function variablesText(source = '') {
  if (typeof source !== 'string') invalid()
  if (!source.trim()) return '{}'
  if (!source.includes('//') && !source.includes('/*')) return source
  let quoted = false
  let start = 0
  const parts = []
  for (let i = 0; i < source.length; i++) {
    if (quoted && source[i] === '\\') i++
    else if (source[i] === '"') quoted = !quoted
    else if (!quoted && source[i] === '/' && (source[i + 1] === '*' || source[i + 1] === '/')) {
      parts.push(source.slice(start, i), ' ')
      if (source[i + 1] === '*') {
        const end = source.indexOf('*/', i + 2)
        if (end < 0) invalid()
        i = end + 1
      } else {
        while (i + 1 < source.length && source[i + 1] !== '\n') i++
      }
      start = i + 1
    }
  }
  return parts.join('') + source.slice(start)
}

export function parseVariables(raw) {
  let value
  try { value = JSON.parse(variablesText(raw)) } catch { invalid() }
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value
}

export function graphqlBody(request) {
  const variables = parseVariables(request.graphqlVariables)
  return JSON.stringify({ query: request.body, variables })
}
