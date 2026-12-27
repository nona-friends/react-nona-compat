import { useState } from 'react'
import { loadCollection } from './collection.js'
import { planImport, planExport, readCollectionFile } from './transfer.js'

function problem(error) {
  if (['BRU_INVALID', 'BRU_UNSUPPORTED', 'BRU_IO', 'PRIVATE_FILE'].includes(error?.code)) return error.message
  return 'Could not transfer the collection. Check the format and filesystem permissions.'
}

export default function Transfer({ workspace, directory, dirty, back }) {
  const [source, setSource] = useState('')
  const [paste, setPaste] = useState(false)
  const [text, setText] = useState('')
  const [folder, setFolder] = useState('')
  const [name, setName] = useState('')
  const [status, setStatus] = useState('Choose an existing collection folder or preview a JSON import.')
  const [preview, setPreview] = useState(null)
  const [created, setCreated] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState('')
  const info = preview?.plan.info

  function open(target) {
    if (dirty) setPending(target)
    else workspace.open(target)
  }

  function reset() {
    setCreated('')
    setPreview(null)
    setStatus('Review the collection before writing files.')
  }
  async function choose(kind) {
    if (busy) return
    setBusy(true)
    try {
      const file = kind === 'file'
        ? await workspace.chooseFile({ title: 'Import collection JSON' })
        : await workspace.chooseFolder({ title: kind === 'open' ? 'Open Bruno collection' : 'Destination folder' })
      if (!file) return
      if (Array.from(file).length > 1024) throw Error()
      if (kind === 'file') { setSource(file); reset() }
      else if (kind === 'open') { loadCollection(file); open(file) }
      else { setFolder(file); setCreated('') }
    } catch (error) { setStatus(problem(error)) }
    finally { setBusy(false) }
  }
  function prepare(mode) {
    reset()
    try {
      const importing = mode === 'import'
      const plan = importing ? planImport(paste ? text : readCollectionFile(source))
        : planExport(directory, mode === 'postman')
      setPreview({ plan, importing })
      setName(plan.suggested)
      setStatus(importing ? plan.info.folders ? 'Bruno runs folders before requests at the same level.'
        : 'Ready to create a new collection folder.' : 'Ready to save the verified snapshot.')
    } catch (error) { setStatus(problem(error)) }
  }
  function save() {
    try {
      const target = preview.plan.save(folder, name)
      if (preview.importing) setCreated(target)
      setStatus(preview.importing ? 'Collection imported. Review scripts before enabling them.' : 'Export saved')
    } catch (error) { setStatus(problem(error)) }
  }

  if (pending) return <column panel>
    <text heading>Unsaved changes</text>
    <text>Opening this collection will discard your unsaved request edits.</text>
    <row>
      <button onClick={() => setPending('')}>Keep editing</button>
      <button onClick={() => workspace.open(pending)}>Discard and open</button>
    </row>
  </column>

  return <column>
    <row>
      <text heading>Collections</text>
      <button disabled={busy} onClick={() => choose('open')}>Open folder</button>
      <button disabled={busy} width={110} onClick={back}>Back</button>
    </row>
    <text>{status}</text>
    <text hint>{dirty ? 'You have unsaved edits. Opening another collection will ask you to discard them.' :
      'Import Bruno JSON v1 or Postman v2.0 / v2.1. Previewing a file does not run its code.'}</text>
    <row>
      <button disabled={busy} onClick={() => { setPaste(!paste); reset() }}>{paste ? 'Use file' : 'Paste JSON'}</button>
      {!paste && <button disabled={busy} onClick={() => choose('file')}>Choose file</button>}
      <button disabled={busy || !(paste ? text : source).trim()} onClick={() => prepare('import')}>Preview import</button>
    </row>
    {paste ? <textarea aria-label="Collection JSON" value={text} height={90} onChange={e => {
      setText(e.target.value); reset()
    }} /> : <row>
      <text width={86}>Source</text>
      <input aria-label="Source" value={source} onChange={e => { setSource(e.target.value); reset() }} />
    </row>}
    {directory && <row>
      <text>Export the saved collection</text>
      <button disabled={busy || dirty} onClick={() => prepare('bruno')}>Export Bruno</button>
      <button disabled={busy || dirty} onClick={() => prepare('postman')}>Export Postman</button>
    </row>}
    {preview && <column panel>
      <text>{preview.plan.format === 'Bruno' ? 'Bruno JSON' : preview.plan.format}   /   {info.name}</text>
      <text hint>{info.folders} folders   /   {info.requests} requests   /   {info.environments} environments   /   {info.scripts} scripts</text>
    </column>}
    <text hint>Files can contain plaintext credentials, variables, scripts and private data. Choose a private folder.</text>
    <row>
      <text width={170}>Destination folder</text>
      <input aria-label="Destination folder" value={folder} onChange={e => { setFolder(e.target.value); setCreated('') }} />
      <button disabled={busy} onClick={() => choose('destination')}>Choose folder</button>
    </row>
    <row>
      <text width={170}>{preview?.importing ? 'New folder name' : 'New file name'}</text>
      <input aria-label="Name" value={name} onChange={e => { setName(e.target.value); setCreated('') }} />
      {created ? <button disabled={busy} onClick={() => open(created)}>Open imported</button> :
        <button disabled={!preview || busy || !folder || !name} onClick={save}>
          {preview?.importing ? 'Import collection' : 'Save export'}
        </button>}
    </row>
  </column>
}
