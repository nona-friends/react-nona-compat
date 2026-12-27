// Bruno 67a5b48, packages/bruno-lang/v2/src/{bruToJson,jsonToBru}.js.
// Each body:ws dictionary is one message. An absent type is a text editor
// and an absent selected flag is false, even on the first visible message.
const keys = ['name', 'type', 'selected', 'content']
const timers = ['timeout', 'keepAliveInterval']

function unsupported(message) {
  const error = new Error(message)
  error.code = 'BRU_UNSUPPORTED'
  throw error
}

export function readWsMessage({ rows }) {
  const message = { name: '', type: '', selected: false, content: '' }
  const seen = new Set()
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].trim()) continue
    const pair = /^  (name|type|selected|content)[ \t]*:[ \t]*(.*)$/.exec(rows[i])
    if (!pair || seen.has(pair[1])) unsupported('Unknown or duplicate WebSocket message field.')
    const key = pair[1]
    const value = pair[2].trim()
    seen.add(key)
    if (value.startsWith("'''")) {
      if (key !== 'content' || value !== "'''") unsupported('Unsupported WebSocket multiline field.')
      const lines = []
      while (++i < rows.length && rows[i].trimEnd() !== "  '''") {
        if (rows[i] && !rows[i].startsWith('    ')) unsupported('Indent WebSocket content by four spaces.')
        lines.push(rows[i].slice(4))
      }
      if (i === rows.length) unsupported('Unclosed WebSocket content.')
      // Bruno's dictionary pair() trims the decoded multi-line value.
      message.content = lines.join('\n').trim()
    } else if (key === 'selected') {
      if (value !== 'true' && value !== 'false') unsupported('Invalid WebSocket message selection.')
      message.selected = value === 'true'
    } else message[key] = value
  }
  return message
}

export function readWsSettings(values) {
  const settings = {}
  for (const [key, value] of Object.entries(values)) {
    if (!timers.includes(key) || !/^\d+$/.test(value)) unsupported('Unsupported WebSocket timing setting.')
    settings[key] = Number(value)
  }
  return settings
}

export function checkWebSocket(request, template, checkText) {
  const { messages, settings, headers } = request
  if (request.body !== '' || request.scripts || request.assertions) {
    unsupported('WebSockets use message blocks and cannot run HTTP scripts or assertions.')
  }
  if (!Array.isArray(messages) || messages.length > 256) unsupported('Use at most 256 WebSocket messages.')
  let selected = false
  for (const message of messages) {
    checkText(message?.name)
    checkText(message.content, true)
    if (message.content.trim() !== message.content) {
      unsupported('Bruno strips leading and trailing whitespace. Remove it before saving.')
    }
    if (Object.keys(message).some(key => !keys.includes(key)) || message.name !== message.name.trim() ||
        message.name.startsWith("'''") || !['', 'text', 'raw', 'json', 'xml'].includes(message.type)) {
      unsupported('Use a single-line message name and text, JSON or XML content.')
    }
    if (typeof message.selected !== 'boolean' || (selected && message.selected)) {
      unsupported('Select at most one WebSocket message.')
    }
    selected ||= message.selected
    if (message.content.includes('\r') || message.content.includes("'''")) {
      unsupported('Use LF and avoid triple single quotes in WebSocket messages.')
    }
    if (!template && message.content.includes('{{')) unsupported('Unresolved WebSocket message variable.')
  }
  if (settings !== undefined && (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
      Object.entries(settings).some(([key, ms]) => !timers.includes(key) ||
        !Number.isSafeInteger(ms) || ms < 0 || ms > 2147483647))) {
    unsupported('WebSocket timers must be whole milliseconds from 0 to 2147483647.')
  }

  // bruno-electron/src/ipc/network/ws-event-handlers.js combines all
  // enabled protocol rows. bruno-requests/src/ws/ws-client.js splits commas.
  const protocols = new Set()
  for (const header of headers) {
    if (!header.enabled) continue
    const name = header.name.toLowerCase()
    if (!name.startsWith('sec-websocket-')) continue
    const value = header.value
    if (name !== 'sec-websocket-protocol' && name !== 'sec-websocket-version') {
      unsupported('This header is managed by the WebSocket transport.')
    }
    if (template && value.includes('{{')) continue
    if (name === 'sec-websocket-version') {
      if (value !== '13') unsupported('Only WebSocket version 13 is supported.')
    } else {
      for (const part of value.split(',')) {
        const token = part.trim()
        if (!/^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/.test(token) || protocols.has(token)) {
          unsupported('Invalid or repeated WebSocket subprotocol.')
        }
        protocols.add(token)
      }
    }
  }
}

function messageRows(message) {
  const rows = ['body:ws {', '  name: ' + message.name]
  if (message.type) rows.push('  type: ' + message.type)
  if (message.selected) rows.push('  selected: true')
  return rows.concat("  content: '''", message.content.split('\n').map(line => '    ' + line), "  '''", '}')
}

export function updateWebSocket({ request, blocks }, edits, updates, replace) {
  for (const key of ['docs', 'variables', 'query']) {
    if (JSON.stringify(request[key]) !== JSON.stringify(edits[key])) {
      unsupported('WebSocket docs, variables and disabled query rows must be preserved.')
    }
  }
  const original = blocks.messages || []
  for (let i = 0; i < original.length; i++) {
    const next = edits.messages[i]
    if (next && keys.every(key => next[key] === request.messages[i][key])) continue
    const block = original[i]
    updates.push({ index: block.start, size: block.end - block.start + 1, rows: next ? messageRows(next) : [] })
  }
  if (edits.messages.length > original.length) {
    const last = original.at(-1) || blocks.headers || blocks.auth || blocks.request
    const rows = edits.messages.slice(original.length).flatMap(message => ['', ...messageRows(message)])
    updates.push({ index: last.end + 1, size: 0, rows })
  }
  if (request.settings && edits.settings === undefined) unsupported('Clear WebSocket settings explicitly.')
  if (JSON.stringify(request.settings) !== JSON.stringify(edits.settings)) {
    const rows = Object.entries(edits.settings).map(([key, value]) => '  ' + key + ': ' + value)
    replace('settings', rows.length ? ['settings {', ...rows, '}'] : [], original.at(-1))
  }
}
