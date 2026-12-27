import { mount } from './src/index.js'
import Demo from './client/App'
import Request from './client/Request'
import Collection from './client/Collection.jsx'

const args = process.argv
const demo = args.includes('--demo')
const trace = args.includes('--trace')
const requestAt = args.indexOf('--request')
const path = requestAt === -1 ? '' : args[requestAt + 1]
const collectionAt = args.indexOf('--collection')
const directory = collectionAt < 0 ? '' : args[collectionAt + 1]
const envAt = args.indexOf('--environment')
const preferred = envAt < 0 ? '' : args[envAt + 1]
const timeoutAt = args.indexOf('--timeout')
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

function Client() {
  if (directory) return <Collection directory={directory} preferred={preferred} timeout={timeout} trace={trace} />
  return <Request path={path} timeout={timeout} trace={trace} />
}

mount(process.getBuiltinModule('nona:gui'), demo ? Demo : Client, {
  title: demo ? 'Bruno | Header inspector' : 'Bruno | HTTP client',
  width: demo ? 940 : directory ? 1190 : 970,
  height: demo ? 620 : 740,
  minWidth: demo ? 780 : directory ? 1110 : 880,
  minHeight: demo ? 600 : 700,
  trace
})
