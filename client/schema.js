import { buildClientSchema, getIntrospectionQuery, getVariableValues, parse, validate, visit } from 'graphql'
import {
  getAvailableRootTypes, getFieldChildren, getRootFields,
  generateQueryString, getInputObjectFields, parseQueryToState, validateQueryForSync
} from './upstream/packages/bruno-app/src/utils/graphql/queryBuilder.js'
import { fetchResponse, traceAllowed } from './http.js'
import { resolveRequest } from './environment.js'
import { checkEditorText } from './bru.js'
import { variablesText } from './graphql.js'

const limit = 8 * 1024 * 1024
function invalid(message) {
  const error = new Error(message)
  error.code = 'BRU_INVALID'
  throw error
}

// A schema often exceeds the response preview. Keep it separate from the
// history store and never attach the user's mutation or variables to this POST.
export async function introspect(draft, environment, variables, trace, signal) {
  const request = resolveRequest({
    ...draft, method: 'POST', bodyType: 'graphql',
    body: getIntrospectionQuery(), graphqlVariables: ''
  }, environment, variables)
  if (trace && !traceAllowed(request)) invalid('Trace requires a local schema without credentials.')
  const response = await fetchResponse(request, signal)
  if (response.status !== 200 || !response.body) {
    if (response.body) await response.body.cancel()
    invalid('Cannot load schema. HTTP ' + response.status)
  }
  const reader = response.body.getReader()
  const parts = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        invalid('Schema exceeds the 8 MiB limit.')
      }
      parts.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  let data
  try {
    const { Buffer } = process.getBuiltinModule('node:buffer')
    data = JSON.parse(Buffer.concat(parts).toString('utf8'))
  } catch { invalid('The schema response is not valid JSON.') }
  if (!data?.data?.__schema || data.errors?.length) invalid('GraphQL introspection failed. Check access and endpoint settings.')
  try {
    const schema = buildClientSchema(data.data)
    const roots = getAvailableRootTypes(schema).filter(type => type !== 'Subscription')
    if (roots.length) return { schema, roots }
  } catch { /* Do not print arbitrary server text in a control label. */ }
  invalid('Cannot read this GraphQL schema.')
}

export function startSelection(schema, draft) {
  const empty = { selections: new Set(), enabledArgs: new Set(), argValues: new Map() }
  if (!draft.body.trim()) return empty
  // The upstream tree indexes fields by path. It cannot distinguish two
  // aliased operations or preserve directives and named fragments.
  const blocked = { ...empty, resetRequired: true }
  try {
    const doc = parse(draft.body, { maxTokens: 10000 })
    if (doc.definitions.length !== 1 || doc.definitions[0].operation === 'subscription' ||
        !validateQueryForSync(draft.body).valid) return blocked
    let lossy = false
    visit(doc, {
      Field(node) { if (node.alias) lossy = true },
      Directive() { lossy = true },
      FragmentSpread() { lossy = true },
      VariableDefinition(node) { if (node.defaultValue) lossy = true },
      SelectionSet(node) {
        const names = node.selections.filter(n => n.kind === 'Field').map(n => n.name.value)
        if (new Set(names).size !== names.length) lossy = true
      }
    })
    const vars = variablesText(draft.graphqlVariables)
    if (lossy || !JSON.parse(vars) || draft.body.includes('{{')) return blocked
    return parseQueryToState(draft.body, schema, vars) || blocked
  } catch { return blocked }
}

// Keep a finite list for recursive input types. Each leaf enables all its
// parents so Bruno can construct the corresponding GraphQL input expression.
export function argumentsFor(field) {
  const result = []
  function walk(input, path, prefix, parents, types) {
    if (result.length >= 256) return
    const key = path + '.' + input.name
    const name = prefix + input.name
    if (!input.isInputObject) {
      result.push({ ...input, key, name, parents })
      return
    }
    if (types.includes(input.namedType) || parents.length >= 8 || input.isList) return
    for (const child of getInputObjectFields(input.namedType)) {
      walk(child, key, name + '.', [...parents, key], [...types, input.namedType])
    }
  }
  for (const arg of field?.args || []) walk(arg, field.path, '', [], [])
  return result
}

export function children(schema, root, ancestors) {
  const parent = ancestors.at(-1)
  if (!parent) return getRootFields(schema, root)
  const next = getFieldChildren(parent.namedType, parent.path)
  return next.unionTypes ?? next.fields
}

export function toggle(selected, ancestors, field) {
  const selections = new Set(selected.selections)
  const enabledArgs = new Set(selected.enabledArgs)
  if (selections.has(field.path)) {
    for (const key of selections) if (key === field.path || key.startsWith(field.path + '.')) selections.delete(key)
  } else {
    for (const parent of [...ancestors, field]) {
      selections.add(parent.path)
      for (const arg of parent.args || []) {
        if (arg.isRequired) enabledArgs.add(parent.path + '.' + arg.name)
      }
    }
  }
  return { ...selected, selections, enabledArgs }
}

export function buildSelection(schema, root, state) {
  if (state.resetRequired) return { error: 'Cannot import this draft safely. Reset fields to build a new operation.' }
  try {
    const result = generateQueryString(state.selections, state.argValues, schema, root, state.enabledArgs)
    if (!result.query) return { error: 'Select fields for the operation.' }
    const document = parse(result.query, { maxTokens: 10000 })
    const errors = validate(schema, document, undefined, { maxErrors: 3 })
    if (errors.length) return { error: 'Check selections and required arguments.', body: result.query }
    // The upstream generator uses parseInt/parseFloat and Boolean coercion.
    // Reject incomplete input before it can silently change a mutation.
    const valid = (arg, raw) => {
      if (arg.namedType.name === 'Int') return /^-?(0|[1-9]\d*)$/.test(raw)
      if (arg.namedType.name === 'Float') return /^-?(0|[1-9]\d*)(\.\d+)?([Ee][+-]?\d+)?$/.test(raw) && Number.isFinite(Number(raw))
      if (arg.isBoolean) return raw === 'false' || raw === 'true' || typeof raw === 'boolean'
      return true
    }
    function checkFields(ancestors) {
      for (const field of children(schema, root, ancestors)) {
        if (!state.selections.has(field.path)) continue
        for (const arg of argumentsFor(field)) {
          if (!state.enabledArgs.has(arg.key) || !state.argValues.has(arg.key)) continue
          const raw = state.argValues.get(arg.key)
          if (arg.isList && typeof raw === 'string' && raw.startsWith('[')) return false
          if (!(Array.isArray(raw) ? raw : [raw]).every(v => valid(arg, v))) return false
        }
        if (!field.isLeaf && (ancestors.length >= 20 || !checkFields([...ancestors, field]))) return false
      }
      return true
    }
    if (!checkFields([])) return { error: 'Check argument types or selection depth.' }
    const checked = getVariableValues(schema, document.definitions[0].variableDefinitions || [],
      result.variables, { maxErrors: 3 })
    if (checked.errors?.length) return { error: 'Enter values for the required arguments.', body: result.query }
    const graphqlVariables = JSON.stringify(result.variables, null, 2)
    checkEditorText(result.query, true)
    checkEditorText(graphqlVariables, true)
    return { body: result.query, graphqlVariables }
  } catch { return { error: 'Select child fields or simplify this operation.' } }
}
