import { useLayoutEffect, useRef, useState } from 'react'
import { replyPage, rpc } from './grpc.js'

const blank = { name: '', value: '', enabled: true }
const idle = { status: 'Ready', sent: 0, count: 0, replies: [], kind: '', busy: false }
const fresh = number => ({ name: 'Message ' + number, content: '{}' })
export function emptyGrpc() {
  return { method: 'GRPC', bodyType: 'grpc', body: '', url: '', headers: [], grpcMethod: '',
    methodType: '', protoPath: '', messages: [fresh(1)] }
}
function updateView(previous, event, list) {
  const next = { ...previous }
  switch (event.type) {
    case 'ready':
      next.kind = event.kind
      next.transport = event.secure ? event.customCA ? 'TLS · Custom CA' : 'TLS' : 'Plaintext'
      next.status = 'Calling'
      break
    case 'sent':
      next.sent++
      next.status = 'Sent'
      next.writable = ['bidi-streaming', 'client-streaming'].includes(next.kind)
      break
    case 'invalid':
      next.writable = true
      next.status = event.message
      break
    case 'finished':
      next.status = 'Waiting for server'
      next.writable = false
      break
    case 'headers': next.headers = event.metadata; break
    case 'message':
      next.count++
      next.replies = [...next.replies.slice(-63), event.body]
      for (let units = next.replies.reduce((n, text) => n + text.length, 0);
        units > 4 * 1024 * 1024 && next.replies.length > 1;) units -= next.replies.shift().length
      break
    case 'end':
      next.busy = false
      next.writable = false
      next.trailers = event.trailers
      next.status = event.code === undefined ? event.message : event.code === 0 && list ? 'Methods loaded'
        : 'gRPC ' + event.code + ' · ' + event.status + (event.message ? ' · ' + event.message : '')
      break
  }
  return next
}

