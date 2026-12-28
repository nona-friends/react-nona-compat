import { collectionTree, loadCollection } from './collection.js'
import { encodeBru } from './bru.js'
import { encodeEnvironment } from './environment.js'
import { importBruno, exportBruno, readConfig } from './bruno-json.js'
import { importPostman, exportPostman } from './postman.js'
import { destination, fileProblem, writePrivate } from './private-file.js'

const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')
const encoder = new TextEncoder()
const limit = 16 * 1024 * 1024

function createDirectory(folder) {
  fs.mkdirSync(folder, { mode: 0o700 })
  try {
    if (process.platform !== 'win32') {
      // Nona 0.38 ignores mkdirSync's mode. Restrict the empty directory
      // before storing a single file, including when umask is permissive.
      fs.chmodSync(folder, 0o700)
      if ((fs.lstatSync(folder).mode & 0o777) !== 0o700) throw Error()
    }
  } catch {
    fs.rmdirSync(folder)
    throw fileProblem('Could not create a private directory on this filesystem.')
  }
}

function checkParent(root) {
  for (let dir = path.dirname(root); ; dir = path.dirname(dir)) {
    if (['bruno.json', 'opencollection.yml', 'opencollection.yaml'].some(name =>
      fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false }))) {
      throw fileProblem('Choose a destination outside existing collections.')
    }
    if (path.dirname(dir) === dir) return
  }
}

export function readCollectionFile(file) {
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.nlink > 1 || stat.size > limit) throw fileProblem('Choose a regular JSON file up to 16 MiB.')
  const bytes = fs.readFileSync(file)
  if (bytes.length > limit) throw fileProblem('Collection JSON exceeds 16 MiB.')
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  const encoded = encoder.encode(text)
  if (encoded.length !== bytes.length || encoded.some((v, i) => v !== bytes[i])) throw fileProblem('Expected UTF-8 JSON.')
  return text
}

function inspect(tree) {
  if (!tree?.name?.trim() || !tree.name.isWellFormed() || /[\x00-\x1f]/.test(tree.name) ||
      tree.name.length > 1024) throw fileProblem('Invalid collection name.')
  const info = { name: tree.name, folders: 0, requests: 0, scripts: 0, environments: tree.environments?.length || 0 }
  function walk(node, depth) {
    if ((!node.request && depth > 32) || info.requests + info.folders >= 5000) {
      throw fileProblem('Use up to 32 folder levels and 5,000 items.')
    }
    const data = node.request || node
    if (data.scripts) info.scripts += Object.values(data.scripts).filter(Boolean).length
    if (node.request) info.requests++
    else {
      if (depth) info.folders++
      for (const item of node.items) walk(item, depth + 1)
    }
  }
  walk(tree, 0)
  return info
}

// Discovery orders children by sequence and name, and display names may be
// duplicated. Compare complete scopes, not a flat count or a name lookup.
// Keep this comparison private: headers may contain literal credentials.
function sameHeaderScopes(before, after) {
  const ids = new Map()
  function identify(node) {
    const request = node.request
    const rows = (request || node).headers ?? []
    const children = request ? null : node.items.map(identify).sort((a, b) => a - b)
    const key = JSON.stringify([node.name, children, request?.method, request?.url,
      rows.map(({ name, value, enabled }) => [name, value, enabled]), request?.omitHeaders ?? []])
    if (!ids.has(key)) ids.set(key, ids.size)
    return ids.get(key)
  }
  return identify(before) === identify(after)
}

// The label lives in meta.name. A generated, unique filename stays inside
// the target directory, even for duplicates or names such as "GET /items".
function component(name) {
  const clean = name.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '_').replace(/^\.+|[. ]+$/g, '')
  return Array.from(clean).slice(0, 48).join('') || 'Item'
}

