import assert from 'node:assert/strict'

// Match the production React build selected by react-nona-compat/build.
process.env.NODE_ENV = 'production'
const { createElement: h, useLayoutEffect, useState } = await import('react')
const { mount } = await import('../src/index.js')

function fixture(failure) {
  const error = new Error('Failure in ' + failure)
  const widgets = new Set()
  let win
  let disposals = 0
  let opens = 0
  function fail(stage) {
    if (failure === stage) throw error
  }
  class Element {
    constructor(kind, props, children) {
      if (kind === 'column') fail('element')
      this.kind = kind
      this.props = props
      this.children = children
      widgets.add(this)
    }
    on(name, callback) {
      fail('listener')
      this[name] = callback
      return () => { delete this[name] }
    }
    update(patch) {
      assert.ok(widgets.has(this))
      this.props = { ...this.props, ...patch }
    }
    setChildren(children) { this.children = children }
    dispose() {
      if (!widgets.has(this)) return
      assert.ok(!this.input && !this.activate, 'Listener retained at disposal')
      widgets.delete(this)
      for (const child of this.children) child.dispose()
    }
  }
  class Window {
    constructor({ onEvent }) { win = this; this.onEvent = onEvent }
    setRoot(root) {
      fail('setRoot')
      this.root = root
      return this
    }
    open() { fail('open'); opens++ }
    dispose() {
      disposals++
      this.root?.dispose()
    }
  }
  return {
    gui: { Window, Element }, error, fail,
    get window() { return win },
    check() {
      assert.equal(opens, failure ? 0 : 1)
      assert.equal(disposals, 1)
      assert.equal(widgets.size, 0)
    }
  }
}

for (const stage of ['props', 'render', 'listener', 'element', 'setRoot', 'open']) {
  const f = fixture(stage)
  let mounted = 0, cleaned = 0
  function Example() {
    f.fail('render')
    useLayoutEffect(() => {
      mounted++
      return () => { cleaned++ }
    }, [])
    return h('column', null, h('button', null, 'OK'))
  }
  assert.throws(() => mount(f.gui, Example, {
    props() { f.fail('props'); return {} }
  }), error => error === f.error)
  assert.equal(mounted, ['props', 'render'].includes(stage) ? 0 : 1)
  assert.equal(cleaned, mounted)
  f.check()
}

const f = fixture()
let edits = 0
function Controls() {
  const [locked, setLocked] = useState(true)
  const [value, setValue] = useState('original')
  const field = { value, readOnly: locked, onChange(event) {
    edits++
    setValue(event.target.value)
  } }
  return h('row', { panel: locked },
    h('input', field),
    h('input', { ...field, type: 'password' }),
    h('textarea', field),
    h('button', { onClick: () => setLocked(!locked) }, 'Toggle'))
}
const app = mount(f.gui, Controls)
const [panel] = f.window.root.children
const [entry, password, multiline, toggle] = panel.children
assert.equal(entry.props.enabled, false)
assert.equal(password.props.enabled, false)
assert.equal(multiline.props.enabled, true)
assert.equal(multiline.props.editable, false)
for (const field of [entry, password, multiline]) field.input({ text: 'ignored' })
assert.equal(edits, 0)
assert.equal(panel.props.padding, 12)
toggle.activate()
assert.equal(panel.props.background, '#00000000')
assert.equal(panel.props.padding, 0)
assert.equal(panel.props.radius, 0)
assert.equal(entry.props.enabled, true)
assert.equal(password.props.enabled, true)
assert.equal(multiline.props.editable, true)
entry.props.text = 'updated'
entry.input({ text: 'updated' })
assert.equal(edits, 1)
assert.equal(multiline.props.text, 'updated')
toggle.activate()
assert.equal(entry.props.enabled, false)
assert.equal(password.props.enabled, false)
assert.equal(multiline.props.editable, false)
assert.equal(panel.props.padding, 12)
assert.equal(panel.props.radius, 8)
assert.equal(panel.props.background, '#edf5f6')
f.window.onEvent({ type: 'close' })
app.unmount()
f.check()
console.log('PASS renderer startup cleanup, read-only controls and panel updates')
