import { useLayoutEffect, useRef, useState } from 'react'
import { connectSocket } from './socket.js'
import { formatEvent } from './sse.js'

const types = ['text', 'json', 'xml']
const blank = { name: '', value: '', enabled: true }
const initial = { state: 'closed', status: 'Ready', items: [], total: 0, pings: 0, pongs: 0 }

export function emptySocket() {
  return { method: 'WS', bodyType: 'ws', body: '', url: 'ws://', headers: [],
    messages: [{ name: 'Message 1', type: 'text', selected: true, content: '' }] }
}

function updateView(view, change) {
  if (change.item) return { ...view, total: view.total + 1, items: [...view.items.slice(-255), change.item] }
  if (change.ping) return { ...view, pings: view.pings + 1 }
  if (change.pong) return { ...view, pongs: view.pongs + 1 }
  return { ...view, ...change }
}

function Log({ view }) {
  const [pinned, setPinned] = useState(null)
  const [raw, setRaw] = useState(false)
  const { items, total } = view
  const offset = Math.max(0, total - items.length)
  const index = Math.max(0, (pinned ?? total) - offset - 1)
  const item = items[index]
  const formatted = item && !item.binary && formatEvent(item.text)
  function move(number) {
    setPinned(number)
    setRaw(false)
  }
  return <column>
    <row>
      <text>{item ? item.id + ' of ' + total + '   /   ' + item.direction + '   /   ' +
        item.bytes + ' B   /   +' + item.elapsed + ' ms' : 'No messages yet'}</text>
      {formatted && <button width={84} onClick={() => setRaw(!raw)}>{raw ? 'JSON' : 'Raw'}</button>}
      <button width={100} disabled={!index} onClick={() => move(item.id - 1)}>Earlier</button>
      <button width={100} disabled={!item || item.id === total} onClick={() => move(item.id + 1)}>Later</button>
      <button width={100} disabled={!pinned} onClick={() => move(null)}>Latest</button>
    </row>
    <text hint>{(item?.binary ? 'Binary · Base64' : 'Text') + (item?.truncated ? ' · preview truncated' : '') +
      (offset ? ' · retaining the last 256 messages' : '') +
      '    /    Pings received ' + view.pings + '    /    Pongs received ' + view.pongs}</text>
    <textarea readOnly aria-label="WebSocket history" height={124} value={(!raw && formatted) || item?.text || ''} />
  </column>
}

