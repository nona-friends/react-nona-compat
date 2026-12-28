import { useState } from 'react'
import Headers from './upstream/packages/bruno-app/src/components/ResponsePane/Timeline/TimelineItem/Common/Headers/index.js'
import useExpandedRows from './upstream/packages/bruno-app/src/hooks/useExpandedRows/index.js'
import {
  parseBulkKeyValue,
  serializeBulkKeyValue
} from './upstream/packages/bruno-app/src/utils/common/bulkKeyValueUtils.js'
import { sentHeadersFromTimeline } from './upstream/packages/bruno-app/src/utils/timeline/index.js'
import request from './upstream/e2e/tests/request/body-scroll/fixtures/collection/headers-many.bru'

// Only this fixture's literal header block is supported. Never run .bru scripts.
const block = request.split('headers {')[1].split('}')[0]
const original = parseBulkKeyValue(block)
if (original.length !== 100) throw new Error('Expected the Bruno headers-many fixture')
const pageSize = 4

function localEcho(rows, selected) {
  const wire = serializeBulkKeyValue(rows)
  const timeline = wire.split('\n').map(message => ({ type: 'requestHeader', message }))
  const received = sentHeadersFromTimeline(timeline)
  const header = received[selected]
  return { count: received.length, line: header.name + ': ' + header.value }
}

function Reply({ item }) {
  const { toggleRow, isRowExpanded } = useExpandedRows([item.id])
  const expanded = isRowExpanded(item.id)
  return (
    <row>
      <button onClick={() => toggleRow(item.id)}>
        {(expanded ? 'Hide #' : 'Details #') + item.id}
      </button>
      <text>{expanded ? 'Local echo received ' + item.count + ' fields' : item.line}</text>
    </row>
  )
}

export default function App() {
  const [rows, setRows] = useState(original)
  const [selected, setSelected] = useState(0)
  const [history, setHistory] = useState([])
  const first = selected - (selected % pageSize)
  const field = rows[selected]

  function change(event) {
    const next = rows.slice()
    next[selected] = { ...field, value: event.target.value }
    setRows(next)
  }

  function send() {
    const id = history.length ? history[0].id + 1 : 1
    const result = localEcho(rows, selected)
    setHistory([{ id, ...result }, ...history.slice(0, 1)])
  }

  return (
    <column>
      <text heading>Bruno   /   Request headers</text>
      <text>Editing {field.name} ({selected + 1} of {rows.length})</text>
      <input aria-label="Header value" value={field.value} onChange={change} />
      <row>
        <button onClick={() => setSelected((selected + rows.length - 1) % rows.length)}>Previous</button>
        <button onClick={() => setSelected((selected + 1) % rows.length)}>Next</button>
        <button onClick={() => setSelected((first + pageSize) % rows.length)}>Next page</button>
        <button onClick={() => { setRows(original); setSelected(0) }}>Reset</button>
      </row>
      <Headers headers={rows.slice(first, first + pageSize)} variant="request" />
      <button onClick={send}>Send local echo</button>
      <text>Recent replies / Current field at send time</text>
      {history.map(item => <Reply key={item.id} item={item} />)}
    </column>
  )
}
