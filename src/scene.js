const roles = {
  div: 'column', column: 'column', row: 'row', section: 'row',
  table: 'column', tbody: 'column', tr: 'row', td: 'text',
  button: 'button', input: 'entry', textarea: 'textview',
  p: 'text', text: 'text', span: 'text', '#text': 'text'
}

function label(node) {
  if (node.props.hidden) return ''
  if (node.type === '#text') return node.text
  return node.children.map(label).join('')
}

function properties(node, kind) {
  const p = node.props
  if (kind === 'entry' || kind === 'password' || kind === 'textview') {
    const props = {
      text: p.value ?? '', accessibleName: p['aria-label'] ?? '',
      width: p.width ?? 'fill', height: p.height ?? (kind === 'textview' ? 100 : 40),
      // Only a Nona textview has a separate editable property.
      enabled: !p.disabled && (kind === 'textview' || !p.readOnly)
    }
    if (kind === 'textview') props.editable = !p.readOnly
    return props
  }
  if (kind === 'button') {
    return { text: label(node), enabled: !p.disabled, width: p.width ?? 170, height: p.height ?? 40 }
  }
  if (kind === 'text') {
    const heading = p.heading
    return {
      text: label(node), width: p.width ?? 'fill', height: heading ? 38 : p.hint ? 21 : 30,
      fontSize: heading ? 21 : p.hint ? 14 : 16, lineHeight: heading ? 30 : p.hint ? 20 : 24,
      color: heading ? '#124549' : p.hint ? '#486878' : '#203447'
    }
  }
  if (node.type === 'table') {
    return { background: '#edf5f6', padding: 10, radius: 8, align: 'stretch' }
  }
  return { gap: kind === 'row' ? 10 : 6, align: 'stretch', width: p.width ?? 'fill',
    background: p.panel ? '#edf5f6' : '#00000000', padding: p.panel ? 12 : 0, radius: p.panel ? 8 : 0 }
}

// A framework node keeps its Element across commits, including focused entries.
// Bind the callbacks once and read current props whenever the native event fires.
export function scene(gui, options) {
  const { trace, ...windowOptions } = options
  let live = []
  let closed = false
  let opened = false
  let attached = false
  let dispatch
  let destroy
  const root = { type: 'column', props: {}, children: [] }
  const win = new gui.Window({
    ...windowOptions,
    onEvent(event) { if (event.type === 'close') unmount() }
  })

  function sync(node, seen) {
    const kind = node.type === 'input' && node.props.type === 'password' ? 'password' : roles[node.type]
    if (typeof kind !== 'string') throw new Error('Unsupported element ' + node.type)
    const props = properties(node, kind)
    if (node === root) {
      props.padding = 20
      props.background = '#ffffff'
      props.height = 'fill'
    }
    const children = []
    if (kind === 'column' || kind === 'row') {
      for (const child of node.children) {
        if (child.props.hidden || child.type === '#anchor' || (child.type === '#text' && !child.text.trim())) continue
        children.push(sync(child, seen))
      }
    }

    if (node.widget && node.kind !== kind) {
      if (node.off) node.off()
      node.widget.dispose()
      node.widget = null
    }
    seen.push(node)
    if (!node.widget) {
      node.widget = new gui.Element(kind, props, children)
      const widget = node.widget
      if (kind === 'button') node.off = node.widget.on('activate', () => {
        if (!closed && node.widget === widget && !node.props.disabled && node.props.onClick) {
          dispatch(() => node.props.onClick())
        }
      })
      if (kind === 'entry' || kind === 'password' || kind === 'textview') node.off = node.widget.on('input', event => {
        if (closed || node.widget !== widget || node.props.readOnly || node.props.disabled) return
        node.previous.text = event.text
        const change = node.props.onChange
        dispatch(() => { if (change) change({ target: { value: event.text } }) })
      })
    } else {
      const patch = {}
      for (const key of Object.keys(props)) {
        if (props[key] !== node.previous[key]) patch[key] = props[key]
      }
      if (Object.keys(patch).length) node.widget.update(patch)
      if (children.length !== node.last.length || children.some((c, i) => c !== node.last[i])) {
        node.widget.setChildren(children)
      }
    }
    node.previous = props
    node.last = children
    node.kind = kind
    return node.widget
  }

  function report() {
    // Log control names instead of editable values. Multiline output must
    // stay on one line so server text cannot impersonate control records.
    const visible = live.filter(n => n.previous.text &&
      n.kind !== 'entry' && n.kind !== 'password' && (n.kind !== 'textview' || n.props.readOnly))
    console.log('VIEW ' + visible.map(n => n.previous.text.slice(0, 1024)
      .replace(/\r/g, '\\r').replace(/\n/g, '\\n')).join('|'))
    for (const n of live) {
      const input = n.kind === 'entry' || n.kind === 'password' || (n.kind === 'textview' && !n.props.readOnly)
      if (n.kind !== 'button' && !input) continue
      const b = n.widget.bounds
      console.log('CONTROL ' + Math.round(b.x + b.width / 2) + ' ' +
        Math.round(b.y + b.height / 2) + ' ' +
        (input ? 'entry ' + n.previous.accessibleName : 'button ' + n.previous.text))
    }
  }

  function commit() {
    if (closed) return
    const seen = []
    // Before setRoot succeeds the window owns none of these widgets.
    // Track even a partial first tree if construction or binding fails.
    if (!opened) live = seen
    sync(root, seen)
    for (const old of live) {
      if (seen.includes(old)) continue
      if (old.off) old.off()
      old.widget.dispose()
      old.off = old.widget = old.previous = old.last = null
    }
    live = seen
    if (opened && trace) report()
  }

  function unmount() {
    if (closed) return
    closed = true
    try {
      destroy?.()
    } finally {
      try {
        for (const n of live) if (n.off) n.off()
        if (!attached) {
          for (let i = live.length - 1; i >= 0; i--) live[i].widget?.dispose()
        }
      } finally {
        live = []
        win.dispose()
        if (trace) console.log('CLOSED')
      }
    }
  }

  function open(run, teardown) {
    dispatch = run
    destroy = teardown
    commit()
    win.setRoot(root.widget)
    attached = true
    win.open()
    opened = true
    if (trace) {
      report()
      console.log('READY')
    }
    return { unmount }
  }

  function chooseFile(options) {
    if (!opened || closed) throw new Error('File selection requires an open window')
    return win.chooseFile(options)
  }
  function chooseFolder(options) {
    if (!opened || closed) throw new Error('Folder selection requires an open window')
    return win.chooseFolder(options)
  }
  return { root, commit, open, unmount, chooseFile, chooseFolder }
}
