import { useState } from 'react'
import { clearHistory, listHistory, removeHistory } from './history.js'
import { filterHistory, historyRows, pageSize } from './history-view.js'
import Response from './Response.jsx'

function message(error) {
  return ['BRU_INVALID', 'BRU_IO', 'BRU_CONFLICT'].includes(error?.code)
    ? error.message : 'Could not open or update saved replies.'
}

function read(file, requests) {
  try {
    const snapshot = listHistory(file, requests.map(item => item.path))
    return { rows: historyRows(requests, snapshot.entries), revision: snapshot.revision }
  } catch (error) { return { rows: [], error: message(error) } }
}

function short(value, max) {
  const chars = Array.from(value)
  return chars.length > max ? '…' + chars.slice(1 - max).join('') : value
}

export default function HistoryBrowser({ file, requests, onChange, open, back }) {
  const [snapshot, setSnapshot] = useState(() => read(file, requests))
  const [query, setQuery] = useState('')
  const [failed, setFailed] = useState(false)
  const [selected, select] = useState(0)
  const [confirmation, confirm] = useState('')
  const [note, setNote] = useState('')
  const { matches, index, offset, page, summary } = filterHistory(snapshot.rows, query, failed, selected)
  const current = matches[index]
  const shape = current?.response.requestShape
  const paths = () => requests.map(item => item.path)
  function refresh() {
    const updated = read(file, requests)
    setSnapshot(updated)
    if (!updated.error) onChange(paths())
    select(0)
    setNote('')
  }
  function remove() {
    const all = confirmation === 'all'
    const scope = all ? paths() : [current.path]
    confirm('')
    try {
      if (all) clearHistory(file, scope, snapshot.revision)
      else removeHistory(file, current.path, current.index, snapshot.revision)
    } catch (error) {
      setSnapshot({ rows: [], error: message(error) })
      return
    }
    setSnapshot(read(file, requests))
    select(all ? 0 : index)
    setNote(all ? 'Saved replies cleared' : 'Reply removed')
    onChange(scope)
  }
  if (confirmation) {
    const all = confirmation === 'all'
    return <column>
      <text heading>{all ? 'Clear saved history?' : 'Remove this saved reply?'}</text>
      <text>{all ? 'All ' + snapshot.rows.length + ' saved replies for ' +
        (open ? 'requests in this collection' : 'this request') + ', including replies outside the current search.'
        : short(current.request.relative, 76)}</text>
      {!all && <text>{current.label + '   /   ' + current.time}</text>}
      <text>Request files and unsaved drafts will stay unchanged.</text>
      <row>
        <button onClick={() => confirm('')}>Cancel</button>
        <button onClick={remove}>{all ? 'Clear saved replies' : 'Remove reply'}</button>
      </row>
    </column>
  }
  return <column>
    <row>
      <text heading>{open ? 'Collection history' : 'Request history'}</text>
      <button width={110} onClick={refresh}>Refresh</button>
      <button width={120} disabled={!snapshot.rows.length} onClick={() => confirm('all')}>Clear all</button>
      <button width={155} onClick={back}>Back to editor</button>
    </row>
    {snapshot.error ? <text>{snapshot.error}</text> : <>
      <row>
        <text width={155}>Find saved replies</text>
        <input aria-label="Find saved replies" value={query} onChange={event => { setQuery(event.target.value); select(0) }} />
        <button width={145} onClick={() => { setFailed(!failed); select(0) }}>{failed ? 'Show all' : 'Failures only'}</button>
        <button width={90} disabled={!query && !failed} onClick={() => { setQuery(''); setFailed(false); select(0) }}>Reset</button>
      </row>
      <row>
        <text hint>{summary}</text>
        <text hint>{note || (failed ? 'HTTP errors or failed checks' : 'Name, file, status, method, date or body')}</text>
        <button width={118} height={32} disabled={!offset} onClick={() => select(offset - pageSize)}>Previous</button>
        <button width={94} height={32} disabled={offset + pageSize >= matches.length} onClick={() => select(offset + pageSize)}>Next</button>
      </row>
      {page.map((row, i) => <row key={row.path + '/' + row.index}>
        <text width={216}>{row.time}</text>
        <text width={144}>{row.label + (row.failed ? '  ×' : '')}</text>
        <text>{short(row.request.relative, 46)}</text>
        <button width={104} height={34} disabled={offset + i === index} onClick={() => select(offset + i)}>
          {offset + i === index ? 'Selected' : 'View ' + (offset + i + 1)}
        </button>
      </row>)}
      {current ? <>
        <row>
          <text hint>{shape ? 'Request body type   /   ' + shape.bodyType + '     ·     Enabled headers   /   ' + shape.headerCount
            : 'Request details unavailable'}</text>
          {open && <button width={154} onClick={() => open(current.request)}>Open request</button>}
          <button width={120} onClick={() => confirm('one')}>Remove</button>
        </row>
        <Response key={snapshot.revision + '/' + current.path + '/' + current.index} transport={{
          history: matches.map(item => item.response), status: 'Ready', index, setIndex: select
        }} />
      </> : !snapshot.rows.length && <text>Choose Save new replies in the request editor before sending a request.</text>}
    </>}
  </column>
}
