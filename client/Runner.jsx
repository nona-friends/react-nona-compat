import { useLayoutEffect, useRef, useState } from 'react'
import { normalizeTags } from './upstream/packages/bruno-common/src/tags/index.ts'
import { runCollection, selectEntries } from './runner.js'
import { useUploadApproval } from './BodyApproval.jsx'

const page = 7
const retained = 1400
const tags = value => normalizeTags(value.split(','))
const shorten = text => text.length > 66 ? text.slice(0, 65).toWellFormed() + '…' : text

function describe(result) {
  if (result.error) return result.error
  const checks = result.checks
  if (!checks.length) return 'No assertions'
  const failed = checks.filter(c => !c.passed)
  return failed.length ? 'Failed · ' + failed[0].name : checks.length + ' passed'
}

export default function Runner({ entries, timeout, trace, environment, drafts, runtime, onClose }) {
  const { approveUpload, prompt } = useUploadApproval('Cancel run')
  const [enabled, setEnabled] = useState(false)
  const [include, setInclude] = useState('')
  const [exclude, setExclude] = useState('')
  const [count, setCount] = useState('1')
  const [delay, setDelay] = useState('0')
  const [stopOnFailure, setStop] = useState(false)
  const [status, setStatus] = useState('Choose saved requests by name, folder and tags.')
  const [start, setStart] = useState(0)
  const [completed, setCompleted] = useState(0)
  const [failed, setFailed] = useState(0)
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState(false)
  const current = useRef(null)
  const results = useRef([])
  const selected = selectEntries(entries, tags(include), tags(exclude))
  const items = report ? results.current : selected
  const end = Math.min(start + page, items.length)
  const dirty = selected.some(entry => drafts.has(entry.path))
  useLayoutEffect(() => () => {
    const run = current.current
    current.current = null
    if (run) run.abort()
  }, [])

  function reset() {
    setReport(false)
    setStart(0)
    setStatus('Review the selection before sending.')
  }
  async function run() {
    if (busy || current.current || dirty || !selected.length) return
    if (!/^\d+$/.test(count) || +count < 1 || +count > 1000 ||
        !/^\d+$/.test(delay) || +delay > 300000) {
      setStatus('Use 1–1000 iterations and a delay of 0–300000 ms.')
      return
    }
    const controller = new AbortController()
    current.current = controller
    results.current = []
    setReport(true)
    setStart(0)
    setBusy(true)
    setCompleted(0)
    setFailed(0)
    setStatus('Running')
    let total = 0
    try {
      const state = await runCollection(selected, {
        environment, iterations: +count, delay: +delay, stopOnFailure, enabled, runtime,
        signal: controller.signal, timeout, trace, approveUpload
      }, result => {
        if (current.current !== controller) return
        if (results.current.length === retained) results.current.splice(0, page)
        results.current.push(result)
        setCompleted(++total)
        if (result.outcome !== 'passed') setFailed(n => n + 1)
        setStart(Math.floor((results.current.length - 1) / page) * page)
      })
      if (current.current === controller) setStatus(state)
    } catch {
      if (current.current === controller) setStatus('Runner failed')
    } finally {
      if (current.current === controller) {
        current.current = null
        setBusy(false)
      }
    }
  }
  if (prompt) return prompt
  return <column>
    <row>
      <text heading>Collection runner</text>
      <button disabled={busy} onClick={() => { setEnabled(!enabled); reset() }}>
        {enabled ? 'Disable scripts' : 'Enable scripts'}
      </button>
      <button disabled={busy} onClick={onClose}>Back to request</button>
    </row>
    <text hint>{enabled ? 'Trusted scripts can read variables and responses and modify outgoing requests.'
      : 'Use comma-separated tags. Enable scripts only for trusted collections.'}</text>
    <row>
      <text width={78}>Include</text>
      <input aria-label="Include tags" value={include} disabled={busy}
        onChange={event => { setInclude(event.target.value); reset() }} />
      <text width={78}>Exclude</text>
      <input aria-label="Exclude tags" value={exclude} disabled={busy}
        onChange={event => { setExclude(event.target.value); reset() }} />
    </row>
    <row>
      <text width={96}>Iterations</text>
      <input aria-label="Iterations" width={82} value={count} disabled={busy}
        onChange={event => { setCount(event.target.value); reset() }} />
      <text width={100}>Delay (ms)</text>
      <input aria-label="Delay" width={90} value={delay} disabled={busy}
        onChange={event => { setDelay(event.target.value); reset() }} />
      <button width="fill" disabled={busy} onClick={() => { setStop(!stopOnFailure); reset() }}>
        {stopOnFailure ? 'Stop on failure' : 'Continue on failure'}
      </button>
      <button width={134} disabled={!busy && (dirty || !selected.length)}
        onClick={busy ? () => current.current?.abort() : run}>{busy ? 'Stop run' : 'Start run'}</button>
    </row>
    <text>{dirty ? 'Save the modified requests before running.' : status}</text>
    <row>
      <text>{report ? completed + ' finished   /   ' + failed + ' failed' :
        selected.length + ' selected   /   ' + (environment?.name || 'No environment')}</text>
      <button width={120} disabled={!report || busy} onClick={reset}>Selection</button>
      <button width={90} disabled={busy || !start} onClick={() => setStart(start - page)}>Previous</button>
      <button width={90} disabled={busy || end >= items.length} onClick={() => setStart(end)}>Next</button>
    </row>
    <column panel>
      {items.slice(start, end).map((item, index) => report ?
        <row key={start + index}>
          <text width={232}>{item.iteration + '  /  ' + shorten(item.entry.name)}</text>
          <text width={156}>{item.outcome + (item.status ? ' · ' + item.status : '')}</text>
          <text width={85}>{item.elapsed} ms</text>
          <text>{shorten(describe(item))}</text>
        </row> :
        <row key={item.path}>
          <text>{start + index + 1}   /   {shorten(item.relative)}</text>
          <text hint>{shorten(item.blockedReason || item.tags.join(', '))}</text>
        </row>)}
    </column>
    <text hint>{completed > retained ? 'Showing the most recent results. Totals include every completed request.'
      : 'HTTP error responses count as completed. Add a status assertion to require a specific status.'}</text>
  </column>
}
