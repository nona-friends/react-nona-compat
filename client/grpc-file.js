// Bruno 67a5b48, packages/bruno-lang/v2/src/{bruToJson,jsonToBru}.js
// and packages/bruno-schema-types/src/requests/grpc.ts. A message has
// no selected flag. The method path and its streaming mode are separate.
const types = ['', 'unary', 'server-streaming', 'client-streaming', 'bidi-streaming']
const methodPath = /^\/[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\/[A-Za-z_]\w*$/

function unsupported(message) {
  const error = new Error(message)
  error.code = 'BRU_UNSUPPORTED'
  throw error
}

export function readGrpcMessage({ rows }) {
  const message = { name: '', content: '' }
  const seen = new Set()
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].trim()) continue
    const pair = /^  (name|content)[ \t]*:[ \t]*(.*)$/.exec(rows[i])
    if (!pair || seen.has(pair[1])) unsupported('Unknown or duplicate gRPC message field.')
    const [, key, raw] = pair
    seen.add(key)
    const value = raw.trim()
    if (!value.startsWith("'''")) {
      message[key] = value
      continue
    }
    if (key !== 'content' || value !== "'''") unsupported('Unsupported multiline gRPC field.')
    const lines = []
    while (++i < rows.length && rows[i].trimEnd() !== "  '''") lines.push(rows[i])
    if (i === rows.length) unsupported('Unclosed gRPC content.')
    // The v2 writer indents by four. Bruno's method-search fixture uses
    // two for its JSON. Never slice a brace off a less-indented line.
    const indent = lines.every(line => !line.trim() || line.startsWith('    ')) ? 4 : 2
    message.content = lines.map(line => line.slice(indent)).join('\n').trim()
  }
  return message
}

export function checkGrpc(request, template, checkText) {
  const { grpcMethod, methodType, protoPath, messages, url } = request
  if (request.body !== '' || request.scripts || request.assertions || request.settings || request.query) {
    unsupported('gRPC requires message blocks without HTTP scripts, assertions, query rows or settings.')
  }
  if (!template || !url.includes('{{')) {
    const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : 'grpc://' + url
    if (!/^(?:grpcs?|https?):\/\/[^/]/i.test(address) || address.includes('?')) {
      unsupported('Use a gRPC server address without a query.')
    }
    let parsed
    try { parsed = new URL(address.replace(/^grpc/i, 'http')) }
    catch { unsupported('Invalid gRPC server address.') }
    if (!parsed.hostname || parsed.username || parsed.password) unsupported('Use a gRPC host without credentials.')
  }
  // MissingMethod.bru is a valid editable draft. A call still needs a method.
  checkText(grpcMethod)
  if ((!template || grpcMethod) && !methodPath.test(grpcMethod)) {
    unsupported('Choose a gRPC method in /package.Service/Method form.')
  }
  if (!types.includes(methodType)) unsupported('Unsupported gRPC streaming mode.')
  // protoPath is document data only. Neither loading nor saving a request
  // authorizes opening the named schema or any of its imports.
  checkText(protoPath)
  if (protoPath.trim() !== protoPath || protoPath.startsWith("'''")) unsupported('Invalid gRPC schema path.')
  if (!Array.isArray(messages) || messages.length > 256) unsupported('Use at most 256 gRPC messages.')
  for (const message of messages) {
    checkText(message?.name)
    checkText(message.content, true)
    if (Object.keys(message).some(key => key !== 'name' && key !== 'content') ||
        message.name !== message.name.trim() || message.name.startsWith("'''") ||
        message.content.trim() !== message.content || message.content.includes('\r') || message.content.includes("'''")) {
      unsupported('Use gRPC message names and LF content without outer whitespace or triple single quotes.')
    }
    if (!template) {
      if (message.content.includes('{{')) unsupported('Unresolved gRPC message variable.')
      try { JSON.parse(message.content || '{}') }
      catch { unsupported('Invalid gRPC JSON message.') }
    }
  }
}

function messageRows({ name, content }) {
  return ['body:grpc {', '  name: ' + name, "  content: '''",
    ...content.split('\n').map(line => '    ' + line), "  '''", '}']
}

export function updateGrpc({ request, blocks }, edits, updates) {
  for (const key of ['docs', 'variables']) {
    if (JSON.stringify(request[key]) !== JSON.stringify(edits[key])) {
      unsupported('Preserve the gRPC request documentation and variables.')
    }
  }
  // Keep the original field order, optional body selector and untouched
  // fields, even for older drafts that have no selected method or schema.
  for (const [field, key] of [['url', 'url'], ['method', 'grpcMethod'], ['protoPath', 'protoPath'],
    ['auth', 'auth'], ['methodType', 'methodType']]) {
    const value = req => key === 'auth' ? req.auth?.type || (req.inherit ? 'inherit' : 'none') : req[key]
    const next = value(edits)
    if (next === value(request)) continue
    const row = blocks.request.rows.findIndex(line => line.split(':', 1)[0].trim() === field)
    const index = row < 0 ? blocks.request.end : blocks.request.start + 1 + row
    const rows = next ? ['  ' + field + ': ' + next] : []
    updates.push({ index, size: row < 0 ? 0 : 1, rows })
  }
  const original = blocks.messages || []
  for (let i = 0; i < original.length; i++) {
    const next = edits.messages[i]
    if (next && next.name === request.messages[i].name && next.content === request.messages[i].content) continue
    const block = original[i]
    updates.push({ index: block.start, size: block.end - block.start + 1, rows: next ? messageRows(next) : [] })
  }
  if (edits.messages.length > original.length) {
    const last = original.at(-1) || blocks.headers || blocks.auth || blocks.request
    const rows = edits.messages.slice(original.length).flatMap(message => ['', ...messageRows(message)])
    updates.push({ index: last.end + 1, size: 0, rows })
  }
}