export default function GrpcView({ request, path, note, edit, save, onText, entry, environment, timeout, trace,
  onStreamPath, streamElsewhere, onBusy, leave, collections, cycleAuth, options }) {
  const [panel, setPanel] = useState('Schema')
  // A file can name a schema, but only a launch option or an explicit
  // choice in this collection can grant access to it.
  const sessions = options?.sessions
  const saved = sessions?.get(path)
  const [schema, setSchema] = useState(saved?.schema ?? options?.schema ?? '')
  const [imports, setImports] = useState(saved?.imports ?? options?.imports ?? '')
  const [reflection, setReflection] = useState(saved?.reflection ?? (!request.protoPath && !schema))
  const [view, setView] = useState(idle)
  const [methods, setMethods] = useState([])
  const [filter, setFilter] = useState('')
  const [slot, setSlot] = useState(0)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState(request.messages[saved?.current] ? saved.current : 0)
  useLayoutEffect(() => {
    sessions?.set(path, { schema, imports, reflection, current })
  }, [sessions, path, schema, imports, reflection, current])
  const [row, setRow] = useState(0)
  const [index, setIndex] = useState(-1)
  const [reading, setReading] = useState(null)
  const [metadata, setMetadata] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const active = useRef(null)
  const mounted = useRef(true)
  const { messages, headers, auth } = request
  const selected = messages[current]
  const header = headers[row] || blank
  const matches = methods.filter(m => m.path.toLowerCase().includes(filter.trim().toLowerCase()))
  const match = matches[slot]
  const blocked = view.busy || choosing
  const offset = view.count - view.replies.length
  const visible = index < 0 ? view.count - 1 : Math.max(offset, index)
  const response = metadata ? JSON.stringify({ headers: view.headers || {}, trailers: view.trailers || {} }, null, 2)
    : view.replies[visible - offset] || ''
  const selectedPage = metadata ? 'metadata' : visible
  const { text, page, pages } = replyPage(response, reading?.id === selectedPage ? reading.page : 0)
  useLayoutEffect(() => () => {
    mounted.current = false
    const job = active.current
    active.current = null
    job?.rpc?.dispose()
  }, [])
  useLayoutEffect(() => {
    if (!view.busy || !onStreamPath) return
    onStreamPath({ path, live: true })
    return () => onStreamPath(previous => previous?.path === path ? { path, live: false } : previous)
  }, [view.busy, path, onStreamPath])
  useLayoutEffect(() => {
    onBusy?.(blocked)
    return () => onBusy?.(false)
  }, [onBusy, blocked])

  function report(err) {
    setError(['BRU_INVALID', 'BRU_UNSUPPORTED'].includes(err?.code) ? err.message : 'Could not run gRPC request.')
  }
  function resetMethods() {
    setMethods([])
    setFilter('')
    setSlot(0)
    setError('')
  }
  useLayoutEffect(() => {
    if (reflection) resetMethods()
  }, [environment, reflection])
  async function choose(folder) {
    setChoosing(true)
    try {
      const path = await (folder ? options.chooseFolder : options.chooseFile)({
        title: folder ? 'Choose protobuf import directory' : 'Open protobuf schema'
      })
      if (!mounted.current || !path) return
      if (!folder && !path.endsWith('.proto')) return setError('Choose a .proto file.')
      resetMethods()
      if (folder) setImports(path)
      else { setSchema(path); setReflection(false) }
    } catch { if (mounted.current) setError('Could not open the chooser.') }
    finally { if (mounted.current) setChoosing(false) }
  }
  function start(list) {
    if (active.current || blocked || streamElsewhere) return
    if (!reflection && !schema) return setError('Choose the saved .proto file or use server reflection.')
    if (list) resetMethods()
    setError('')
    setIndex(-1)
    setReading(null)
    setMetadata(false)
    const job = {}
    active.current = job
    setView({ ...idle, busy: true, status: list ? 'Discovering methods' : 'Calling' })
    try {
      job.rpc = rpc(request, { list, environment, variables: entry?.variables, trace, timeout, message: current,
        schema: reflection ? '' : schema, imports: reflection ? '' : imports, ca: options?.ca,
        update(event) {
          if (active.current !== job) return
          if (event.type === 'methods') {
            setMethods(event.items)
            setSlot(Math.max(0, event.items.findIndex(m => m.path === request.grpcMethod)))
          }
          if (event.type === 'end') active.current = null
          if (['invalid', 'end', 'sent'].includes(event.type)) setError('')
          setView(previous => updateView(previous, event, list))
        }
      })
    } catch (err) { active.current = null; setView(idle); report(err) }
  }
  function push(close) {
    if (!active.current || !view.writable) return
    try {
      setError('')
      if (close) active.current.rpc.finish()
      else active.current.rpc.send(selected?.content || '{}')
      setView(previous => ({ ...previous, writable: false }))
    } catch (err) { report(err) }
  }
  function change(patch) {
    edit({ messages: messages.map((m, i) => current === i ? { ...m, ...patch } : m) })
  }
  function field(patch) {
    edit({ headers: headers.map((h, i) => row === i ? { ...h, ...patch } : h) })
  }
  return <column>
    <row>
      <text heading width={205}>Bruno   /   gRPC</text>
      <text>{note}</text>
      {leave && <button width={92} disabled={blocked} onClick={leave}>HTTP</button>}
      {collections && <button width={126} disabled={blocked} onClick={collections}>Collections</button>}
      {path && <button width={104} disabled={blocked} onClick={save}>Save</button>}
    </row>
    <row>
      <text width={86}>Server</text>
      <input aria-label="Server" value={request.url} disabled={blocked}
        onChange={onText(url => { edit({ url }); resetMethods() })} />
      <button width={126} disabled={blocked || streamElsewhere} onClick={() => start(true)}>Discover</button>
      <button width={116} disabled={choosing || (!view.busy && streamElsewhere)}
        onClick={() => view.busy ? active.current?.rpc.cancel() : start(false)}>{view.busy ? 'Cancel' : 'Invoke'}</button>
    </row>
    <row>
      <text width={86}>Method</text>
      <input aria-label="Method" value={request.grpcMethod} disabled={blocked}
        onChange={onText(grpcMethod => edit({ grpcMethod, methodType: '' }))} />
      {['Schema', 'Metadata', 'Auth'].map(name =>
        <button key={name} width={106} disabled={panel === name} onClick={() => setPanel(name)}>{name}</button>)}
    </row>
    {panel === 'Schema' ? <column>
      <row>
        <text hint>{reflection ? 'Server reflection · Uses request metadata' :
          schema ? 'Proto · ' + schema + (imports ? ' · Imports ' + imports : '') : 'Choose schema · ' + request.protoPath}</text>
        <button width={120} disabled={blocked || reflection} onClick={() => { resetMethods(); setReflection(true) }}>Reflection</button>
        <button width={118} disabled={blocked || !options?.chooseFile} onClick={() => choose(false)}>Open proto</button>
        <button width={134} disabled={blocked || !options?.chooseFolder} onClick={() => choose(true)}>Import path</button>
      </row>
      <row>
        <input aria-label="Find method" value={filter} disabled={blocked} onChange={onText(value => { setFilter(value); setSlot(0) })} />
        <text width={335}>{match ? (slot + 1) + '/' + matches.length + ' · ' + match.path : methods.length ? 'No matching method' : 'Discover methods to search'}</text>
        <button width={86} disabled={!match || matches.length < 2} onClick={() => setSlot((slot + 1) % matches.length)}>Next</button>
        <button width={118} disabled={blocked || !match}
          onClick={() => edit({ grpcMethod: match.path, methodType: match.kind })}>Use method</button>
        <button width={112} disabled={blocked || !match || messages.length >= 256}
          onClick={() => { setCurrent(messages.length); edit({ messages: [...messages, { ...fresh(messages.length + 1), content: match.template }] }) }}>Template</button>
      </row>
    </column> : panel === 'Metadata' ? <column>
      <row>
        <text>{'Metadata   /   ' + (headers.length ? row + 1 : 0) + ' of ' + headers.length}</text>
        <button width={106} disabled={!row} onClick={() => setRow(row - 1)}>Previous</button>
        <button width={84} disabled={row + 1 >= headers.length} onClick={() => setRow(row + 1)}>Next</button>
        <button width={126} disabled={blocked} onClick={() => { setRow(headers.length); edit({ headers: [...headers, blank] }) }}>Add field</button>
        <button width={136} disabled={blocked || !headers.length} onClick={() => {
          edit({ headers: headers.filter((_, i) => i !== row) })
          setRow(Math.max(0, row - 1))
        }}>Remove field</button>
      </row>
      <row>
        <input disabled={blocked || !headers.length} aria-label="Metadata name" value={header.name} onChange={onText(name => field({ name }))} />
        <input disabled={blocked || !headers.length} aria-label="Metadata value" value={header.value} onChange={onText(value => field({ value }))} />
        <button disabled={blocked || !headers.length} onClick={() => field({ enabled: !header.enabled })}>
          {header.enabled ? 'Enabled' : 'Disabled'}
        </button>
      </row>
    </column> : <column>
      <row>
        <text>{request.inherit ? 'Inherited · no parent credentials' : 'Credentials are stored in plain text or as variable references.'}</text>
        <button disabled={blocked} onClick={cycleAuth}>{auth?.type === 'basic' ? 'Basic' : auth ? 'Bearer' : 'No auth'}</button>
      </row>
      {auth?.type === 'basic' ? <row>
        <input disabled={blocked} aria-label="Username" value={auth.username} onChange={onText(username => edit({ auth: { ...auth, username } }))} />
        <input disabled={blocked} type="password" aria-label="Password" value={auth.password}
          onChange={onText(password => edit({ auth: { ...auth, password } }))} />
      </row> : auth ? <input type="password" disabled={blocked} aria-label="Bearer token" value={auth.token}
        onChange={onText(token => edit({ auth: { ...auth, token } }))} /> : <text hint>Uses enabled metadata fields only.</text>}
    </column>}
    <row>
      <text>{'Message   /   ' + (selected ? current + 1 : 0) + ' of ' + messages.length}</text>
      <button width={136} disabled={!current} onClick={() => setCurrent(current - 1)}>Previous msg</button>
      <button width={110} disabled={current + 1 >= messages.length} onClick={() => setCurrent(current + 1)}>Next msg</button>
      <button width={112} disabled={messages.length >= 256} onClick={() => {
        setCurrent(messages.length)
        edit({ messages: [...messages, fresh(messages.length + 1)] })
      }}>New msg</button>
      <button width={126} disabled={!selected || messages.length < 2} onClick={() => {
        setCurrent(Math.max(0, current - 1))
        edit({ messages: messages.filter((_, i) => i !== current) })
      }}>Remove msg</button>
    </row>
    <row>
      <input aria-label="Message name" disabled={!selected} value={selected?.name || ''}
        onChange={onText(name => change({ name }))} />
      <text width={190}>{view.kind || request.methodType || 'Auto'}</text>
      <button width={132} disabled={!view.writable} onClick={() => push(false)}>Send next</button>
      <button width={116} disabled={!view.writable} onClick={() => push(true)}>Finish</button>
    </row>
    <textarea aria-label="Message" disabled={!selected} value={selected?.content || ''} height={105}
      onChange={onText(content => change({ content }), true)} />
    <text>{error || view.status + (view.transport ? '   /   ' + view.transport : '')}</text>
    <row>
      <text>{'Sent ' + view.sent + '   /   Reply ' + (visible + 1) + ' of ' + view.count}</text>
      {pages > 1 && <button width={144} onClick={() => {
        if (!metadata) setIndex(visible)
        setReading({ id: selectedPage, page: (page + 1) % pages })
      }}>{'Page ' + (page + 1) + '/' + pages + '  ›'}</button>}
      <button width={124} onClick={() => setMetadata(!metadata)}>{metadata ? 'Responses' : 'Details'}</button>
      <button width={96} disabled={metadata || visible <= offset} onClick={() => setIndex(visible - 1)}>Earlier</button>
      <button width={96} disabled={metadata || visible + 1 >= view.count} onClick={() => setIndex(visible + 1)}>Later</button>
      <button width={96} disabled={metadata || index < 0} onClick={() => setIndex(-1)}>Latest</button>
    </row>
    <textarea readOnly aria-label="gRPC reply" height={132} value={text} />
  </column>
}
