// Bundle the pinned framing implementation only. The full Node client
// relies on private Node socket fields that are absent on Nona.
export { default as Receiver } from '../node_modules/ws/lib/receiver.js'
export { default as Sender } from '../node_modules/ws/lib/sender.js'
