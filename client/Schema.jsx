import { useLayoutEffect, useMemo, useState } from 'react'
import { introspect, startSelection, children, toggle, buildSelection, argumentsFor } from './schema.js'
import { displayText } from './http.js'

const caption = text => displayText(String(text ?? '').slice(0, 156)).text.replace(/[\t\r\n]/g, ' ')

function Explorer({ schema, roots, request, apply, close }) {
  const [selected, select] = useState(() => startSelection(schema, request))
  const [root, setRoot] = useState(() => roots.find(r => Array.from(selected.selections).some(k => k.startsWith(r + '.'))) || roots[0])
  const [ancestors, setAncestors] = useState([])
  const [filter, setFilter] = useState('')
  const [index, setIndex] = useState(0)
  const [argIndex, setArg] = useState(0)
  const fields = useMemo(() => children(schema, root, ancestors).filter(f =>
    f.name.toLowerCase().includes(filter.trim().toLowerCase())), [root, ancestors, filter, schema])
  const field = fields[index]
  const args = useMemo(() => argumentsFor(field), [field])
  const arg = args[argIndex]
  const key = arg?.key
  const value = arg && selected.argValues.get(key)
  const next = useMemo(() => buildSelection(schema, root, selected), [root, selected, schema])
  const preview = (next.body || '') + (next.graphqlVariables ? '\n\nVariables\n' + next.graphqlVariables : '')

  function browse(list) {
    setAncestors(list)
    setFilter('')
    setIndex(0)
    setArg(0)
  }
  function changeArgument(raw) {
    const argValues = new Map(selected.argValues)
    const enabledArgs = new Set(selected.enabledArgs)
    if (!raw) { argValues.delete(key); if (!arg.isRequired) enabledArgs.delete(key) }
    else {
      let updated = raw
      if (arg.isList && raw.startsWith('[')) {
        try {
          const parsed = JSON.parse(raw)
          if (Array.isArray(parsed) && parsed.every(v => ['string', 'boolean', 'number'].includes(typeof v))) updated = parsed
        } catch { /* Allow editing a partial list. */ }
      }
      argValues.set(key, updated)
      for (const parent of arg.parents) enabledArgs.add(parent)
      enabledArgs.add(key)
    }
    select({ ...selected, argValues, enabledArgs })
  }
  return <column>
    <row>
      <text heading>GraphQL   /   Schema</text>
      <button width={144} disabled={roots.length < 2} onClick={() => {
        setRoot(roots[(roots.indexOf(root) + 1) % roots.length])
        browse([])
      }}>{root}</button>
      <button width={124} onClick={() => select(startSelection(schema, { body: '' }))}>Reset fields</button>
      <button width={116} onClick={close}>Discard</button>
    </row>
    <row>
      <text width={120}>Find a field</text>
      <input aria-label="Find field" value={filter} onChange={e => {
        setFilter(e.target.value); setIndex(0); setArg(0)
      }} />
      <button width={134} disabled={index === 0} onClick={() => { setIndex(index - 1); setArg(0) }}>Prev field</button>
      <button width={134} disabled={index + 1 >= fields.length} onClick={() => { setIndex(index + 1); setArg(0) }}>Next field</button>
    </row>
    <text hint>{caption(ancestors.at(-1)?.path || root) + '   /   ' + (field ? index + 1 : 0) + ' of ' + fields.length}</text>
    <row>
      <text>{field ? caption(field.name + '   ' + (field.typeLabel || 'fragment')) : 'No matching field'}</text>
      <button width={96} disabled={!ancestors.length} onClick={() => browse(ancestors.slice(0, -1))}>Up</button>
      <button width={116} disabled={!field || field.isLeaf || ancestors.length >= 20}
        onClick={() => browse([...ancestors, field])}>Open type</button>
      <button width={154} disabled={!field} onClick={() => select(toggle(selected, ancestors, field))}>
        {selected.selections.has(field?.path) ? 'Remove field' : 'Add field'}
      </button>
    </row>
    <textarea readOnly height={70} aria-label="Field documentation"
      value={displayText(String(field?.description || 'No field documentation.')).text} />
    <row>
      <text width={230}>{arg ? caption(arg.name + '   ' + arg.typeLabel) : 'No arguments'}</text>
      <input aria-label="Argument value" disabled={!arg || arg.isInputObject}
        value={displayText(String(Array.isArray(value) ? JSON.stringify(value) : value ?? '')).text.replace(/[\r\n]/g, ' ')}
        onChange={e => changeArgument(e.target.value)} />
      <button width={154} disabled={args.length < 2} onClick={() => setArg((argIndex + 1) % args.length)}>Next argument</button>
    </row>
    <text hint>{next.error || 'Applying replaces the query and variables in the editor. Review them before saving.'}</text>
    <textarea readOnly height={208} aria-label="Generated query" value={displayText(preview).text} />
    <row>
      <button width={170} disabled={!!next.error} onClick={() => apply(next)}>Use query</button>
      <text hint>Only the current operation is applied.</text>
    </row>
  </column>
}

export default function Schema({ request, environment, variables, timeout, trace, close, apply }) {
  const [loaded, setLoaded] = useState(null)
  const [status, setStatus] = useState('Loading GraphQL schema…')
  useLayoutEffect(() => {
    setLoaded(null)
    setStatus('Loading GraphQL schema…')
    const controller = new AbortController()
    const timer = setTimeout(() => {
      controller.abort()
      setStatus('Schema timed out.')
    }, timeout)
    introspect(request, environment, variables, trace, controller.signal).then(data => {
      if (!controller.signal.aborted) setLoaded(data)
    }, error => {
      if (!controller.signal.aborted) setStatus(error.code === 'BRU_INVALID' ? error.message : 'Could not load the GraphQL schema.')
    }).finally(() => clearTimeout(timer))
    return () => { clearTimeout(timer); controller.abort() }
  }, [request, environment, variables, timeout, trace])
  if (loaded) return <Explorer {...loaded} request={request} apply={apply} close={close} />
  return <column>
    <text>{status}</text>
    <button onClick={close}>Back to editor</button>
  </column>
}