export default function SocketView({ request, path, note, edit, save, onText, entry, environment, timeout, trace,
  onStreamPath, streamElsewhere, onBusy, leave, collections, cycleAuth, socketCa }) {
  const active = useRef(null)
  const [view, setView] = useState(initial)
  const [serial, setSerial] = useState(0)
  const [panel, setPanel] = useState('Headers')
  const [row, setRow] = useState(0)
  const [error, setError] = useState('')
  const { messages, headers, auth, settings } = request
  const current = Math.max(0, messages.findIndex(m => m.selected))
  const item = messages[current]
  const header = headers[row] || blank
  const busy = view.state !== 'closed'
  const open = view.state === 'open'
  useLayoutEffect(() => () => {
    const job = active.current
    active.current = null
    job?.client?.dispose()
  }, [])
  useLayoutEffect(() => {
    if (!busy || !onStreamPath) return
    onStreamPath({ path, live: true })
    return () => onStreamPath(previous => previous?.path === path ? { path, live: false } : previous)
  }, [busy, onStreamPath, path])
  useLayoutEffect(() => {
    onBusy?.(busy)
    return () => onBusy?.(false)
  }, [busy, onBusy])

  function action(fn) {
    setError('')
    try { fn() } catch (e) {
      setError(e.code === 'BRU_INVALID' || e.code === 'BRU_UNSUPPORTED' ? e.message : 'WebSocket operation failed.')
    }
  }
  function connect() {
    if (active.current || streamElsewhere) return
    setView({ ...initial, state: 'connecting', status: 'Connecting' })
    setSerial(n => n + 1)
    const job = {}
    active.current = job
    try {
      job.client = connectSocket(request, { environment, variables: entry?.variables, timeout, trace, socketCa,
        update(change) {
          if (active.current !== job) return
          if (change.state === 'closed') active.current = null
          setView(view => updateView(view, change))
        }
      })
    } catch (error) {
      active.current = null
      setView(initial)
      throw error
    }
  }
  function select(index, rows = messages) {
    edit({ messages: rows.map((m, i) => ({ ...m, selected: i === index })) })
  }
  function change(patch) {
    edit({ messages: messages.map((m, i) => i === current ? { ...m, ...patch } : m) })
  }
  function changeHeader(patch) {
    edit({ headers: headers.map((h, i) => row === i ? { ...h, ...patch } : h) })
  }
  function timer(name, text) {
    if (!/^\d{0,10}$/.test(text) || Number(text) > 2147483647) return setError('Use whole milliseconds up to 2147483647.')
    setError('')
    const next = { ...settings }
    if (text === '') delete next[name]
    else next[name] = Number(text)
    edit({ settings: next })
  }
  return <column>
    <row>
      <text heading width={238}>Bruno   /   WebSocket</text>
      <text>{note}</text>
      {collections && <button width={126} disabled={busy} onClick={collections}>Collections</button>}
      {leave && <button width={112} disabled={busy} onClick={leave}>HTTP</button>}
      {path && <button width={105} onClick={save}>Save</button>}
    </row>
    <row>
      <text width={46}>URL</text>
      <input aria-label="URL" disabled={busy} value={request.url} onChange={onText(url => edit({ url }))} />
      <button width={116} disabled={!open} onClick={() => action(() => active.current.client.ping())}>Ping</button>
      <button width={142} disabled={view.state === 'closing' || (!busy && streamElsewhere)}
        onClick={() => action(busy ? () => active.current.client.close() : connect)}>
        {busy ? open ? 'Disconnect' : 'Cancel' : serial ? 'Reconnect' : 'Connect'}
      </button>
    </row>
    <row>
      <text>{error || view.status + (!open ? '' : !view.secure ? '   /   Unencrypted WS'
        : socketCa ? '   /   Custom WSS trust' : '   /   WSS')}</text>
      {['Headers', 'Auth', 'Settings'].map(name =>
        <button key={name} width={110} disabled={panel === name} onClick={() => setPanel(name)}>{name}</button>)}
    </row>
    {panel === 'Headers' ? <column>
      <row>
        <text>{'Handshake headers   /   ' + (headers.length ? row + 1 : 0) + ' of ' + headers.length}</text>
        <button width={106} disabled={!row} onClick={() => setRow(row - 1)}>Previous</button>
        <button width={84} disabled={row + 1 >= headers.length} onClick={() => setRow(row + 1)}>Next</button>
        <button width={124} disabled={busy} onClick={() => {
          setRow(headers.length)
          edit({ headers: [...headers, blank] })
        }}>Add header</button>
        <button width={146} disabled={busy || !headers.length} onClick={() => {
          edit({ headers: headers.filter((_, i) => i !== row) })
          setRow(Math.max(0, row - 1))
        }}>Remove header</button>
      </row>
      <row>
        <text width={54}>Name</text>
        <input width={226} disabled={busy || !headers.length} aria-label="Header name" value={header.name}
          onChange={onText(name => changeHeader({ name }))} />
        <text width={50}>Value</text>
        <input disabled={busy || !headers.length} aria-label="Header value" value={header.value}
          onChange={onText(value => changeHeader({ value }))} />
        <button width={103} disabled={busy || !headers.length} onClick={() => changeHeader({ enabled: !header.enabled })}>
          {header.enabled ? 'Enabled' : 'Disabled'}
        </button>
      </row>
    </column> : panel === 'Auth' ? <column>
      <row>
        <text>{request.inherit ? 'Inherited · no parent credentials' : 'Credentials are stored in plain text or as variable references.'}</text>
        <button disabled={busy} onClick={cycleAuth}>{auth?.type === 'basic' ? 'Basic' : auth ? 'Bearer' : 'No auth'}</button>
      </row>
      <row>
        {auth?.type === 'basic' ? <>
          <text width={100}>Username</text>
          <input disabled={busy} aria-label="Username" value={auth.username}
            onChange={onText(username => edit({ auth: { ...auth, username } }))} />
          <text width={100}>Password</text>
          <input disabled={busy} type="password" aria-label="Password" value={auth.password}
            onChange={onText(password => edit({ auth: { ...auth, password } }))} />
        </> : auth ? <input type="password" disabled={busy} aria-label="Bearer token" value={auth.token}
          onChange={onText(token => edit({ auth: { ...auth, token } }))} /> : <text>Choose Basic or Bearer to sign the handshake.</text>}
      </row>
    </column> : <column>
      <row>
        <text width={234}>Connection timeout (ms)</text>
        <input aria-label="Connection timeout" disabled={busy} value={String(settings?.timeout ?? '')}
          onChange={onText(text => timer('timeout', text))} />
        <text width={216}>Keepalive interval (ms)</text>
        <input aria-label="Keepalive interval" disabled={busy} value={String(settings?.keepAliveInterval ?? '')}
          onChange={onText(text => timer('keepAliveInterval', text))} />
      </row>
      <text hint>{'Blank or zero uses the ' + timeout + ' ms timeout and disables periodic pings.'}</text>
    </column>}
    <row>
      <text>{'Message   /   ' + (item ? current + 1 : 0) + ' of ' + messages.length}</text>
      <button width={125} disabled={!current} onClick={() => select(current - 1)}>Previous msg</button>
      <button width={111} disabled={current + 1 >= messages.length} onClick={() => select(current + 1)}>Next msg</button>
      <button width={118} disabled={messages.length >= 256} onClick={() => select(messages.length, [...messages,
        { name: 'Message ' + (messages.length + 1), type: 'text', content: '' }])}>New msg</button>
      <button width={127} disabled={!item} onClick={() => select(Math.max(0, current - 1),
        messages.filter((_, i) => i !== current))}>Remove msg</button>
    </row>
    <row>
      <text width={60}>Name</text>
      <input aria-label="Message name" value={item?.name || ''} disabled={!item} onChange={onText(name => change({ name }))} />
      <button width={113} disabled={!item} onClick={() => change({ type: types[(types.indexOf(item.type || 'text') + 1) % types.length] })}>
        {(item?.type || 'text').toUpperCase()}
      </button>
      <button width={164} disabled={!item || !open || !!view.paused}
        onClick={() => action(() => active.current.client.send(item))}>Send message</button>
    </row>
    <textarea aria-label="Message" disabled={!item} height={100} value={item?.content || ''}
      onChange={onText(content => change({ content }), true)} />
    <Log key={serial} view={view} />
  </column>
}
