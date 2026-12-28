import { useState } from 'react'

const labels = { pre: 'Pre request', post: 'Post response', tests: 'Tests' }

export default function Scripts({ request, entry, onText, edit, enabled, toggle, back }) {
  const [phase, setPhase] = useState('pre')
  const [index, setIndex] = useState(0)
  const scopes = [request.scripts || {}, ...(entry?.scripts || [])]
  const scope = scopes[index]
  return <column>
    <row>
      <text heading>Scripts and tests</text>
      <button onClick={toggle}>{enabled ? 'Disable scripts' : 'Enable scripts'}</button>
      <button onClick={back}>Back to request</button>
    </row>
    <text>Enable only trusted code. It can read variables and replies and change outgoing requests.</text>
    <row>
      <text>{index ? scope.scope + '  /  ' + scope.name + '  (read only)' : 'This request'}</text>
      {scopes.length > 1 && <button onClick={() => setIndex((index + 1) % scopes.length)}>Next scope</button>}
    </row>
    <row>
      {Object.keys(labels).map(key => <button key={key} width="fill" disabled={key === phase}
        onClick={() => setPhase(key)}>{labels[key]}</button>)}
    </row>
    <textarea key={index + phase} readOnly={index !== 0} aria-label={labels[phase]} height={302}
      value={scope[phase] || ''} onChange={index ? undefined : onText(value =>
        edit({ scripts: { ...scope, [phase]: value } }), true)} />
    <text hint>{entry?.scriptFlow === 'sequential' ? 'All stages run from collection to request.' :
      'After sending, response scripts and tests run from request to collection.'}</text>
    <text hint>Use bru.setVar, req.setHeader and test with expect. Save from the request editor.</text>
  </column>
}