function prepare(tree) {
  const files = []
  let total = 0
  function add(name, text) {
    const bytes = encoder.encode(text)
    if (bytes.length > 1024 * 1024 || (total += bytes.length) > 32 * 1024 * 1024) {
      throw fileProblem('Use files up to 1 MiB and a total up to 32 MiB.')
    }
    files.push({ name, bytes })
  }
  function folder(relative, list) {
    const used = new Set(['bruno.json', 'environments', 'mocks', 'node_modules', 'collection.bru', 'folder.bru'])
    for (const [i, item] of list.entries()) {
      const stem = component(item.name)
      const ext = item.request ? '.bru' : ''
      let name = stem + ext
      let n = 1
      while (used.has(name.toLowerCase())) name = stem + '-' + (++n) + ext
      used.add(name.toLowerCase())
      const file = path.join(relative, name)
      const contents = encodeBru(item, item.seq ?? i + 1)
      if (item.request) add(file, contents)
      else {
        files.push({ name: file })
        add(path.join(file, 'folder.bru'), contents)
        folder(file, item.items)
      }
    }
  }
  const control = encodeBru(tree, 1, true)
  if (control) add('collection.bru', control)
  folder('', tree.items)
  if (tree.environments?.length) {
    files.push({ name: 'environments' })
    const names = new Set()
    for (const env of tree.environments) {
      const name = env.name
      if (name !== component(name) || name !== name.trim() || names.has(name.toLowerCase()) ||
          ['folder','collection'].includes(name.toLowerCase())) throw fileProblem('Invalid or duplicate environment name.')
      names.add(name.toLowerCase())
      add(path.join('environments', name + '.bru'), encodeEnvironment(env))
    }
  }
  // Write bruno.json last, so no incomplete directory looks like a collection.
  add('bruno.json', JSON.stringify({ version: '1', name: tree.name, type: 'collection',
    ignore: ['node_modules', '.git'], scripts: { flow: tree.scriptFlow || 'sandwich' } }, null, 2) + '\n')
  return files
}

export function planImport(source) {
  if (typeof source !== 'string' || encoder.encode(source).length > limit) throw fileProblem('Expected JSON up to 16 MiB.')
  let data
  try { data = JSON.parse(source.replace(/^\ufeff/, '')) }
  catch { throw fileProblem('Invalid collection JSON.') }
  const postman = !!(data?.info?.schema || data?.collection?.info?.schema)
  const tree = postman ? importPostman(data) : importBruno(data)
  const info = inspect(tree)
  const files = prepare(tree)
  return {
    info, format: postman ? 'Postman' : 'Bruno', suggested: component(tree.name),
    save(parent, name) {
      const root = destination(parent, name)
      checkParent(root)
      createDirectory(root)
      const created = []
      try {
        for (const item of files) {
          const file = path.join(root, item.name)
          if (item.bytes) writePrivate(file, item.bytes)
          else createDirectory(file)
          created.push({ file, directory: !item.bytes })
        }
        const snapshot = loadCollection(root)
        if (snapshot.skipped || snapshot.requests.some(item => item.blockedReason) ||
            snapshot.requests.length !== info.requests || snapshot.environments.length !== info.environments) {
          throw fileProblem('Could not reopen all imported requests.')
        }
        const reopened = collectionTree(root)
        if (JSON.stringify(inspect(reopened)) !== JSON.stringify(info) || !sameHeaderScopes(tree, reopened)) {
          throw fileProblem('Collection verification failed.')
        }
        return root
      } catch (error) {
        // Only undo paths that this import created. Never remove entire trees.
        for (const { file, directory } of created.reverse()) {
          try { if (directory) fs.rmdirSync(file); else fs.unlinkSync(file) } catch {}
        }
        try { fs.rmdirSync(root) } catch {}
        if (fs.existsSync(root)) throw fileProblem('Incomplete import. Check the new directory before retrying.')
        throw error
      }
    }
  }
}

export function planExport(directory, postman) {
  const tree = collectionTree(directory, readConfig)
  const info = inspect(tree)
  if (postman && info.environments) throw fileProblem('Postman collections cannot contain environments. Use Bruno JSON.')
  const data = postman ? exportPostman(tree, { inRunnerOrder: true }) : exportBruno(tree)
  const json = JSON.stringify(data, null, 2) + '\n'
  const bytes = encoder.encode(json)
  if (bytes.length > limit) throw fileProblem('Collection JSON exceeds 16 MiB.')
  return {
    info, format: postman ? 'Postman v2.1' : 'Bruno', suggested: component(tree.name) +
      (postman ? '.postman_collection.json' : /^bruno$/i.test(component(tree.name)) ? '.collection.json' : '.json'),
    save(parent, name) {
      if (!/\.json$/i.test(name)) throw fileProblem('Choose a new .json filename.')
      if (/^bruno\.json$/i.test(name)) throw fileProblem('The name bruno.json is reserved for collection settings.')
      const file = destination(parent, name)
      writePrivate(file, bytes)
      return file
    }
  }
}
