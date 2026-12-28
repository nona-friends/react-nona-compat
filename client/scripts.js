import { originalOrigin, resolveRequest } from './environment.js'
import { exchange, traceAllowed } from './http.js'
import { evaluateAssertions } from './assertions.js'
import { checkEditorText } from './bru.js'
import { isRowBody } from './bodies.js'
import { withInheritedAuth } from './scope-auth.js'
import { withInheritedHeaders } from './inherited-headers.js'
import { applyApiKey, validateApiKey } from './auth.js'

function failure(message = 'Script failed or exceeded its limits.') {
  const error = new Error(message)
  error.code = 'BRU_INVALID'
  return error
}

// No user-controlled arguments, executable search, inherited environment or
// command shell. Pass the current phase by pipe and discard engine diagnostics.
function invoke(input, signal, executable) {
  const json = JSON.stringify(input)
  if (new TextEncoder().encode(json).length > 4 * 1024 * 1024) throw failure('Script input exceeds 4 MiB.')
  if (signal?.aborted) throw failure()
  const { execFile } = process.getBuiltinModule('node:child_process')
  const { join, dirname } = process.getBuiltinModule('node:path')
  const file = executable || join(dirname(process.execPath), 'bruno-script')
  return new Promise((resolve, reject) => {
    const stop = () => child.kill()
    const child = execFile(file, [], { env: {}, timeout: 3500, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout) => {
        signal?.removeEventListener('abort', stop)
        if (error || signal?.aborted) return reject(failure())
        try { resolve(JSON.parse(stdout)) } catch { reject(failure()) }
      })
    signal?.addEventListener('abort', stop)
    if (child.stdin) {
      child.stdin.on('error', () => reject(failure()))
      child.stdin.end(json)
    }
  })
}

function rows(values) {
  return (values || []).filter(row => row.enabled !== false && !row.secret).map(row => [row.name, row.value])
}

function validateRuntime(output) {
  if (!Array.isArray(output) || output.length > 4096) throw failure()
  const vars = new Map()
  for (const pair of output) {
    if (!Array.isArray(pair) || pair.length !== 2) throw failure()
    const [name, value] = pair
    checkEditorText(name)
    if (!/^[\w.-]+$/.test(name) || name.split('.').some(k => !k ||
      ['__proto__', 'prototype', 'constructor'].includes(k)) || /^process(\.|$)/.test(name)) throw failure()
    vars.set(name, value)
  }
  return vars
}

