import { useState } from 'react'
import { loadCollection } from './collection.js'
import { loadEnvironment, saveEnvironment } from './environment.js'
import { checkEditorText } from './bru.js'
import Request, { fileError } from './Request'
import Runner from './Runner.jsx'
import Transfer from './Transfer.jsx'
import HistoryBrowser from './HistoryBrowser.jsx'
import ScopeEditor from './ScopeEditor.jsx'
import { blockedDrafts } from './scope-editor.js'

const pageSize = 7

function open(directory, preferred) {
  try {
    const collection = loadCollection(directory)
    const current = preferred && collection.environments.find(item => item.name === preferred)
    if (preferred && !current) return { error: 'The selected environment does not exist in this collection.' }
    return { collection, environment: current ? loadEnvironment(current.path) : null }
  } catch (error) {
    return { error: fileError(error) }
  }
}

function shorten(text, width) {
  const chars = Array.from(text)
  return chars.length > width ? chars.slice(0, width - 1).join('') + '…' : text
}

function Variables({ environment, onClose, onSave }) {
  const [rows, setRows] = useState(environment.variables)
  const [index, setIndex] = useState(0)
  const [note, setNote] = useState('Changes take effect after Save environment.')
  const row = rows[index]
  function update(change) {
    if (!row || row.secret) return
    const next = rows.slice()
    next[index] = { ...row, ...change }
    try {
      checkEditorText(next[index].name)
      checkEditorText(next[index].value, true)
      setRows(next)
      setNote('Unsaved environment changes')
    } catch (error) { setNote(fileError(error)) }
  }
  function remove() {
    setRows(rows.filter((_, i) => i !== index))
    setIndex(Math.max(0, index - 1))
    setNote('Unsaved environment changes')
  }
  function add() {
    setIndex(rows.length)
    setRows([...rows, { name: '', value: '', enabled: true, secret: false }])
    setNote('Unsaved environment changes')
  }
  function save() {
    try {
      onSave(saveEnvironment(environment.path, { ...environment, variables: rows }))
    } catch (error) { setNote(fileError(error)) }
  }
  return <column>
    <text heading>Environment   /   {shorten(environment.name, 64)}</text>
    <text>{note}</text>
    <row>
      <text>Variable   /   {row ? index + 1 : 0} of {rows.length}</text>
      <button width={110} disabled={!index} onClick={() => setIndex(index - 1)}>Previous</button>
      <button width={90} disabled={index + 1 >= rows.length} onClick={() => setIndex(index + 1)}>Next</button>
      <button width={100} onClick={add}>Add</button>
      <button width={100} disabled={!row || row.secret} onClick={remove}>Remove</button>
    </row>
    {row && <column>
      <text>Name</text>
      <row>
        <input aria-label="Variable name" disabled={row.secret} value={row.name}
          onChange={e => update({ name: e.target.value })} />
        <button width={126} disabled={row.secret} onClick={() => update({ enabled: !row.enabled })}>
          {row.enabled ? 'Enabled' : 'Disabled'}
        </button>
      </row>
      {row.secret ? <text>Secret reference. Values from Bruno's secret store are unavailable.</text>
        : <column>
          <text>Value   /   stored in plain text</text>
          <textarea aria-label="Variable value" height={180} value={row.value}
            onChange={e => update({ value: e.target.value })} />
        </column>}
    </column>}
    <row>
      <button width={190} onClick={save}>Save environment</button>
      <button width={178} onClick={onClose}>Discard and return</button>
    </row>
  </column>
}

