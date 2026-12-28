import { useLayoutEffect, useRef, useState } from 'react'
import { checkEditorText } from './bru.js'
import { isRowBody } from './bodies.js'

const labels = {
  none: 'No body', text: 'Text', json: 'JSON', graphql: 'GraphQL',
  xml: 'XML', sparql: 'SPARQL', formUrlEncoded: 'Form URL encoded',
  multipartForm: 'Multipart', file: 'Binary file'
}

export function BodyTypes({ request, apply, close }) {
  const [pending, setPending] = useState('')
  const current = request.bodyType
  function choose(type) {
    if (type === current) return close()
    const clear = isRowBody(type) || type === 'none'
    if (!pending && (request.bodyRows?.length || request.graphqlVariables || (clear && request.body))) {
      setPending(type)
      return
    }
    // Text formats share one editor. Preserve its contents when switching.
    const method = type === 'graphql' || (type !== 'none' && ['GET', 'HEAD'].includes(request.method))
      ? 'POST' : request.method
    // Empty values explicitly delete previously saved blocks in the BRU writer.
    apply({ method, bodyType: type, body: clear ? '' : request.body, bodyRows: [], graphqlVariables: '' })
  }
  if (pending) return <column panel>
    <text heading>Switch to {labels[pending]}?</text>
    <text>The current body fields, file choices or GraphQL variables will be cleared.</text>
    <text hint>This changes the draft only. Files on disk stay untouched.</text>
    <row>
      <button onClick={() => setPending('')}>Keep current</button>
      <button onClick={() => choose(pending)}>Clear and switch</button>
    </row>
  </column>

  function button(type) {
    return <button key={type} width="fill" disabled={type === current}
      onClick={() => choose(type)}>{labels[type]}</button>
  }
  return <column>
    <row>
      <text heading>Body types</text>
      <button onClick={close}>Back to request</button>
    </row>
    <text>Current body   /   {labels[current]}</text>
    <column panel>
      <text>Text and queries</text>
      <row>{['none', 'text', 'json'].map(button)}</row>
      <row>{['xml', 'sparql', 'graphql'].map(button)}</row>
    </column>
    <column panel>
      <text>Forms and files</text>
      <row>{['formUrlEncoded', 'multipartForm', 'file'].map(button)}</row>
      <text hint>Use multipart to mix text and files, or send one file as the entire body.</text>
      <text hint>Local files require confirmation for each send.</text>
    </column>
    <text hint>Choosing a body changes GET or HEAD to POST. GraphQL always uses POST.</text>
  </column>
}

export function BodySummary({ request }) {
  const binary = request.bodyType === 'file'
  const rows = request.bodyRows || []
  const active = rows.filter(row => binary ? row.selected : row.enabled)
  const files = binary ? active.length : active.reduce((sum, row) =>
    sum + (row.type === 'file' ? row.value.length : 0), 0)
  const summary = labels[request.bodyType] + '   /   ' + active.length + ' of ' + rows.length +
    (binary ? ' selected' : ' enabled') + (files ? '\nLocal files to confirm   /   ' + files : '')
  return <textarea readOnly aria-label="Body summary" height={96} value={summary} />
}

