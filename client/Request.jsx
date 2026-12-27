import { useLayoutEffect, useRef, useState } from 'react'
import Headers from './upstream/packages/bruno-app/src/components/ResponsePane/Timeline/TimelineItem/Common/Headers/index.js'
import { checkEditorText, loadRequest, saveRequest } from './bru.js'
import { scriptedExchange } from './scripts.js'
import Scripts from './Scripts.jsx'
import Transfer from './Transfer.jsx'
import { displayText } from './http.js'
import { revision } from './collection.js'
import { appendHistory, loadHistory, saveHistory } from './history.js'
import Schema from './Schema.jsx'
import { isRowBody } from './bodies.js'
import { BodyEditor, BodySummary, BodyTypes } from './BodyEditor.jsx'
import { useUploadApproval } from './BodyApproval.jsx'
import EventStream from './EventStream.jsx'
import SocketView, { emptySocket } from './SocketView.jsx'
import GrpcView, { emptyGrpc } from './GrpcView.jsx'

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const emptyHeader = { name: '', value: '', enabled: true }
const pageSize = 4

export function fileError(error) {
  // Never surface raw filesystem errors, URLs or stack traces.
  return ['BRU_IO', 'BRU_INVALID', 'BRU_UNSUPPORTED', 'BRU_CONFLICT'].includes(error?.code)
    ? error.message : 'Could not open or update this request.'
}

function initial(path, entry) {
  if (!path) return {
    request: { method: 'GET', url: '', headers: [], bodyType: 'none', body: '' },
    note: 'Scratch request'
  }
  try {
    if (entry?.blockedReason) return { note: entry.blockedReason }
    const request = loadRequest(path, { collection: !!entry })
    if (entry && revision(request._source) !== entry.revision) {
      return { note: 'Request changed on disk. Reopen the collection.' }
    }
    return { request, note: 'Loaded' }
  } catch (error) {
    return { note: fileError(error) }
  }
}

// Only the active operation may publish a result. Invalidate it before
// aborting so a cancelled reader cannot replace a subsequent response.
function useTransport(timeout, trace, historyPath, path, hidden) {
  const active = useRef(null)
  const [status, setStatus] = useState('Ready')
  const [initial] = useState(() => {
    try { return { entries: historyPath ? loadHistory(historyPath, path) : [] } }
    catch (error) { return { entries: [], error: fileError(error) } }
  })
  const [history, setHistory] = useState(initial.entries)
  const [stream, setStream] = useState(null)
  const [serial, setSerial] = useState(0)
  const [index, setIndex] = useState(initial.entries.length ? 0 : -1)
  const [historyError, setHistoryError] = useState(initial.error)
  const [saving, setSaving] = useState(false)
  const [confirm, setConfirm] = useState(false)
  useLayoutEffect(() => {
    if (hidden) {
      if (active.current) active.current.save = false
      setSaving(false)
      setConfirm(false)
    }
  }, [hidden])

  function persist(result) {
    try {
      if (result) appendHistory(historyPath, path, result)
      else saveHistory(historyPath, path, [])
      return true
    } catch (error) {
      setSaving(false)
      setHistoryError(fileError(error))
      return false
    }
  }
  function clear() {
    if (!confirm) return setConfirm(true)
    setConfirm(false)
    if (persist()) {
      setHistory([])
      setStream(null)
      setIndex(-1)
      setStatus('History cleared for this request')
    }
  }

  function stop(message) {
    const job = active.current
    if (!job) return
    active.current = null
    clearTimeout(job.timer)
    job.controller.abort()
    if (message) {
      setStream(last => last && { ...last, elapsed: Math.max(0, Date.now() - last.started) })
      setStatus(message)
    }
  }
  useLayoutEffect(() => () => stop(), [])

  async function send(draft, options) {
    if (active.current) {
      if (!stream) return
      stop()
    }
    setSerial(n => n + 1)
    setStream(null)
    setConfirm(false)
    setIndex(-1)
    const job = { controller: new AbortController(), save: saving }
    active.current = job
    setStatus('Sending')
    job.timer = setTimeout(() => {
      if (active.current === job) stop('Timed out')
    }, timeout)
    try {
      const result = await scriptedExchange(draft, { ...options, signal: job.controller.signal, trace,
        onStream(preview) {
          if (active.current !== job) return
          job.started ??= Date.now() - preview.elapsed
          setStream({ ...preview, checks: [], started: job.started })
        }
      })
      if (active.current !== job) return
      setStream(null)
      const next = [result, ...history.slice(0, 4)]
      setHistory(next)
      // The opt-in applies only to new sends. Earlier session results stay
      // private even after the user enables persistence.
      if (job.save) persist(result)
      setIndex(0)
      setStatus('Ready')
    } catch (error) {
      if (active.current === job) setStatus(['BRU_INVALID', 'BRU_UNSUPPORTED', 'BRU_IO'].includes(error?.code)
        ? fileError(error) : 'Network error')
    } finally {
      clearTimeout(job.timer)
      if (active.current === job) active.current = null
    }
  }
  return { send, cancel: () => stop('Cancelled'), status, history, index, setIndex, stream, serial,
    saving, toggle: () => { setConfirm(false); setSaving(!saving) }, clear, confirm, historyError }
}

