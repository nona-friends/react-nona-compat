import isRequestTagsIncluded from './upstream/packages/bruno-common/src/tags/index.ts'
import { loadRequest, readBruSource } from './bru.js'
import { loadCollection, revision } from './collection.js'
import { resolveRequest } from './environment.js'
import { exchange, traceAllowed } from './http.js'
import { evaluateAssertions } from './assertions.js'

export function selectEntries(entries, include, exclude) {
  return entries.filter(entry => isRequestTagsIncluded(entry.tags || [], include, exclude))
}

function pause(milliseconds, signal) {
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, milliseconds)
    signal?.addEventListener('abort', done)
  })
}

async function execute(entry, options) {
  const { timeout, environment, signal, trace } = options
  const start = Date.now()
  const controller = new AbortController()
  const abort = () => controller.abort()
  let expired = false
  let timer
  const failure = (error, outcome = 'error') =>
    ({ outcome, error, status: 0, checks: [], elapsed: Date.now() - start })
  try {
    if (entry.blockedReason) return failure(entry.blockedReason)
    const source = loadRequest(entry.path, { collection: true })
    if (entry.revision !== revision(source._source)) {
      return { ...failure('Request changed after selection.'), changed: true }
    }
    const request = resolveRequest(source, environment, entry.variables)
    if (trace && !traceAllowed(request)) return failure('Trace prohibits credentials or nonlocal targets.')
    signal?.addEventListener('abort', abort)
    timer = setTimeout(() => { expired = true; abort() }, timeout)
    const result = await exchange(request, controller.signal, trace)
    if (expired) return failure('Request deadline elapsed', 'timeout')
    const checks = evaluateAssertions(source.assertions || [], result)
    const outcome = checks.every(check => check.passed) ? 'passed' : 'failed'
    return { outcome, status: result.status, elapsed: result.elapsed, checks }
  } catch (error) {
    if (expired) return failure('Request deadline elapsed', 'timeout')
    return failure(['BRU_INVALID', 'BRU_UNSUPPORTED', 'BRU_IO'].includes(error?.code)
      ? error.message : 'Request failed')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

// The UI shows the exact selection before starting. Iterate the saved request
// files in that order. A cancelled operation must never dispatch the next one.
export async function runCollection(entries, {
  environment = null, iterations = 1, delay = 0, timeout = 15000,
  stopOnFailure = false, signal, trace = false
}, onResult) {
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 1000 ||
      !Number.isSafeInteger(delay) || delay < 0 || delay > 300000 ||
      !Number.isSafeInteger(timeout) || timeout < 1 || timeout > 300000) {
    throw new Error('Invalid runner settings')
  }
  if (signal?.aborted) return 'Cancelled'
  if (!entries.length) return 'Completed'
  // Compare the original selection including inherited controls and tags.
  // Never evaluate changed file contents with credentials from this run.
  const changed = 'Files changed. Reopen the collection.'
  try {
    const fresh = loadCollection(entries[0].directory)
    const current = new Map(fresh.requests.map(entry => [entry.path, entry]))
    if (entries.some(entry => JSON.stringify(current.get(entry.path)) !== JSON.stringify(entry))) return changed
    if (environment && readBruSource(environment.path) !== environment._source) return changed
  } catch { return changed }
  const options = { environment, signal, trace, timeout }
  let immediate = 0
  for (let iteration = 1; iteration <= iterations; iteration++) {
    for (let index = 0; index < entries.length; index++) {
      if (signal?.aborted) return 'Cancelled'
      if (delay && (index || iteration > 1)) await pause(delay, signal)
      else if (immediate >= 8) {
        immediate = 0
        await pause(0, signal)
      }
      if (signal?.aborted) return 'Cancelled'
      const entry = entries[index]
      const result = await execute(entry, options)
      if (signal?.aborted) return 'Cancelled'
      onResult({ ...result, entry, iteration, index })
      if (result.changed) return changed
      immediate = result.outcome === 'error' ? immediate + 1 : 0
      if (signal?.aborted) return 'Cancelled'
      if (stopOnFailure && result.outcome !== 'passed') return 'Stopped'
    }
  }
  return 'Completed'
}
