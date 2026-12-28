import { mount } from './src/index.js'
import { useState } from 'react'
import Demo from './client/App'
import Request from './client/Request'
import Collection from './client/Collection.jsx'
import { loadAuthority } from './client/socket.js'

const args = process.argv
const demo = args.includes('--demo')
const trace = args.includes('--trace')
const requestAt = args.indexOf('--request')
const path = requestAt === -1 ? '' : args[requestAt + 1]
const collectionAt = args.indexOf('--collection')
const directory = collectionAt < 0 ? '' : args[collectionAt + 1]
const envAt = args.indexOf('--environment')
const preferred = envAt < 0 ? '' : args[envAt + 1]
const historyAt = args.indexOf('--history')
const historyPath = historyAt < 0 ? '' : args[historyAt + 1]
const timeoutAt = args.indexOf('--timeout')
function localPath(option, extension = '') {
  const index = args.indexOf(option)
  if (index === -1) return ''
  const value = args[index + 1]
  if (!value?.startsWith('/') || !value.endsWith(extension)) throw new Error(option + ' requires an absolute path' + (extension ? ' to a ' + extension + ' file' : ''))
  return value
}
const schema = localPath('--grpc-proto', '.proto')
const imports = localPath('--grpc-import')
const grpcCa = localPath('--grpc-ca')
const ca = grpcCa ? loadAuthority(grpcCa, '--grpc-ca').join('\n') : undefined
const caAt = args.indexOf('--ws-ca')
const socketCa = caAt < 0 ? undefined : loadAuthority(args[caAt + 1])
const timeout = timeoutAt === -1 ? 15000 : Number(args[timeoutAt + 1])
if (requestAt !== -1 && (!path || path.startsWith('--') || demo)) {
  throw new Error('Choose --demo or --request <path.bru>')
}
if ((collectionAt >= 0 && (!directory || directory.startsWith('--') || demo || path)) ||
    (envAt >= 0 && (!preferred || preferred.startsWith('--') || !directory))) {
  throw new Error('Use --collection <directory> with an optional --environment <name>')
}
if (!Number.isInteger(timeout) || timeout < 1 || timeout > 300000) {
  throw new Error('--timeout expects 1 to 300000 milliseconds')
}
if (historyAt >= 0 && (!historyPath || historyPath.startsWith('--') || trace || !(directory || path))) {
  throw new Error('--history <private-file> requires --request or --collection without --trace')
}

function Client({ chooseFile, chooseFolder }) {
  const [root, setRoot] = useState(() => ({ directory, preferred, version: 0, sessions: new Map() }))
  const workspace = { chooseFile, chooseFolder, open: directory => setRoot({ directory, version: root.version + 1, sessions: new Map() }) }
  const grpc = { schema, imports, ca, chooseFile, chooseFolder, sessions: root.sessions }
  const options = { timeout, trace, historyPath, workspace, socketCa, grpc }
  if (root.directory) return <Collection key={root.version} directory={root.directory} preferred={root.preferred} {...options} />
  return <Request path={path} {...options} />
}

mount(process.getBuiltinModule('nona:gui'), demo ? Demo : Client, {
  title: demo ? 'Bruno | Header inspector' : 'Bruno | API client',
  props: tools => tools,
  width: demo ? 940 : directory ? 1190 : 970,
  height: demo ? 620 : historyPath ? 788 : 740,
  minWidth: demo ? 780 : directory ? 1110 : 880,
  minHeight: demo ? 600 : historyPath ? 748 : 700,
  trace
})