export async function scriptedExchange(draft, {
  environment = null, entry, signal, trace = false, enabled = false, runtime = new Map(), executable, approveUpload, onStream
} = {}) {
  const variables = entry?.variables || []
  draft = withInheritedHeaders(withInheritedAuth(draft, entry), entry)
  const scopes = [...(entry?.scripts || []), draft.scripts].filter(Boolean)
  const needed = scopes.some(scope => scope.pre || scope.post || scope.tests)
  if (needed && !enabled) throw failure('Enable scripts first. Review this request and its inherited scripts.')
  if (signal?.aborted) throw failure()
  const checks = []
  let request = draft
  let result
  let current = enabled ? runtime : new Map()
  const origin = needed || current.size ? originalOrigin(draft, environment, variables) : null

  async function phase(key) {
    const sources = scopes.map(scope => scope[key]).filter(Boolean)
    if (!sources.length) return
    if (result?.truncated) throw failure()
    const { url, method, bodyType, body, headers } = request
    try {
      const fields = rows(headers)
      // Bruno prepares header keys before running the pre-request script.
      // Keep the template until the script's own variables are available.
      const headerKey = request.auth?.type === 'apikey' && request.auth.placement === 'header'
        ? request.auth.key : undefined
      if (key === 'pre' && headerKey !== undefined) {
        validateApiKey(request.auth, headers, url, true)
        fields.push([headerKey, request.auth.value])
      }
      const wire = result && request.auth?.type === 'apikey'
        ? applyApiKey(request.auth, fields, url) : { headers: fields, url }
      const out = await invoke({
        sources, runtime: Array.from(current),
        request: { url: wire.url, method, bodyType, body, headerKey, authMode: request.auth?.type || 'none',
          headers: Object.fromEntries(wire.headers) },
        response: result, environment: rows(environment?.variables),
        collection: rows(entry?.collectionVariables ?? variables.filter(v => !v.scope || v.scope === 'collection')),
        masked: (environment?.variables || []).filter(v => v.secret && v.enabled !== false).map(v => v.name),
        locals: rows([...variables.filter(v => v.scope && v.scope !== 'collection'), ...(draft.variables || [])])
      }, signal, executable)
      const next = validateRuntime(out.runtime)
      if (!Array.isArray(out.checks) || out.checks.length > 1024) throw failure()
      const additions = out.checks.map(c => {
        checkEditorText(c.name)
        if (typeof c.passed !== 'boolean') throw failure()
        return { name: c.name, passed: c.passed }
      })
      if (key === 'pre') {
        const change = out.request
        if (!Array.isArray(change.headers) || change.headers.length > 1024 ||
            (isRowBody(bodyType) && (change.bodyType !== bodyType || change.body !== body)) ||
            (change.bodyType === 'graphql') !== (bodyType === 'graphql')) throw failure()
        let auth = draft.auth
        if (headerKey !== undefined) {
          const index = change.headers.findIndex(([name]) => name.toLowerCase() === headerKey.toLowerCase())
          // Do not reinsert a deleted key. Replacements still go through
          // the usual name, value and collision checks after expansion.
          auth = index < 0 ? undefined : { ...auth, value: change.headers.splice(index, 1)[0][1] }
        }
        if (!Array.isArray(change.deleted) || change.deleted.some(key => typeof key !== 'string')) throw failure()
        if (['basic', 'bearer'].includes(auth?.type) && (change.deleted.includes('authorization') ||
            change.headers.some(([name]) => name.toLowerCase() === 'authorization'))) auth = undefined
        const omitHeaders = [...new Set([...(draft.omitHeaders || []).map(name => name.toLowerCase()), ...change.deleted.filter(key =>
          ['accept', 'accept-encoding', 'connection', 'user-agent', 'content-type'].includes(key))])]
        request = { ...draft, auth, omitHeaders, url: change.url, method: change.method.toUpperCase(), body: change.body,
          bodyType: change.bodyType, headers: change.headers.map(([name, value]) => ({ name, value, enabled: true })) }
      }
      current = next
      checks.push(...additions)
      if (out.failed) throw failure()
    } catch { throw failure() }
  }

  await phase('pre')
  const extra = Array.from(current, ([name, value]) => ({
    name, value: typeof value === 'string' ? value : JSON.stringify(value), enabled: true
  }))
  request = resolveRequest({ ...request, variables: [...(draft.variables || []), ...extra] }, environment, variables)
  if (origin && new URL(request.url).origin !== origin) throw failure('Scripts cannot change the request origin.')
  if (trace && (draft.auth || !traceAllowed(request))) throw failure('Trace requires a loopback URL and synthetic data without credentials.')
  if (signal?.aborted) throw failure()
  if (entry?.directory && isRowBody(request.bodyType)) request.collectionPath = entry.directory
  result = await exchange(request, signal, trace, approveUpload, onStream)
  if (entry?.scriptFlow !== 'sequential') scopes.reverse()
  for (const key of ['post', 'tests']) {
    if (key === 'tests') checks.push(...evaluateAssertions(draft.assertions || [], result))
    if (signal?.aborted) throw failure()
    try { await phase(key) } catch {
      const reason = result.truncated ? 'response preview truncated' : 'script failed or exceeded limits'
      checks.push({ name: key + ' · ' + reason, passed: false })
    }
  }
  if (signal?.aborted) throw failure()
  if (enabled && current !== runtime) {
    runtime.clear()
    for (const [name, value] of current) runtime.set(name, value)
  }
  return { ...result, checks }
}
