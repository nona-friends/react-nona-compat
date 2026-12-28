import { useState } from 'react'
import { inheritedHeaders } from './inherited-headers.js'
import { defaults } from './default-headers.js'

export function HeaderRules({ request, entry, edit, close, trace }) {
  const [row, setRow] = useState(0)
  const rows = inheritedHeaders(request, entry)
  const item = rows[row]
  const http = request.bodyType !== 'ws' && request.bodyType !== 'grpc'
  const omit = request.omitHeaders || []
  const has = name => omit.some(value => value.toLowerCase() === name.toLowerCase())
  const explicit = new Set([...rows, ...request.headers].filter(h => h.enabled).map(h => h.name.toLowerCase()))
  const auth = request.inherit ? entry?.inheritedAuth : request.auth
  if (auth?.placement === 'header') explicit.add(auth.key.toLowerCase())
  function toggle(name) {
    edit({ omitHeaders: has(name) ? omit.filter(v => v.toLowerCase() !== name.toLowerCase()) : [...omit, name] })
  }
  return <column>
    <row>
      <text heading>Inherited headers   /   {item ? row + 1 : 0} of {rows.length}</text>
      <button width={120} disabled={!row} onClick={() => setRow(row - 1)}>Earlier</button>
      <button width={120} disabled={row + 1 >= rows.length} onClick={() => setRow(row + 1)}>Later</button>
      <button width={164} onClick={close}>Back to request</button>
    </row>
    <column panel>
      <text>{item?.relative || 'No active parent headers for this request.'}</text>
      <row>
        <text width={62}>Name</text>
        <input aria-label="Inherited name" width={236} disabled value={item?.name || ''} />
        <text width={62}>Value</text>
        <input aria-label="Inherited value" disabled value={item && trace ? '[hidden]' : item?.value || ''} />
      </row>
      <text hint>Use Scopes to edit the source. An enabled local header overrides its parent regardless of case.</text>
    </column>
    {http && <column>
      <text heading>Automatic headers</text>
      <text hint>Omitting a default keeps explicit values from requests, parent folders and scripts.</text>
      {defaults.map(({ name, value, omittable }) =>
        <row key={name}>
          <text width={176}>{name}</text>
          <text hint>{explicit.has(name.toLowerCase()) ? 'Explicit header takes priority' : value}</text>
          <button width={175} disabled={!omittable} onClick={() => toggle(name)}>
            {!omittable ? 'Required' : has(name) ? 'Restore ' + name : 'Omit ' + name}
          </button>
        </row>)}
      <text hint>Changes stay in this draft until you save the request. Previews show values before scripts run.</text>
    </column>}
  </column>
}

export function ScopeHeaderRows({ headers, change, onText }) {
  const [index, setIndex] = useState(0)
  const row = headers[index]
  function patch(fields) {
    change({ headers: headers.map((h, i) => i === index ? { ...h, ...fields } : h) })
  }
  return <column>
    <row>
      <text heading>Headers   /   {row ? index + 1 : 0} of {headers.length}</text>
      <button width={124} disabled={!index} onClick={() => setIndex(index - 1)}>Prev header</button>
      <button width={126} disabled={index + 1 >= headers.length} onClick={() => setIndex(index + 1)}>Next header</button>
      <button width={144} onClick={() => {
        setIndex(headers.length)
        change({ headers: [...headers, { name: '', value: '', enabled: true }] })
      }}>Add header</button>
      <button width={126} disabled={!row} onClick={() => {
        change({ headers: headers.filter((_, i) => i !== index) })
        setIndex(Math.max(0, index - 1))
      }}>Delete row</button>
    </row>
    <row>
      <text width={58}>Name</text>
      <input aria-label="Scope header name" width={236} disabled={!row} value={row?.name || ''}
        onChange={onText(name => patch({ name }))} />
      <text width={58}>Value</text>
      <input aria-label="Scope header value" disabled={!row} value={row?.value || ''}
        onChange={onText(value => patch({ value }))} />
      <button width={132} disabled={!row} onClick={() => patch({ enabled: !row.enabled })}>
        {row?.enabled ? 'Active' : 'Inactive'}
      </button>
    </row>
    <text hint>Headers apply to every request below this scope. Use a variable reference for private values.</text>
  </column>
}
