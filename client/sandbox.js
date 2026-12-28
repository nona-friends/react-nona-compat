// This entire module and its dependencies run inside a fresh, hostless QuickJS
// context. No filesystem, process, timers, network bindings or module loader.
import Test from '../out/bruno-test.cjs'
import { AssertionError, expect, assert } from 'chai'

function parseBody(text, json) {
  if (json) try { return JSON.parse(text) } catch {}
  return text
}

function requestApi(request) {
  const headers = Object.assign(Object.create(null), request.headers)
  const deleted = new Set()
  const find = key => Object.keys(headers).find(name => name.toLowerCase() === key.toLowerCase())
  function remove(key) {
    const old = find(key)
    if (old !== undefined) delete headers[old]
    deleted.add(key.toLowerCase())
  }
  const req = {
    url: request.url, method: request.method, headers,
    getUrl: () => req.url, getMethod: () => req.method,
    getAuthMode() {
      const value = req.getHeader('Authorization')
      if (/^Bearer\s/i.test(value)) return 'bearer'
      if (/^Basic\s/i.test(value)) return 'basic'
      if (request.headerKey && req.getHeader(request.headerKey) === undefined) return 'none'
      if (['basic', 'bearer'].includes(request.authMode) &&
          (deleted.has('authorization') || value !== undefined)) return 'none'
      return request.authMode || 'none'
    },
    getHeader: key => headers[find(key) ?? key],
    getHeaders: () => ({ ...headers }),
    setHeader(key, value) {
      deleted.delete(key.toLowerCase())
      headers[find(key) ?? key] = String(value)
    },
    deleteHeader: remove,
    deleteHeaders(keys) {
      if (!Array.isArray(keys)) throw Error()
      for (const key of keys) remove(key)
    },
    setUrl(url) { req.url = url },
    setMethod(method) { req.method = method },
    getBody(options) {
      if (['file', 'multipartForm', 'formUrlEncoded'].includes(request.bodyType)) throw Error()
      const json = request.bodyType === 'json' || Object.entries(headers).some(
        ([name, value]) => name.toLowerCase() === 'content-type' && /json/i.test(value))
      return parseBody(request.body, !options?.raw && json)
    },
    setBody(value) {
      if (['graphql', 'file', 'multipartForm', 'formUrlEncoded'].includes(request.bodyType)) throw Error()
      request.body = typeof value === 'string' ? value : JSON.stringify(value)
      if (request.bodyType === 'none') request.bodyType = typeof value === 'string' ? 'text' : 'json'
    },
    get body() { return req.getBody() },
    set body(value) { req.setBody(value) }
  }
  return { req, deleted }
}

function responseApi(result) {
  if (!result) return
  const headers = Object.fromEntries(result.headers.map(h => [h.name.toLowerCase(), h.value]))
  const body = parseBody(result.text, /json/i.test(headers['content-type']))
  return {
    status: result.status, headers, responseTime: result.elapsed, body,
    getStatus: () => result.status, getBody: () => body,
    getHeader: name => headers[name.toLowerCase()], getHeaders: () => ({ ...headers }),
    getResponseTime: () => result.elapsed
  }
}

function variables({ runtime, environment, collection, locals, masked = [] }) {
  const vars = new Map(runtime)
  const env = new Map(environment)
  const shared = new Map(collection)
  const all = new Map([...collection, ...environment])
  for (const name of masked) all.delete(name)
  for (const [name, value] of locals) all.set(name, value)
  function interpolate(value, depth = 0) {
    if (depth > 32) throw Error()
    if (typeof value !== 'string') return value
    return value.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (token, key) => {
      if (!vars.has(key) && !all.has(key)) throw Error()
      return interpolate(vars.has(key) ? vars.get(key) : all.get(key), depth + 1)
    })
  }
  function get(map, key) { return interpolate(map.get(key)) }
  const bru = {
    getVar: key => get(vars, key), getAllVars: () => Object.fromEntries(vars),
    hasVar: key => vars.has(key), deleteVar: key => vars.delete(key),
    setVar(key, value) {
      if (typeof key !== 'string' || !/^[\w.-]+$/.test(key) || value === undefined) throw Error()
      vars.set(key, value)
    },
    getEnvVar: key => get(env, key), getAllEnvVars: () => Object.fromEntries(env),
    getCollectionVar: key => get(shared, key), interpolate: value => interpolate(value)
  }
  return { bru, vars }
}

export async function run(input) {
  const { bru, vars } = variables(input)
  const { req, deleted } = requestApi(input.request)
  const res = responseApi(input.response)
  const checks = []
  const pending = []
  const collect = Test({
    addResult({ description, status }) { checks.push({ name: String(description), passed: status === 'pass' }) }
  }, { AssertionError })
  const test = (name, callback) => {
    const task = collect(name, callback)
    pending.push(task)
    return task
  }
  const console = { log() {}, info() {}, warn() {}, error() {}, debug() {} }
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  let failed = false
  for (const source of input.sources) {
    try {
      const script = new AsyncFunction('req', 'res', 'bru', 'test', 'expect', 'assert', 'console',
        '"use strict";\n' + source)
      await script(req, res, bru, test, expect, assert, console)
    } catch {
      if (!input.response) throw Error()
      failed = true
    }
    while (pending.length) await Promise.all(pending.splice(0))
    if (failed) break
  }
  return JSON.stringify({
    runtime: Array.from(vars), checks, failed, request: {
      ...input.request, headers: Object.entries(req.headers), deleted: [...deleted], method: req.method, url: req.url
    }
  })
}