function Response({ transport, hidden }) {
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

export default function Request({ path = '', timeout = 15000, trace = false, entry, environment, drafts, runtime, onSaved, historyPath, workspace, chooseFile, onBusy, hidden, onStreamPath, streamElsewhere, socketCa, grpc }) {
  const [transfer, setTransfer] = useState(false)
  const [changed, setChanged] = useState(false)
  const [document, updateDocument] = useState(() => drafts?.get(path) || initial(path, entry))
  const scratch = useRef({})
  function switchMode(mode) {
    const type = document.request.bodyType
    scratch.current[['ws', 'grpc'].includes(type) ? type : 'http'] = document
    updateDocument(scratch.current[mode] || { request: mode === 'grpc' ? emptyGrpc() : emptySocket(), note: 'Scratch request' })
  }
  const [localRuntime] = useState(() => new Map())
  const [scripts, setScripts] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [authPanel, setAuthPanel] = useState(false)
  const [builder, setBuilder] = useState(false)
  const [vars, setVars] = useState(false)
  const [bodyPanel, setBodyPanel] = useState('')
  const { approveUpload, prompt } = useUploadApproval()
  function setDocument(next) {
    if (drafts) {
      if (next.note === 'Saved') drafts.delete(path)
      else drafts.set(path, next)
    }
    updateDocument(next)
  }
  const [selected, setSelected] = useState(0)
  const transport = useTransport(timeout, trace, document.request && !trace && path ? historyPath : '', path, hidden)
  useLayoutEffect(() => { if (hidden) setEnabled(false) }, [hidden])
  useLayoutEffect(() => {
    if (onBusy) onBusy(transport.status === 'Sending')
    return () => { if (onBusy) onBusy(false) }
  }, [onBusy, transport.status])
  const live = !!transport.stream && transport.status === 'Sending'
  useLayoutEffect(() => {
    if (live && onStreamPath) {
      onStreamPath({ path, live: true })
      return () => onStreamPath(previous => previous?.path === path ? { path, live: false } : previous)
    }
  }, [live, path, onStreamPath])
  const { request, note } = document
  if (prompt) return prompt
  if (transfer) return <Transfer workspace={workspace} dirty={changed} back={() => setTransfer(false)} />
  if (!request) return <text>{note}</text>
  const { method, headers, bodyType, auth } = request
  const graphql = bodyType === 'graphql'
  const rows = isRowBody(bodyType)
  const documentType = bodyType === 'xml' || bodyType === 'sparql'
  const header = headers[selected] || emptyHeader
  const busy = transport.status === 'Sending'
  function send() {
    // A new exchange must earn retention by receiving event-stream
    // headers. Navigating away during upload approval or before headers
    // cancels the exchange just like any other HTTP request.
    onStreamPath?.(previous => previous?.path === path ? null : previous)
    transport.send(request, { entry, environment, enabled, runtime: runtime || localRuntime, approveUpload })
  }
  const responseKey = transport.serial + '/' + (transport.index < 0 ? '0' :
    (transport.stream ? 'history-' : '') + transport.index)

  function edit(patch) {
    setChanged(true)
    setDocument({ request: { ...request, ...patch }, note: path ? 'Unsaved changes' : 'Scratch request' })
  }
  function onText(apply, multiline = false) {
    return event => {
      const value = event.target.value
      try {
        checkEditorText(value, multiline)
      } catch (error) {
        // Retain the previous controlled value when the native edit is invalid.
        setDocument({ request, note: fileError(error) })
        return
      }
      apply(value)
    }
  }
  function changeHeader(patch) {
    const next = headers.slice()
    next[selected] = { ...header, ...patch }
    edit({ headers: next })
  }
  function add() {
    setSelected(headers.length)
    edit({ headers: [...headers, emptyHeader] })
  }
  function remove() {
    setSelected(Math.max(0, selected - 1))
    edit({ headers: headers.filter((_, index) => index !== selected) })
  }
  function save() {
    try {
      const saved = saveRequest(path, request, { collection: !!entry })
      setDocument({ request: saved, note: 'Saved' })
      setChanged(false)
      if (onSaved) onSaved(revision(saved._source), ['graphql', 'ws', 'grpc'].includes(saved.bodyType) ? saved.bodyType : 'http')
    } catch (error) {
      setDocument({ request, note: fileError(error) })
    }
  }
  function changeBody(value) {
    edit({ body: value, bodyType: value && bodyType === 'none' ? 'text' : bodyType })
  }
  function cycleBody() {
    if (graphql && request.graphqlVariables) {
      setDocument({ request, note: 'Clear variables before changing the body type.' })
      setVars(true)
      return
    }
    setVars(false)
    // Keep a nonempty body visible until the user explicitly clears it.
    const next = graphql ? (request.body ? 'text' : 'none')
      : bodyType === 'json' ? 'text' : bodyType === 'text' && !request.body ? 'none' : 'json'
    edit({ bodyType: next })
  }
  function cycleAuth() {
    if (!auth) edit({ auth: { type: 'basic', username: '', password: '' }, inherit: false })
    else if (auth.type === 'basic') edit({ auth: { type: 'bearer', token: '' } })
    else edit({ auth: undefined })
  }

  if (bodyType === 'ws') return <SocketView request={request} path={path} note={note}
    onText={onText} edit={edit} save={save} entry={entry} environment={environment} timeout={timeout}
    trace={trace} socketCa={socketCa} cycleAuth={cycleAuth} onStreamPath={onStreamPath} streamElsewhere={streamElsewhere}
    onBusy={onBusy} leave={!path && (() => switchMode('http'))} collections={workspace && (() => setTransfer(true))} />
  if (bodyType === 'grpc') return <GrpcView request={request} path={path} note={note}
    onText={onText} edit={edit} save={save} entry={entry} environment={environment} timeout={timeout}
    trace={trace} options={grpc} cycleAuth={cycleAuth} onStreamPath={onStreamPath} streamElsewhere={streamElsewhere}
    onBusy={onBusy} leave={!path && (() => switchMode('http'))} collections={workspace && (() => setTransfer(true))} />
  if (bodyPanel === 'types') return <BodyTypes request={request} close={() => setBodyPanel('')}
    apply={patch => { edit(patch); setVars(false); setBodyPanel(isRowBody(patch.bodyType) ? 'rows' : '') }} />
  if (bodyPanel === 'rows') return <BodyEditor request={request} edit={edit}
    chooseFile={chooseFile || workspace?.chooseFile} close={() => setBodyPanel('')} />
  if (scripts) return <Scripts request={request} entry={entry} onText={onText} edit={edit}
    enabled={enabled} toggle={() => setEnabled(!enabled)} back={() => setScripts(false)} />
  if (builder) return <Schema key={environment?.path || ''} request={request} environment={environment} variables={entry?.variables}
    timeout={timeout} trace={trace} close={() => setBuilder(false)}
    apply={patch => { edit(patch); setVars(false); setBuilder(false) }} />
  return (
    <column>
      <row>
        <text heading width={215}>{graphql ? 'Bruno   /   GraphQL' : 'Bruno   /   HTTP'}</text>
        <text>{note}</text>
        {!path && <button width={90} disabled={busy} onClick={() => switchMode('grpc')}>gRPC</button>}
        {!path && <button width={128} disabled={busy} onClick={() => switchMode('ws')}>WebSocket</button>}
        {workspace && <button width={132} disabled={busy} onClick={() => setTransfer(true)}>Collections</button>}
        <button width={110} disabled={busy} onClick={() => setScripts(true)}>Scripts</button>
        {path && <button width={104} onClick={save}>Save</button>}
      </row>
      <row>
        <button width={106} disabled={graphql} onClick={() => edit({
          method: methods[(methods.indexOf(method) + 1) % methods.length]
        })}>{method}</button>
        <text width={42}>URL</text>
        <input aria-label="URL" value={request.url} onChange={onText(url => edit({ url }))} />
        {live && <button width={105} onClick={send}>Resend</button>}
        <button width={105} disabled={!busy && streamElsewhere} onClick={busy ? transport.cancel : send}>
          {busy ? 'Cancel' : 'Send'}
        </button>
      </row>
      {authPanel ? <column>
        <row>
          <text>Authentication   /   saved as plain text or variable references</text>
          <button width={130} onClick={() => setAuthPanel(false)}>Headers</button>
          <button width={105} onClick={cycleAuth}>{auth?.type === 'basic' ? 'Basic' :
            auth ? 'Bearer' : request.inherit ? 'Inherit' : 'No auth'}</button>
        </row>
        <row>
          {auth?.type === 'basic' ? <>
            <text width={90}>Username</text>
            <input aria-label="Username" value={auth.username} onChange={onText(username => edit({ auth: { ...auth, username } }))} />
            <text width={90}>Password</text>
            <input type="password" aria-label="Password" value={auth.password} onChange={onText(password => edit({ auth: { ...auth, password } }))} />
          </> : auth ? <>
            <text width={90}>Token</text>
            <input type="password" aria-label="Bearer token" value={auth.token} onChange={onText(token => edit({ auth: { ...auth, token } }))} />
          </> : <text>Choose Basic or Bearer to set the Authorization header.</text>}
        </row>
      </column> : <column>
      <row>
        <text>Request headers   /   {headers.length ? selected + 1 : 0} of {headers.length}</text>
        <button width={117} onClick={() => setAuthPanel(true)}>{auth?.type === 'basic' ? 'Auth · Basic' : auth ? 'Auth · Bearer' : 'Auth'}</button>
        <button width={106} disabled={!selected} onClick={() => setSelected(selected - 1)}>Previous</button>
        <button width={82} disabled={selected + 1 >= headers.length} onClick={() => setSelected(selected + 1)}>Next</button>
        <button width={78} onClick={add}>Add</button>
        <button width={98} disabled={!headers.length} onClick={remove}>Remove</button>
      </row>
      <row>
        <text width={50}>Name</text>
        <input width={230} aria-label="Header name" value={header.name}
          onChange={onText(name => changeHeader({ name }))} />
        <text width={50}>Value</text>
        <input aria-label="Header value" value={header.value}
          onChange={onText(value => changeHeader({ value }))} />
        <button width={105} disabled={!headers.length} onClick={() => changeHeader({ enabled: !header.enabled })}>
          {header.enabled ? 'Enabled' : 'Disabled'}
        </button>
      </row>
      </column>}
      <row>
        <text>{graphql ? vars ? 'GraphQL variables   /   JSON' : 'GraphQL operation'
          : documentType ? 'Request body   /   ' + bodyType.toUpperCase() : 'Request body'}</text>
        <button width={124} disabled={busy} onClick={() => setBodyPanel('types')}>Body types</button>
        {rows ? <button width={130} disabled={busy} onClick={() => setBodyPanel('rows')}>Edit body</button>
          : graphql ? <>
          <button width={124} disabled={busy} onClick={() => setBuilder(true)}>Schema</button>
          <button width={124} onClick={() => setVars(!vars)}>{vars ? 'Query' : 'Variables'}</button>
        </> : <button width={124} onClick={() => {
          setVars(false)
          edit({ method: 'POST', bodyType: 'graphql', graphqlVariables: '' })
        }}>GraphQL</button>}
        {!rows && !documentType && <button width={130} onClick={cycleBody}>
          {graphql ? 'Exit GraphQL' : bodyType === 'none' ? 'No body' : bodyType === 'json' ? 'JSON' : 'Text'}
        </button>}
      </row>
      {rows ? <BodySummary request={request} /> : graphql && vars
        ? <textarea key="variables" aria-label="GraphQL variables" height={96} value={request.graphqlVariables}
          onChange={onText(graphqlVariables => edit({ graphqlVariables }), true)} />
        : <textarea key="body" aria-label="Body" height={96} value={request.body} onChange={onText(changeBody, true)} />}
      {!!historyPath && <row>
        <text hint>{transport.historyError || (transport.saving
          ? 'Saving response previews in plain text for this request.'
          : 'Response bodies may contain secrets. Disk saves are off.')}</text>
        <button width={166} disabled={busy || !!transport.historyError} onClick={transport.toggle}>
          {transport.saving ? 'Stop saving' : 'Save new replies'}
        </button>
        <button width={136} disabled={busy || !transport.history.length || !!transport.historyError} onClick={transport.clear}>
          {transport.confirm ? 'Confirm clear' : 'Clear history'}
        </button>
      </row>}
      <Response key={responseKey} transport={transport} hidden={hidden} />
    </column>
  )
}