export default function Collection({ directory, preferred, timeout, trace, historyPath, workspace, socketCa, grpc }) {
  const [transfer, setTransfer] = useState(false)
  const [browsing, setBrowsing] = useState(false)
  const [historyChange, setHistoryChange] = useState(null)
  const [busy, setBusy] = useState(false)
  // Retain the last event reader across request switches. A single live
  // exchange owns the collection's mutable script context at a time.
  const [stream, setStream] = useState(null)
  const [loaded, setLoaded] = useState(() => open(directory, preferred))
  const [scopes, setScopes] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [recovery, setRecovery] = useState(null)
  const [discarding, setDiscarding] = useState(false)
  const [environment, setEnvironment] = useState(loaded.environment)
  const [envIndex, setEnvIndex] = useState(() => loaded.collection?.environments.findIndex(v => v.name === preferred) ?? -1)
  const [runner, setRunner] = useState(false)
  const [editing, setEditing] = useState(false)
  const [active, setActive] = useState(loaded.collection?.requests[0])
  const [requests, setRequests] = useState(loaded.collection?.requests || [])
  const [query, setQuery] = useState('')
  const [first, setFirst] = useState(0)
  const [note, setNote] = useState('')
  const [drafts] = useState(() => new Map())
  const [runtime] = useState(() => new Map())
  if (loaded.error) return <text>{loaded.error}</text>
  const { name, environments, skipped } = loaded.collection
  const filter = query.toLowerCase().trim()
  const matches = filter ? requests.filter(item =>
    item.name.toLowerCase().includes(filter) || item.relative.toLowerCase().includes(filter)) : requests
  const end = Math.min(first + pageSize, matches.length)
  function cycleEnvironment() {
    const index = envIndex + 1 < environments.length ? envIndex + 1 : -1
    setEnvIndex(index)
    const target = environments[index]
    try {
      const next = target ? loadEnvironment(target.path) : null
      setEnvironment(next)
      setNote('')
    } catch (error) {
      setEnvironment(null)
      setNote(fileError(error))
    }
  }
  function activate(item) {
    setActive(item)
    setNote('')
  }
  function saved(revision, type) {
    const next = { ...active, revision, type }
    setRequests(requests.map(entry => entry === active ? next : entry))
    setActive(next)
  }
  function reloadScopes(saved, reopen, env = environment?.name) {
    const next = open(directory, env)
    runtime.clear()
    setScopes(false)
    setDiscarding(false)
    const blocked = next.error ? [] : blockedDrafts(drafts, next.collection.requests)
    if (next.error || blocked.length) {
      setRecovery({ saved, reopen, env, error: next.error, blocked })
      return
    }
    setRecovery(null)
    const collection = next.collection
    const entries = collection.requests
    const index = entries.findIndex(item => item.path === active?.path)
    setLoaded(next)
    setRequests(entries)
    setActive(index >= 0 ? entries[index] : entries[0])
    setEnvironment(next.environment)
    setEnvIndex(collection.environments.findIndex(item => item.name === env))
    setFirst(Math.floor(Math.max(0, index) / pageSize) * pageSize)
    setQuery('')
    setGeneration(generation + 1)
    setNote(saved ? (saved.uncertain ? 'Written, check file · ' : 'Saved ') + shorten(saved.relative, 64) : '')
    if (reopen !== undefined && (index >= 0 || !active)) setScopes({ index: reopen })
  }
  if (recovery) {
    const { saved, reopen, env, error, blocked } = recovery
    const draft = blocked[0]
    return <column>
      <text heading>{saved ? 'Settings written · reload required' : 'Reload required'}</text>
      <text>{error || draft.reason}</text>
      {draft && <text>{draft.path}</text>}
      <text>Requests cannot run with stale settings. Restore changed files and retry to keep all drafts.</text>
      <text hint>Request drafts in memory · {drafts.size}   /   Conflicts · {blocked.length}</text>
      {discarding ? <row>
        <button onClick={() => setDiscarding(false)}>Keep draft</button>
        <button width={214} onClick={() => { drafts.delete(draft.path); reloadScopes(saved, reopen, env) }}>
          Discard this draft
        </button>
      </row> : <row>
        <button onClick={() => reloadScopes(saved, reopen, env)}>Retry reload</button>
        {!!error && !!env && <button width={254} onClick={() => reloadScopes(saved, reopen, '')}>Open without environment</button>}
        {draft && <button width={216} onClick={() => setDiscarding(true)}>Discard affected draft…</button>}
      </row>}
    </column>
  }
  return <>
  <row hidden={transfer || browsing || !!scopes}>
    <column panel width={244}>
      <text heading>{shorten(name, 18)}</text>
      <text hint>Environment</text>
      <row>
        <button width="fill" disabled={runner || editing || !!stream?.live || !environments.length} onClick={cycleEnvironment}>
          {environment ? shorten(environment.name, 16) : 'No environment'}
        </button>
        <button width={60} disabled={runner || editing || !!stream?.live || !environment} onClick={() => setEditing(true)}>Edit</button>
      </row>
      <text hint>Find a request or folder</text>
      <input aria-label="Find request" value={query} disabled={runner}
        onChange={event => { setQuery(event.target.value); setFirst(0) }} />
      <row>
        <text hint>{matches.length ? first + 1 : 0}–{end} / {matches.length}</text>
        <button width={48} height={32} disabled={!first} onClick={() => setFirst(first - pageSize)}>‹</button>
        <button width={48} height={32} disabled={end >= matches.length} onClick={() => setFirst(end)}>›</button>
      </row>
      {matches.slice(first, end).map(item =>
        <button key={item.path} width="fill" disabled={runner || editing || item === active} onClick={() => activate(item)}>
          {shorten(item.name, 24)}
        </button>)}
      {active && <text hint>{shorten(active.relative, 28)}</text>}
      {!!skipped && <text hint>{skipped} skipped</text>}
      {stream?.live && active?.path !== stream.path && <button width="fill"
        onClick={() => activate(requests.find(item => item.path === stream.path))}>Return to stream</button>}
      <row>
        <button width="fill" disabled={runner || editing || !!stream?.live || !matches.length}
          onClick={() => { setNote(''); setRunner(true) }}>Collection runner</button>
        <button width={78} disabled={runner || editing || busy || !!stream?.live || trace}
          onClick={() => setScopes(true)}>Scopes</button>
      </row>
      <row>
        <button width="fill" disabled={runner || editing || busy || !!stream?.live} onClick={() => setTransfer(true)}>Collections</button>
        {!!historyPath && <button width={94} disabled={runner || editing || busy || !!stream?.live}
          onClick={() => setBrowsing(true)}>History</button>}
      </row>
    </column>
    <column>
      {!!note && <text>{note}</text>}
      {runner ? <Runner entries={matches} environment={environment} trace={trace} timeout={timeout}
        runtime={runtime} drafts={drafts} onClose={() => setRunner(false)} />
        : editing ? <Variables environment={environment} onClose={() => setEditing(false)}
        onSave={saved => { setEnvironment(saved); setEditing(false); setNote('Environment saved') }} />
          : active ? requests.filter(item => item === active || item.path === stream?.path).map(item =>
            <column key={generation + '/' + item.path} hidden={item !== active}>
              <Request entry={item} path={item.path} drafts={drafts} runtime={runtime}
                chooseFile={workspace?.chooseFile} environment={environment} timeout={timeout} trace={trace} socketCa={socketCa} grpc={grpc}
                hidden={!!scopes || item !== active} onStreamPath={setStream} streamElsewhere={stream?.live && item.path !== stream.path}
                onSaved={saved} onBusy={item === active ? setBusy : undefined} historyPath={historyPath}
                historyChange={historyChange} />
            </column>)
          : <text>No requests in this collection.</text>}
    </column>
  </row>
  {scopes && <ScopeEditor key={generation} initialIndex={scopes.index} entry={active || { directory: loaded.collection.directory }}
    close={() => reloadScopes()} onReload={index => reloadScopes(null, index)} onSaved={reloadScopes} />}
  {transfer && <Transfer workspace={workspace} directory={directory} dirty={!!drafts.size} back={() => setTransfer(false)} />}
  {browsing && <HistoryBrowser file={historyPath} requests={requests}
    onChange={paths => setHistoryChange({ paths })} back={() => setBrowsing(false)}
    open={item => {
      activate(item)
      setQuery('')
      setFirst(Math.floor(requests.indexOf(item) / pageSize) * pageSize)
      setBrowsing(false)
    }} />}
  </>
}
