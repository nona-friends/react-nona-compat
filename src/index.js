import { createElement, createContext } from 'react'
import reconciler from 'react-reconciler'
import { ConcurrentRoot, DefaultEventPriority, NoEventPriority } from 'react-reconciler/constants.js'
import { scene } from './scene.js'

function remove(parent, child) {
  const i = parent.children.indexOf(child)
  if (i !== -1) parent.children.splice(i, 1)
}
function insert(parent, child, before) {
  remove(parent, child)
  const i = parent.children.indexOf(before)
  if (i === -1) parent.children.push(child)
  else parent.children.splice(i, 0, child)
}
function noop() {}
function no() { return false }
function identity(value) { return value }
function fail(error) { throw error }

export function mount(gui, Component, options = {}) {
  const { props = {}, ...windowOptions } = options
  const host = scene(gui, windowOptions)
  try {
    return mountComponent(host, Component, props)
  } catch (error) {
    try { host.unmount() } catch { /* Preserve the original startup error. */ }
    throw error
  }
}

function mountComponent(host, Component, props) {
  const initial = typeof props === 'function'
    ? props({ chooseFile: host.chooseFile, chooseFolder: host.chooseFolder }) : props
  const context = {}
  let priority = NoEventPriority
  let starting = true
  let failure
  // React rethrows exceptions from its error callback on a timer. Report an
  // initial render failure synchronously before opening an empty window.
  function uncaught(error) {
    if (!starting) throw error
    failure = { error }
  }
  const renderer = reconciler({
    rendererVersion: '0.1.0',
    rendererPackageName: 'react-nona-compat',
    isPrimaryRenderer: true,
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    getRootHostContext: () => context,
    getChildHostContext: identity,
    getPublicInstance: identity,
    prepareForCommit: () => null,
    // Let open() own the first native commit, including partial cleanup
    // if a widget constructor throws. React has finished its commit by then.
    resetAfterCommit: () => { if (!starting) host.commit() },
    createInstance: (type, props) => ({ type, props, children: [] }),
    createTextInstance: text => ({ type: '#text', text, children: [], props: {} }),
    shouldSetTextContent: no,
    finalizeInitialChildren: no,
    appendInitialChild: insert,
    appendChild: insert,
    appendChildToContainer: insert,
    insertBefore: insert,
    insertInContainerBefore: insert,
    removeChild: remove,
    removeChildFromContainer: remove,
    clearContainer: parent => { parent.children = [] },
    commitTextUpdate: (node, previous, text) => { node.text = text },
    commitUpdate: (node, type, oldProps, props) => { node.props = props },
    detachDeletedInstance: noop,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,
    noTimeout: -1,
    supportsMicrotasks: true,
    scheduleMicrotask: fn => Promise.resolve().then(fn),
    setCurrentUpdatePriority: value => { priority = value },
    getCurrentUpdatePriority: () => priority,
    resolveUpdatePriority: () => priority || DefaultEventPriority,
    maySuspendCommit: no,
    shouldAttemptEagerTransition: no,
    HostTransitionContext: createContext(null),
    NotPendingTransition: null
  })

  const root = renderer.createContainer(host.root, ConcurrentRoot, null, false, null, '', uncaught, fail, fail, null)
  function render(element) {
    renderer.updateContainerSync(element, root, null, null)
    renderer.flushSyncWork()
  }
  render(createElement(Component, initial))
  if (failure) throw failure.error
  starting = false
  return host.open(fn => {
    renderer.flushSyncFromReconciler(fn)
    // A controlled input can reject an edit without scheduling a React commit.
    host.commit()
  }, () => render(null))
}
