import { useLayoutEffect, useRef, useState } from 'react'
import { checkEditorText, loadRequest, saveRequest } from './bru.js'
import { scriptedExchange } from './scripts.js'
import Scripts from './Scripts.jsx'
import Transfer from './Transfer.jsx'
import AuthFields, { authName, authHint, nextAuth } from './AuthFields.jsx'
import { revision, withInheritedAuth } from './collection.js'
import { withInheritedHeaders } from './inherited-headers.js'
import { HeaderRules } from './HeaderRules.jsx'
import { appendHistory, clearHistory, listHistory, loadHistory } from './history.js'
import Schema from './Schema.jsx'
import { isRowBody } from './bodies.js'
import { BodyEditor, BodySummary, BodyTypes } from './BodyEditor.jsx'
import { useUploadApproval } from './BodyApproval.jsx'
import Response from './Response.jsx'
import HistoryBrowser from './HistoryBrowser.jsx'
import { reconcileHistory } from './history-view.js'
import SocketView, { emptySocket } from './SocketView.jsx'
import GrpcView, { emptyGrpc } from './GrpcView.jsx'

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const emptyHeader = { name: '', value: '', enabled: true }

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
    const request = loadRequest(path, { inspect: true })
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

  function persist(result, draft) {
    try {
      appendHistory(historyPath, path, result, draft)
      return true
    } catch (error) {
      setSaving(false)
      setHistoryError(fileError(error))
      return false
    }
  }
  // The saved list can change while this editor stays mounted. Preserve
  // replies sent with saving off, even when a saved preview is deleted.
  function refresh() {
    let saved = []
    try {
      saved = loadHistory(historyPath, path)
      setHistoryError(undefined)
    } catch (error) { setHistoryError(fileError(error)) }
    const next = reconcileHistory(history, index, saved)
    setSaving(false)
    setConfirm(false)
    setHistory(next.entries)
    setIndex(index < 0 && stream ? -1 : next.index)
    setSerial(n => n + 1)
    setStatus('Saved history updated')
  }
  function clear() {
    try {
      if (!confirm) return setConfirm(listHistory(historyPath, [path]).revision)
      setConfirm(false)
      clearHistory(historyPath, [path], confirm)
      setHistory([])
      setStream(null)
      setIndex(-1)
      setStatus('History cleared for this request')
    } catch (error) {
      setSaving(false)
      setHistoryError(fileError(error))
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
      // The opt-in applies only to new sends. Earlier session results stay
      // private even after the user enables persistence.
      const completed = { ...result, recordedAt: Date.now() }
      const saved = job.save && persist(completed, draft)
      setHistory([saved ? completed : { ...completed, temporary: true }, ...history.slice(0, 4)])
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
    saving, toggle: () => { setConfirm(false); setSaving(!saving) }, clear, confirm, historyError, refresh }
}

export default function Request({ path = '', timeout = 15000, trace = false, entry, environment, drafts, runtime, onSaved, historyPath, historyChange, workspace, chooseFile, onBusy, hidden, onStreamPath, streamElsewhere, socketCa, grpc }) {
  const [browsing, setBrowsing] = useState(false)
  const [transfer, setTransfer] = useState(false)
  const [changed, setChanged] = useState(!!drafts?.has(path))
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
  const [authPanel, setAuthPanel] = useState(!entry && !!document.request?.inherit)
  const [rules, setRules] = useState(false)
  const [builder, setBuilder] = useState(false)
  const [vars, setVars] = useState(false)
  const [bodyPanel, setBodyPanel] = useState('')
  const { approveUpload, prompt } = useUploadApproval()
  function setDocument(next) {
    if (next.note !== 'Saved' && document.authDrafts && !next.authDrafts) next.authDrafts = document.authDrafts
    if (drafts) {
      if (next.note === 'Saved') drafts.delete(path)
      else drafts.set(path, next)
    }
    updateDocument(next)
  }
  const [selected, setSelected] = useState(0)
  const transport = useTransport(timeout, trace, document.request && !trace && path ? historyPath : '', path, hidden)
  const seen = useRef(historyChange)
  useLayoutEffect(() => {
    if (seen.current !== historyChange && historyChange?.paths.includes(path)) transport.refresh()
    seen.current = historyChange
  }, [historyChange])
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
  if (browsing) return <HistoryBrowser file={historyPath}
    requests={[{ path, relative: process.getBuiltinModule('node:path').basename(path) }]}
    onChange={transport.refresh} back={() => setBrowsing(false)} />
  if (prompt) return prompt
  if (transfer) return <Transfer workspace={workspace} dirty={changed} back={() => setTransfer(false)} />
  if (!request) return <text>{note}</text>
  const { method, headers, bodyType, auth } = request
  const graphql = bodyType === 'graphql'
  const needsCollection = !entry && request.inherit && bodyType !== 'grpc' && bodyType !== 'ws'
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
      const saved = saveRequest(path, request, { inspect: true })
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
    // Inactive modes only belong to this editor draft. Saving writes the
    // selected mode and drops the rest, including their private fields.
    const authDrafts = { ...document.authDrafts }
    if (auth) authDrafts[auth.type] = auth
    const next = nextAuth(request, entry)
    if (next.auth && authDrafts[next.auth.type]) next.auth = authDrafts[next.auth.type]
    setChanged(true)
    setDocument({ request: { ...request, ...next }, authDrafts, note: path ? 'Unsaved changes' : 'Scratch request' })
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
  if (rules) return <HeaderRules request={request} entry={entry} edit={edit} close={() => setRules(false)} trace={trace} />
  if (builder) return <Schema key={environment?.path || ''} request={withInheritedHeaders(withInheritedAuth(request, entry), entry)} environment={environment} variables={entry?.variables}
    timeout={timeout} trace={trace} close={() => setBuilder(false)}
    apply={patch => { edit(patch); setVars(false); setBuilder(false) }} />
  return (
    <column>
      <row>
        <text heading width={215}>{graphql ? 'Bruno   /   GraphQL' : 'Bruno   /   HTTP'}</text>
        <text>{note}</text>
        {!path && <button width={90} disabled={busy} onClick={() => switchMode('grpc')}>gRPC</button>}
        {!path && <button width={128} disabled={busy} onClick={() => switchMode('ws')}>WebSocket</button>}
        {!!historyPath && !entry && <button width={96} disabled={busy} onClick={() => setBrowsing(true)}>History</button>}
        {workspace && <button width={132} disabled={busy} onClick={() => setTransfer(true)}>Collections</button>}
        <button width={130} disabled={busy} onClick={() => setRules(true)}>Header rules</button>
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
        <button width={105} disabled={!busy && (needsCollection || streamElsewhere)} onClick={busy ? transport.cancel : send}>
          {busy ? 'Cancel' : 'Send'}
        </button>
      </row>
      {authPanel ? <column>
        <row>
          <text>{needsCollection ? 'Open the collection or choose local authentication to send.' : authHint(request, entry)}</text>
          <button width={130} onClick={() => setAuthPanel(false)}>Headers</button>
          <button width={105} disabled={busy} onClick={cycleAuth}>{authName(request)}</button>
        </row>
        <AuthFields request={request} edit={edit} onText={onText} disabled={busy} />
      </column> : <column>
      <row>
        <text>Request headers   /   {headers.length ? selected + 1 : 0} of {headers.length}</text>
        <button width={117} onClick={() => setAuthPanel(true)}>{auth || request.inherit ? 'Auth · ' + authName(request) : 'Auth'}</button>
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
          <button width={124} disabled={busy || needsCollection} onClick={() => setBuilder(true)}>Schema</button>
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
