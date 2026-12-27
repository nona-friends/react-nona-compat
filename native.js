import { mount } from './src/index.js'
import Demo from './client/App'
import Request from './client/Request'

const args = process.argv
const demo = args.includes('--demo')
const trace = args.includes('--trace')
const requestAt = args.indexOf('--request')
const path = requestAt === -1 ? '' : args[requestAt + 1]
const timeoutAt = args.indexOf('--timeout')
const timeout = timeoutAt === -1 ? 15000 : Number(args[timeoutAt + 1])
if (requestAt !== -1 && (!path || path.startsWith('--') || demo)) {
  throw new Error('Choose --demo or --request <path.bru>')
}
if (!Number.isInteger(timeout) || timeout < 1 || timeout > 300000) {
  throw new Error('--timeout expects 1 to 300000 milliseconds')
}

function Client() {
  return <Request path={path} timeout={timeout} trace={trace} />
}

mount(process.getBuiltinModule('nona:gui'), demo ? Demo : Client, {
  title: demo ? 'Bruno | Header inspector' : 'Bruno | HTTP client',
  width: demo ? 940 : 970,
  height: demo ? 620 : 740,
  minWidth: demo ? 780 : 880,
  minHeight: demo ? 600 : 700,
  trace
})
