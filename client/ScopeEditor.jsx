import { useState } from 'react'
import AuthFields, { authHint, authName, nextAuth } from './AuthFields.jsx'
import { checkEditorText } from './bru.js'
import { scopeTargets, loadScope, saveScope } from './scope-editor.js'
import { fileError } from './Request.jsx'
import { ScopeHeaderRows } from './HeaderRules.jsx'

function load(entry, index) {
  try {
    const targets = scopeTargets(entry)
    const position = index ?? targets.length - 1
    try {
      const source = loadScope(entry, position)
      return { targets, position, source, draft: { ...source } }
    } catch (error) {
      return { targets, position, error: fileError(error) }
    }
  } catch (error) { return { targets: [], position: index ?? 0, error: fileError(error) } }
}

// Each dialog is bound to one request's actual ancestor chain. The source
// snapshot is held unchanged until the write succeeds or the user discards.
export default function ScopeEditor({ entry, initialIndex, close, onReload, onSaved }) {
  const [state, setState] = useState(() => load(entry, initialIndex))
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(null)
  const [row, setRow] = useState(0)
  const { targets, position, source, draft, error, dirty } = state
  const target = targets[position]
  const folder = target?.scope === 'folder'
  const variable = draft?.variables[row]

  function move(index) {
    if (index === -1) { close(); return }
    if (index === position) { onReload(position); return }
    setState(load(entry, index))
    setNote('')
    setPending(null)
    setRow(0)
  }
  function leave(index) {
    if (dirty) setPending(index)
    else move(index)
  }
  function change(patch, modes = state.modes) {
    setState({ ...state, draft: { ...draft, ...patch }, dirty: true, modes })
    setNote('Unsaved changes')
  }
  function cycle() {
    const modes = { ...state.modes }
    if (draft.auth) modes[draft.auth.type] = draft.auth
    const next = nextAuth(draft, folder)
    if (next.auth && modes[next.auth.type]) next.auth = modes[next.auth.type]
    change(next, modes)
  }
  function onText(fn) {
    return event => {
      try { checkEditorText(event.target.value); fn(event.target.value) }
      catch (e) { setNote(fileError(e)) }
    }
  }
  function update(patch) {
    const variables = draft.variables.slice()
    variables[row] = { ...variable, ...patch }
    change({ variables })
  }
  function add() {
    setRow(draft.variables.length)
    change({ variables: [...draft.variables, { name: '', value: '', enabled: true }] })
  }
  function remove() {
    change({ variables: draft.variables.filter((_, i) => i !== row) })
    setRow(Math.max(0, row - 1))
  }
  function save() {
    let saved
    try {
      saved = saveScope(source, draft, { create: !source.exists })
    } catch (e) {
      if (e.written) onSaved({ relative: e.written, uncertain: true })
      else setNote(fileError(e))
      return
    }
    onSaved(saved)
  }

  return <column>
    <row>
      <text heading>Collection and folder settings</text>
      <button width={138} disabled={pending !== null} onClick={() => leave(position)}>Reload</button>
      <button width={138} disabled={pending !== null} onClick={() => leave(-1)}>Back</button>
    </row>
    <column panel>
      <row>
        <text heading>{target ? (folder ? 'Folder' : 'Collection') + '   /   ' + (position + 1) + ' of ' + targets.length : 'Settings unavailable'}</text>
        <button width={148} disabled={pending !== null || !position} onClick={() => leave(position - 1)}>Parent scope</button>
        <button width={148} disabled={pending !== null || position + 1 >= targets.length}
          onClick={() => leave(position + 1)}>Child scope</button>
      </row>
      <text>{target?.relative || 'Choose a regular collection directory.'}</text>
      <text hint>{error || note || (source?.exists ? 'Changes apply to this scope after saving.' :
        'There is no settings file at this level. Choose Create file to add one.')}</text>
    </column>
    {pending !== null ? <column>
      <text heading>Discard unsaved settings?</text>
      <text>Only this scope will lose its unsaved changes. Request drafts stay open.</text>
      <row>
        <button onClick={() => setPending(null)}>Keep editing</button>
        <button onClick={() => move(pending)}>Discard changes</button>
      </row>
    </column> : draft && <column>
      <row>
        <text heading width={204}>Authentication</text>
        <text hint>{draft.inherit ? 'Use the parent scope.' : authHint(draft)}</text>
        <button width={138} onClick={cycle}>{authName(draft)}</button>
      </row>
      <AuthFields request={draft} edit={change} onText={onText} />
      <text hint>Only requests set to Inherit use these credentials. No auth stops inheritance.</text>
      <row>
        <text heading>Variables   /   {variable ? row + 1 : 0} of {draft.variables.length}</text>
        <button width={124} disabled={!row} onClick={() => setRow(row - 1)}>Previous</button>
        <button width={112} disabled={row + 1 >= draft.variables.length} onClick={() => setRow(row + 1)}>Next</button>
        <button width={144} onClick={add}>Add variable</button>
        <button width={126} disabled={!variable} onClick={remove}>Remove</button>
      </row>
      <row>
        <text width={58}>Name</text>
        <input aria-label="Scope variable name" width={236} disabled={!variable} value={variable?.name || ''}
          onChange={onText(name => update({ name }))} />
        <text width={58}>Value</text>
        <input aria-label="Scope variable value" disabled={!variable} value={variable?.value || ''}
          onChange={onText(value => update({ value }))} />
        <button width={132} disabled={!variable} onClick={() => update({ enabled: !variable.enabled })}>
          {variable?.enabled ? 'Enabled' : 'Disabled'}
        </button>
      </row>
      <text hint>Values are single-line literals. Saving writes plain text to disk. Check the file path before saving.</text>
      <row>
        <button width={180} disabled={source.exists && !dirty} onClick={save}>
          {source.exists ? 'Save settings' : 'Create file'}
        </button>
        <text hint>Saving, reloading or leaving clears script runtime variables and reloads the collection.</text>
      </row>
      <ScopeHeaderRows key={position} headers={draft.headers} change={change} onText={onText} />
    </column>}
  </column>
}
