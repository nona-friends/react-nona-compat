# react-nona-compat

Build a native GTK window from React components. The **v0.1.0** package
provides a renderer for Nona's `nona:gui` module and a build helper for
JSX. The compiled application runs without a browser or Node.js.

## Install from GitHub Releases

Use the [v0.1.0 release](https://github.com/nona-friends/react-nona-compat/releases/tag/v0.1.0)
archive and its SHA-256 file. This release uses React 19.0.0 and
react-reconciler 0.31.0. Install the same React version in your application
so that components and the renderer share one copy.

The build requires Node.js 22.22.3 or later and npm. The example uses
Node.js 26.9.0 on Ubuntu 24.04 x86-64 with GTK 4.14
(`libgtk-4-1`) and the
[Nona 0.38.0 SDK](https://github.com/nona-friends/nona/releases/tag/v0.38.0)
on your `PATH`. In a new project directory, download the package and
verify the checksum before installing it.

```sh
npm init -y
(
  set -eu
  release=https://github.com/nona-friends/react-nona-compat/releases/download/v0.1.0
  archive=react-nona-compat-0.1.0.tgz
  curl -fLO "$release/$archive"
  curl -fLO "$release/$archive.sha256"
  sha256sum -c "$archive.sha256"
  npm install --save-exact react@19.0.0 "./$archive"
)
```

## Run a counter

Save this component and its entry point in `entry.jsx`.

```jsx
import { useState } from 'react'
import { mount } from 'react-nona-compat'

function App() {
  const [n, set] = useState(0)
  return <button onClick={() => set(n + 1)}>Count {n}</button>
}

mount(process.getBuiltinModule('nona:gui'), App, { title: 'Clicks', width: 480, height: 240 })
```

Save the build step in `build.mjs`.

```js
import { bundle } from 'react-nona-compat/build'

await bundle('entry.jsx', 'app.js')
```

Bundle the application with Node.js, compile it with Nona and run it
in a graphical desktop session.

```sh
node build.mjs
nona build app.js --target linux-x64 -o clicks
./clicks
```

The **Clicks** window opens with **Count 0**. Click the button twice to
see **Count 1** and **Count 2**. Close the window to end the application.

## Mount a component

`mount(gui, Component, options)` takes the Nona GUI module and a component
type. It opens one window and returns an object with an idempotent
`unmount()` method. Closing the window also unmounts the React tree.

Use `title`, `width` and `height` to configure the window. The renderer
handles the window's `onEvent` callback. Pass initial component properties as
a plain `props` object or a function that receives `chooseFile` and
`chooseFolder`. Call the dialog functions after the window opens. Each
returns a promise for an absolute local path, or `null` on dismissal.
Handle rejected promises for native dialog errors.

For example, replace `entry.jsx` with this folder picker and repeat the
build commands.

```jsx
import { useState } from 'react'
import { mount } from 'react-nona-compat'

function App({ chooseFolder }) {
  const [path, setPath] = useState('')
  const [status, setStatus] = useState('')

  async function browse() {
    try {
      const selected = await chooseFolder({ title: 'Choose a folder' })
      if (selected !== null) setPath(selected)
      setStatus(selected === null ? 'Cancelled' : 'Folder selected')
    } catch {
      setStatus('Could not open the folder picker')
    }
  }

  return <column>
    <input aria-label="Folder" value={path} onChange={event => setPath(event.target.value)} />
    <row>
      <button onClick={browse}>Browse</button>
      <button disabled={!path} onClick={() => setPath('')}>Clear</button>
    </row>
    <p hidden={!status}>{status}</p>
  </column>
}

mount(process.getBuiltinModule('nona:gui'), App, {
  title: 'Folder', width: 560, height: 260,
  props: ({ chooseFolder }) => ({ chooseFolder })
})
```

### Supported controls

| JSX | Native behavior |
| --- | --- |
| `column`, `div`, `tbody` | Stack children vertically. |
| `row`, `section`, `tr` | Arrange children horizontally. |
| `table` | Stack rows in a padded panel. Columns do not align across rows automatically. |
| `p`, `text`, `span`, `td` | Display text. `heading` and `hint` select preset styles. |
| `button` | Flatten inline children into one label. `onClick` runs without a DOM event. |
| `input`, `input type="password"` | Show a single line of text or a masked value. `readOnly` disables the native entry. |
| `textarea` | Show editable multiline text. Use `readOnly` for output. |

Use `value` and `onChange` together for controlled text fields. The callback
receives `{ target: { value } }`. Use `aria-label` for the accessible field
name and `disabled` to disable a control. Set `panel` on a row or column
for a padded background. Stable React keys preserve the
identity of retained controls. `hidden` keeps React state while removing
the native subtree. Showing it again creates fresh native controls.

The renderer supports function components and hooks. It provides a small
set of native elements. Browser APIs, CSS, hydration, portals and Suspense
are outside this version's scope. Components that require DOM nodes need
a native implementation.

## Bundle dependencies

`bundle(entry, outfile, alias = {}, options = {})` returns a promise for
the esbuild result and writes a production IIFE bundle with automatic JSX.
The third argument maps module names to replacements. The optional fourth
argument accepts `builtins`, `inject` and `define`. For example, a dependency
that imports `node:buffer` or calls `require('crypto')` can use this build step.

```js
import { bundle } from 'react-nona-compat/build'

await bundle('entry.jsx', 'app.js', {}, { builtins: ['buffer', 'crypto'] })
```

List bare module names in `builtins`. Each must exist in the target Nona
runtime. The helper resolves the listed imports through
`process.getBuiltinModule` and bundles ordinary dependencies with esbuild.
It sets `process.env.NODE_ENV` to `"production"`.

## Source and verification

- [Release notes](https://github.com/nona-friends/react-nona-compat/blob/v0.1.0/CHANGELOG.md)
- [Renderer source](https://github.com/nona-friends/react-nona-compat/tree/v0.1.0/src)
- [Isolated package consumer](https://github.com/nona-friends/react-nona-compat/blob/v0.1.0/ci/consumer.mjs)
- [Bruno integration test project](https://github.com/nona-friends/react-nona-compat/blob/v0.1.0/docs/test-project.md)

The Bruno test project and its helper programs stay in the repository.
The package includes the renderer and build helper.