export function BodyEditor({ request, edit, chooseFile, close }) {
  const [selected, setSelected] = useState(0)
  const [part, setPart] = useState(0)
  const [choosing, setChoosing] = useState(false)
  const [problem, setProblem] = useState('')
  const mounted = useRef(true)
  useLayoutEffect(() => () => { mounted.current = false }, [])
  const { bodyType, bodyRows: rows = [] } = request
  const binary = bodyType === 'file'
  const multipart = bodyType === 'multipartForm'
  const row = rows[selected]
  const file = binary || row?.type === 'file'
  const active = binary ? row?.selected : row?.enabled
  const paths = multipart && file ? row.value : []

  function select(index) {
    setProblem('')
    setSelected(index)
    setPart(0)
  }
  function update(patch) {
    setProblem('')
    edit({ bodyRows: rows.map((item, i) => i === selected ? { ...row, ...patch }
      : binary && patch.selected ? { ...item, selected: false } : item) })
  }
  function add(asFile) {
    const added = binary ? { filePath: '', contentType: '', selected: true }
      : multipart ? { name: '', value: asFile ? [''] : '', enabled: true,
        type: asFile ? 'file' : 'text', contentType: '' }
      : { name: '', value: '', enabled: true }
    const previous = binary ? rows.map(item => ({ ...item, selected: false })) : rows
    select(rows.length)
    edit({ bodyRows: [...previous, added] })
  }
  function move(index) {
    const next = rows.slice()
    next.splice(selected, 1)
    next.splice(index, 0, row)
    select(index)
    edit({ bodyRows: next })
  }
  function remove() {
    select(Math.max(0, selected - 1))
    edit({ bodyRows: rows.filter((_, i) => i !== selected) })
  }
  function field(key) {
    return event => {
      try {
        checkEditorText(event.target.value)
        update({ [key]: event.target.value })
      } catch (error) { setProblem(error.message) }
    }
  }
  function setPath(path) {
    const next = paths.slice()
    next[part] = path
    try {
      checkEditorText(binary ? path : next.join('|'))
    } catch {
      setProblem('Keep the file paths in this field within 1024 characters.')
      return
    }
    update(binary ? { filePath: path } : { value: next })
  }
  async function browse() {
    if (choosing) return
    setChoosing(true)
    try {
      const chosen = await chooseFile({ title: 'Choose upload file' })
      if (chosen && mounted.current) setPath(chosen)
    } catch {
      if (mounted.current) setProblem('Could not open the file chooser.')
    } finally {
      if (mounted.current) setChoosing(false)
    }
  }

  return <column>
    <row>
      <text heading>{labels[bodyType]}</text>
      <button disabled={choosing} onClick={close}>Back to request</button>
    </row>
    <row>
      <text>Row {row ? selected + 1 : 0} of {rows.length}</text>
      {!binary && <button width={116} disabled={choosing || rows.length >= 64} onClick={() => add(false)}>Add field</button>}
      {(multipart || binary) && <button width={116} disabled={choosing || rows.length >= 64} onClick={() => add(true)}>Add file</button>}
      <button width={100} disabled={choosing || !row} onClick={remove}>Remove</button>
    </row>
    {!row ? <text>{binary ? 'Add a file to send its contents as the request body.' :
      'Add a field for each value. Repeated names keep their order.'}</text> : <>
      <row>
        <button width="fill" disabled={choosing || !selected} onClick={() => select(selected - 1)}>Previous</button>
        <button width="fill" disabled={choosing || selected + 1 >= rows.length} onClick={() => select(selected + 1)}>Next</button>
        <button width="fill" disabled={choosing || !selected} onClick={() => move(selected - 1)}>Move up</button>
        <button width="fill" disabled={choosing || selected + 1 >= rows.length} onClick={() => move(selected + 1)}>Move down</button>
      </row>
      <column panel key={selected}>
        <row>
          <text>{file ? binary ? 'Single file' : 'File field' : 'Text field'}</text>
          <button width={116} disabled={choosing} onClick={() => update(binary ? { selected: !active } : { enabled: !active })}>
            {binary ? active ? 'Selected' : 'Select' : active ? 'Enabled' : 'Disabled'}
          </button>
        </row>
        {!binary && <row>
          <text width={112}>Field name</text>
          <input aria-label="Field name" disabled={choosing} value={row.name} onChange={field('name')} />
        </row>}
        {file ? <>
          {multipart && <row>
            <text>Path {part + 1} of {paths.length}</text>
            <button width={108} disabled={choosing || paths.length < 2}
              onClick={() => setPart((part + 1) % paths.length)}>Next path</button>
            <button width={104} disabled={choosing || paths.length >= 8}
              onClick={() => { setPart(paths.length); update({ value: [...paths, ''] }) }}>Add path</button>
            <button width={128} disabled={choosing || paths.length < 2} onClick={() => {
              setPart(Math.max(0, part - 1))
              update({ value: paths.filter((_, i) => i !== part) })
            }}>Remove path</button>
          </row>}
          <row>
            <text width={112}>File path</text>
            <input aria-label="File path" disabled={choosing} value={binary ? row.filePath : paths[part] ?? ''}
              onChange={event => setPath(event.target.value)} />
            <button width={132} disabled={choosing || !chooseFile} onClick={browse}>Choose file</button>
          </row>
        </> : <row>
          <text width={112}>Field value</text>
          <input aria-label="Field value" value={row.value} onChange={field('value')} />
        </row>}
        {(binary || multipart) && <row>
          <text width={112}>Content type</text>
          <input aria-label="Content type" disabled={choosing} value={row.contentType || ''} onChange={field('contentType')} />
        </row>}
      </column>
    </>}
    {problem && <text>{problem}</text>}
    {binary || multipart ? <>
      <text hint>{binary ? 'Select one file. Only its bytes are sent.' : file
        ? 'Add path attaches another file under the same field name.'
        : 'Use Add file to attach a document or Add field to enter another value.'}</text>
      <text hint>Use literal paths. Up to 8 active files and 8 MiB in total.</text>
      <text hint>Save stores the paths in plain text. Every upload asks for confirmation.</text>
    </> : <text hint>Disabled fields are saved and skipped on send.</text>}
  </column>
}
