import { useState } from 'react'
import Headers from './upstream/packages/bruno-app/src/components/ResponsePane/Timeline/TimelineItem/Common/Headers/index.js'
import { displayText } from './http.js'
import EventStream from './EventStream.jsx'

const pageSize = 4

export default function Response({ transport, hidden }) {
  const { history, index, status, setIndex } = transport
  const [details, setDetails] = useState(false)
  const [first, setFirst] = useState(0)
  const result = index < 0 ? transport.stream : history[index]
  const total = result ? result.headers.length : 0
  const page = first >= total ? 0 : first
  const next = page + pageSize
  const summary = result
    ? 'HTTP ' + result.status + '   /   ' + result.method + '   /   ' +
      (result.events ? 'SSE' : result.elapsed + ' ms') + '   /   ' + result.bytes + ' B' + (result.truncated ? ' (truncated)' : '') +
      (result.checks.length ? '   /   checks ' + result.checks.filter(c => c.passed).length + ' of ' + result.checks.length : '')
    : status
  return (
    <column>
      <row>
        <text>{summary}</text>
        {!!result?.checks.length && <button width={98} onClick={() => setDetails(!details)}>
          {details ? 'Response' : 'Checks'}
        </button>}
        <button width={90} disabled={status === 'Sending' || index + 1 >= history.length}
          onClick={() => setIndex(index + 1)}>Older</button>
        <button width={90} disabled={index < (transport.stream ? 0 : 1)} onClick={() => setIndex(index - 1)}>Newer</button>
      </row>
      {result && details ? <textarea readOnly aria-label="Checks" height={248}
        value={displayText(result.checks.map((c, i) => (c.passed ? 'PASS  ' : 'FAIL  ') +
          (c.name || 'Check ' + (i + 1))).join('\n')).text} /> : result?.events
        ? <EventStream result={result} hidden={hidden} status={index < 0 ? status : 'Ready'} /> : result && (
        <row>
          <column>
            <row>
              <text>{total ? (page + 1) + ' - ' + Math.min(next, total) + ' of ' + total : 'No fields'}</text>
              <button width={158} disabled={total <= pageSize}
                onClick={() => setFirst(next >= total ? 0 : next)}>More headers</button>
            </row>
            <Headers headers={result.headers.slice(page, next)} variant="response" />
          </column>
          <textarea readOnly aria-label="Response body" height={248} value={result.text} />
        </row>
      )}
    </column>
  )
}
