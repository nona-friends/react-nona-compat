# react-nona-compat

This preview runs [Bruno's request header inspector](client/README.md) in a
native GTK window. It combines React 19.0.0, react-reconciler 0.31.0 and
[Nona 0.38.0](https://github.com/nona-friends/nona/releases/tag/v0.38.0).
Edit any of the 100 sample headers, collapse the upstream table and compare
two local replies. The echo runs in memory and sends no HTTP requests.

## Try the client

On Ubuntu 24.04 x86-64 install GTK 4 and fonts. Download the
`client-linux-x64` artifact from a successful [native check](https://github.com/nona-friends/react-nona-compat/actions/workflows/native.yml),
unzip it and run these commands in the extracted directory.

```sh
tar xzf client-linux-x64.tar.gz
sha256sum -c SHA256SUMS
./native
```

The executable needs no Node.js, browser, Electron or developer tools. The
optional `--trace` argument logs visible text, including edits, for the CI fixture.

## Build from source

Use Node.js 26.9.0 for the build, npm and the published Linux x64 Nona 0.38.0
SDK on PATH. Only the last two commands require the SDK or GTK.

```sh
npm ci
npm run prepare:client
npm test
nona build out/client.js --target linux-x64 -o out/native
./out/native
```

The preparation step verifies the pinned Bruno inputs and MIT license.
`npm test` builds both entries, drives the actual React tree through an
in-memory GUI, checks the focused entry's identity and tests cleanup. The
same `out/probe.js` can be compiled for Windows x64 as a headless check.
The hosted workflow builds the pinned Nona source compiler, drives GTK under
Xvfb and saves screenshots, process logs and a checksummed archive.

## Use the renderer

Run `npm pack` to make a local package. In a consumer, install the archive
and use a JSX entry file like this one.

```jsx
import { useState } from 'react'
import { mount } from 'react-nona-compat'

function App() {
  const [n, set] = useState(0)
  return <button onClick={() => set(n + 1)}>Count {n}</button>
}

mount(process.getBuiltinModule('nona:gui'), App, { title: 'Clicks', width: 480, height: 240 })
```

Call `await bundle('entry.jsx', 'app.js')` from a build script that imports
`{ bundle }` from `react-nona-compat/build`. Compile the result with Nona as
above. `mount` returns an object with an idempotent `unmount()`.

The host supports function components, hooks, keyed children, rows, columns,
text, buttons and controlled inputs. A small subset of HTML tags maps to
native containers and labels. Inline button children flatten to a single
label. There is no CSS engine, general DOM, hydration, portal or Suspense
implementation. The sample replaces two SVG icons and the Electron shell.
