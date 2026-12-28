import { useLayoutEffect, useMemo, useState } from 'react'

import { formatEvent } from './sse.js'

export default function EventStream({ result, status, hidden }) {
  const { events, started } = result
  const live = status === 'Sending'
  const [clock, setClock] = useState(Date.now)
  const [page, setPage] = useState('Events')
  const [pinned, setPinned] = useState(null)
  const [raw, setRaw] = useState(false)
  const tail = events.length - 1
  const index = Math.min(pinned ?? tail, tail)
  const item = events[index]
  const formatted = useMemo(() => item ? formatEvent(item.data) : null, [item])
  const elapsed = live ? Math.max(result.elapsed, clock - started) : result.elapsed
  useLayoutEffect(() => {
    if (!live || hidden) return
    setClock(Date.now())
    const id = setInterval(() => setClock(Date.now()), 500)
    return () => clearInterval(id)
  }, [live, hidden])
  function select(value) {
    setPinned(value)
    setRaw(false)
  }
  const state = live ? 'Live' : status === 'Ready' ? (result.truncated ? 'Limit reached' : 'Complete') : status
  return <column>
    <row>
      <text>{state + '   /   ' + elapsed + ' ms   /   ' + events.length + (events.length === 1 ? ' event' : ' events')}</text>
      {['Events', 'Raw stream', 'Headers'].map(name =>
        <button width={126} key={name} disabled={page === name} onClick={() => setPage(name)}>{name}</button>)}
    </row>
    {page === 'Events' ? <>
      <row>
        <text>{item ? '#' + (index + 1) + '   +' + item.elapsed + ' ms' +
          (item.event ? '   [' + (item.event.length > 100 ? item.event.slice(0, 99).toWellFormed() + '…' : item.event) + ']' : '')
          : live ? 'Waiting for data' : 'No events'}</text>
        {formatted && <button width={98} onClick={() => setRaw(!raw)}>{raw ? 'JSON' : 'Raw'}</button>}
        <button width={144} disabled={index <= 0} onClick={() => select(index - 1)}>Previous event</button>
        <button width={126} disabled={index === tail} onClick={() => select(index + 1)}>Next event</button>
        <button width={95} disabled={pinned === null} onClick={() => select(null)}>Latest</button>
      </row>
      <textarea readOnly aria-label="Event data" height={145}
        value={!raw && formatted ? formatted : item?.data || ''} />
    </> : <textarea readOnly aria-label={page} height={191}
      value={page === 'Raw stream' ? result.text : result.headers.map(h => h.name + ': ' + h.value).join('\n').slice(0, 65535).toWellFormed()} />}
  </column>
}
