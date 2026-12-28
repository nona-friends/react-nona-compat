import bruno from './upstream/packages/bruno-electron/src/utils/sse-event-parser.cjs'

const { StringDecoder } = process.getBuiltinModule('node:string_decoder')
const eventLimit = 256

// Keep number literals, duplicate keys and escapes exactly as received.
// Deeply nested or very large formatted output stays in the raw view.
export function formatEvent(data) {
  if (!/^\s*[[{]/.test(data)) return null
  try { JSON.parse(data) } catch { return null }
  let formatted = ''
  let depth = 0
  let previous
  for (const [token] of data.matchAll(/"(?:[^"\\]|\\.)*"|[^\s]/g)) {
    const close = token === '}' || token === ']'
    const opened = previous === '{' || previous === '['
    if (close) depth--
    if (previous === ',' || (close && !opened) || (opened && !close)) {
      formatted += '\n' + '  '.repeat(depth)
    }
    formatted += token === ':' ? ': ' : token
    if (token === '{' || token === '[') depth++
    if (formatted.length > 65535 || depth > 64) return null
    previous = token
  }
  return formatted
}

export function isEventStream(response) {
  const media = response.headers.get('content-type')?.split(';', 1)[0]
  return !!response.body && media?.trim().toLowerCase() === 'text/event-stream'
}

// As in Bruno's ipc/network/index.js, keep the raw response for scripts,
// tests and history separately from the messages delivered to the viewer.
// Only a real EOF flushes the parser's last (possibly unterminated) event.
export async function readEventStream(response, { start, signal, limit, displayText, onUpdate }) {
  const parser = bruno.createSseEventParser()
  const decoder = new StringDecoder('utf8')
  const reader = response.body.getReader()
  const events = []
  let raw = ''
  let bytes = 0
  let truncated = false
  let cancellation
  let pending
  const elapsed = () => Math.max(0, Date.now() - start)

  function snapshot() {
    const preview = displayText(raw)
    return { text: preview.text, bytes, truncated: truncated || preview.truncated,
      elapsed: elapsed(), events: events.slice() }
  }
  function append(batch) {
    const time = elapsed()
    for (const message of batch) {
      if (events.length === eventLimit) {
        truncated = true
        break
      }
      const item = { data: displayText(message.data).text, elapsed: time }
      if (message.event) item.event = displayText(message.event).text
      events.push(item)
    }
  }
  function checkAbort() {
    if (signal?.aborted) throw signal.reason
  }
  function cancel() {
    // fetch also owns the signal and tears down the native socket. Cancel
    // the reader to unblock a pending read even on a custom response stream.
    cancellation ??= reader.cancel().catch(() => {})
    return cancellation
  }

  signal?.addEventListener('abort', cancel, { once: true })
  try {
    checkAbort()
    const encoding = response.headers.get('content-encoding')
    if (encoding && encoding.trim().toLowerCase() !== 'identity') {
      const error = new Error('Compressed event streams are unsupported. Use identity encoding.')
      error.code = 'BRU_UNSUPPORTED'
      throw error
    }
    onUpdate?.(snapshot())
    let observerError
    const publish = () => {
      clearTimeout(pending)
      pending = undefined
      if (signal?.aborted) return
      try { onUpdate(snapshot()) }
      catch (error) {
        observerError = error ?? new Error('Event update failed')
        cancel()
      }
    }
    for (;;) {
      checkAbort()
      const part = await reader.read()
      checkAbort()
      if (observerError) throw observerError
      if (part.done) {
        raw += decoder.end()
        append(parser.end())
        break
      }
      const chunk = part.value.subarray(0, limit - bytes)
      bytes += chunk.byteLength
      raw += decoder.write(chunk)
      const batch = parser.parse(chunk)
      append(batch)
      // A live connection can stay idle forever once it reaches either cap.
      // Close it immediately and never synthesize EOF for a cut-off record.
      if (bytes === limit || events.length === eventLimit) {
        truncated = true
        clearTimeout(pending)
        await cancel()
        checkAbort()
        break
      }
      if (onUpdate) {
        if (batch.length) {
          publish()
          if (observerError) throw observerError
        }
        // A comment or partial line may be the last bytes before a long
        // pause. Publish raw data even if no further chunk arrives.
        else pending ??= setTimeout(publish, 200)
      }
    }
    return snapshot()
  } catch (error) {
    await cancel()
    checkAbort()
    throw error
  } finally {
    clearTimeout(pending)
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}
