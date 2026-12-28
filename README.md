# react-nona-compat

This preview runs a [Bruno API client](client/README.md) in a
native GTK window. It combines React 19.0.0, react-reconciler 0.31.0 and
[Nona 0.38.0](https://github.com/nona-friends/nona/releases/tag/v0.38.0).
Open a `bruno.json` collection, an existing `.bru` request or a blank editor.
Select an environment, edit template variables and send real HTTP requests.
Choose [authentication](client/README.md#authentication) per request or
inherit Basic, Bearer or an API key from a folder or collection. The
[GTK check](ci/auth.sh) verifies the actual header and query string at a
private HTTP service, including an edited key after a restart.
Open a GraphQL schema, build a nested operation with Bruno's original
query builder and edit JSON variables. See [GraphQL](client/README.md#graphql).
Run a selection by tag and inspect failed assertions. The
[compatibility matrix](docs/compatibility.md) tracks remaining work, including
OpenCollection YAML, the remaining script APIs, OAuth and other protocols.

Use [Scopes](client/README.md#scopes) to edit collection and folder
credentials, variables and headers. The [GTK scenario](ci/scopes.sh) changes a
collection API key through a variable, creates a folder override and checks
the headers received by a local server. If a request changes on disk while
you edit its settings, [resolve the conflict](client/README.md#reload-and-recover-drafts)
without discarding unrelated drafts.

![Editing a folder's authentication and variables in Scopes](docs/scopes.png)

Open [Header rules](client/README.md#header-rules) to see which file
supplies each inherited header. In HTTP and GraphQL requests, you can
omit automatic headers while keeping explicit values. For example, a
folder's `Accept` still reaches the server after you omit the default.
The [GTK scenario](ci/headers.sh) uses Bruno's nested collection and
pre-request scripts with a [local HTTP service](ci/headers.py).

![Inherited header source and HTTP defaults in Header rules](docs/header-rules.png)

Choose [gRPC](client/README.md#grpc) to discover services through server
reflection or a local protobuf schema. Edit metadata, send JSON messages,
inspect responses and trailers, or cancel an active request. The [GTK
scenario](ci/grpc.sh) exercises unary, client streaming, server streaming
and bidirectional calls with a separate HTTP/2 server. It also runs four
of Bruno's original request files against that server.

![A bidirectional gRPC stream in the native Bruno editor](docs/grpc-stream.png)

Choose [WebSocket](client/README.md#websocket) in the scratch editor or
open a saved `.bru` WebSocket request. Send JSON, text or XML, inspect
incoming frames and confirm the negotiated subprotocol. The [GTK test](ci/websocket.sh)
edits a pinned Bruno fixture and checks actual wire bytes after reopening.
The [WSS test](ci/socket-tls.sh) uses a temporary private CA and checks a
successful exchange, an untrusted certificate and an IP address mismatch.

![A WebSocket connection with a fragmented UTF-8 reply in Bruno on GTK](docs/websocket.png)

For [server-sent events](client/README.md#server-sent-events), watch messages
arrive, inspect JSON and raw data, and cancel or resend a live request.
The [GTK test](ci/events.sh) keeps the HTTP response open until the first
event appears. It checks socket closure, final events and saved previews
after restarting the native client.

![Bruno inspecting a named JSON event while the stream is open](docs/events.png)

Choose [Body types](client/README.md#forms-and-file-uploads) to send XML,
SPARQL, URL-encoded fields, a binary file or multipart data. The editor and
runner ask before reading local files. The [upload check](ci/uploads.sh)
compares the actual bytes received by an independent server after an edit,
restart, cancellation and selection through the GTK file picker.

![Editing a multipart request with repeated fields in Bruno](docs/multipart.png)

Use [Collections](client/README.md#collection-import-and-export) to preview a
Bruno JSON or Postman collection, create a new folder and export a snapshot.
The [GTK test](ci/transfer.sh) imports a pinned Bruno fixture adapted for a
local service, sends its GET and POST requests and repeats both requests
after each export and reimport. It compares the generated files byte for byte.

![Opening a newly imported Postman collection in GTK](docs/imported.png)

Use [Scripts](client/README.md#scripts-and-tests) to edit request scripts and
run JavaScript tests with Chai. The runner can pass a response value to later
requests. The [GTK scenario](ci/scripts.sh) checks the wire data and shows
both passing and failing results.

![Response assertions and JavaScript checks in the native request editor](docs/scripts-checks.png)

![An edited collection with a real HTTP 201 response in GTK](docs/collection.png)

The [network check](ci/network.sh) runs a separate loopback HTTP service.
It checks the bytes sent after an edit and restart, unique replies, a 422,
cancellation, timeout, recovery and disconnection on close.
It passed on Ubuntu 24.04 in WSL 1 with GTK 4.14.5 and Nona 0.38.0.
The [collection check](ci/collection.sh) also verifies request and environment
edits across restarts, scope precedence, Basic and Bearer authentication,
tag filtering, assertion failures, stopping a run and cancelling during a delay.
It copies a [saved response preview](docs/restored.png) from a new GTK process
and checks the private history file before and after clearing it.
The [GraphQL scenario](ci/graphql.sh) runs against a local GraphQL.js schema.
It checks a partial error, a generated query, an inventory mutation and
introspection denial, then executes two original Bruno requests as a collection.

![Building a nested query with an ID argument in GTK](docs/graphql.png)

## Earlier offline check

The check collapsed and restored the original Headers component, replaced the first value with `nona42`, sent a local echo, advanced to fields 5–8, sent again and expanded the older reply. The second page and the 100-field count are visible below.

![Bruno's native header inspector on Ubuntu with GTK 4](docs/gtk.png)

On December 27, 2026, the headless interaction test passed under Node.js
22.22.3 and as a Nona Windows x64 executable. The GUI was cross-compiled
with Node.js 26.9.0 and [Nona source at 3a78512](https://github.com/nona-friends/nona/tree/3a785121c27273241c9b92d2efe42c8dbde96958).
On Ubuntu 24.04 in WSL 1, the [interaction script](ci/scenario.sh)
passed with GTK 4.14.5, Xvfb, Openbox and xdotool. Alt+F4 closed the window
once and the process exited successfully. The screenshot and ELF digest
refer to this local run. Hosted checks have their own logs.

Local ELF SHA-256 is `2eeeb7c50ed991dec2af1ae3f59ac5c794db19fc807f44500b4c27405413619d`.

## Try the client

On Ubuntu 24.04 x86-64 install GTK 4 and fonts. For Chinese, Japanese and
Korean text, the test desktop uses `fonts-noto-cjk`. Download the
`client-linux-x64` artifact from a successful [native check](https://github.com/nona-friends/react-nona-compat/actions/workflows/native.yml),
unzip it and run these commands in the extracted directory.

```sh
sha256sum -c client-linux-x64.tar.gz.sha256
tar xzf client-linux-x64.tar.gz
sha256sum -c SHA256SUMS
./native
```

Keep the three Linux executables together. The Nona program `native` uses
`bruno-script` for scripts and `bruno-grpc` for gRPC.
They need no Node.js, browser, Electron or developer tools.
Use `./native --collection ./inventory --environment Local` for a collection,
`./native --request ./example.bru` for a standalone request or
`./native --demo` for the old offline inspector. Reserve `--trace` for
synthetic local tests. Responses can contain sensitive data.

For optional response history, use
`./native --request ./example.bru --history "$HOME/.bruno-previews.json"`.
Choose **Save new replies** for the current request only if it is safe to
keep response bodies in plain text. See the [storage limits](client/README.md#response-history).

To review saved replies across a collection, start with
`./native --collection ./examples --history "$HOME/.bruno-previews.json"`.
Open **History**, search for text from a reply or select **Failures only**.
Use **Open request** to return to the current editor without sending anything.
The [GTK check](ci/journal.sh) exercises two windows writing to the same file.

![Five saved replies from two requests in the native history browser](docs/collection-history.png)

## Build from source

Use Node.js 26.9.0 for the build, npm and the published Linux x64 Nona 0.38.0
SDK on PATH. Building the script helper on Ubuntu requires a C compiler,
libc headers, curl, xz-utils, Python 3 and Bash. The gRPC transport builds
with [Go 1.26.12](https://go.dev/dl/) and the pinned [modules](transport/go.mod).
No Go installation is needed on the client machine.

```sh
npm ci
npm run prepare:client
npm test
npm run test:consumer
bash ci/script-host.sh
bash ci/grpc-host.sh
node client/scripts.test.mjs
node client/pinned-uploads.test.mjs
nona build out/client.js --target linux-x64 -o out/native
./out/native
```

The preparation step verifies the pinned Bruno inputs and MIT license.
`npm test` builds both entries, drives the actual React tree through an
in-memory GUI, checks the focused entry's identity, tests cleanup and
exercises file conflicts, round trips, encoding and input limits.
`npm run test:consumer` installs a tarball into a separate temporary project
and builds the README example. The
same `out/probe.js` can be compiled for Windows x64 as a headless check.
The hosted workflow builds the pinned Nona source compiler, drives GTK under
Xvfb and saves screenshots, process logs and a checksummed archive.

## Bundling libraries that use built-in modules

The optional fourth argument to `bundle` allows a dependency to import
specific modules supplied by Nona. For example, a package that uses
`require('crypto')` and `import { Buffer } from 'node:buffer'` can use
`await bundle('entry.jsx', 'app.js', {}, { builtins: ['crypto', 'buffer'] })`.
Use bare module names in the list. The adapter resolves only those names
through `process.getBuiltinModule`. The same options accept esbuild
`inject` and `define` settings. See the [WebSocket build](client/ws-build.mjs)
and the [isolated consumer check](ci/consumer.mjs).

## Use the renderer

Download `compat-package` from the same successful run, unpack it and
check `sha256sum -c react-nona-compat-*.tgz.sha256`. The tarball is the one
installed and tested in a fresh project by CI.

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

For native dialogs, pass `props: ({ chooseFile, chooseFolder }) => ({ chooseFile, chooseFolder })`
in the window options. In a component, `await chooseFolder({ title: 'Destination' })`
returns a local path or `null` on dismissal. A plain props object also works.
Use `hidden` on a container to keep React state while its native controls
leave the layout. Revealing the container rebuilds the controls and listeners.

The host supports function components, hooks, keyed children, rows, columns,
text, buttons, controlled inputs, masked password inputs and multiline text views. A small subset of HTML tags maps to
native containers and labels. Inline button children flatten to a single
label. There is no CSS engine, general DOM, hydration, portal or Suspense
implementation. The sample replaces two SVG icons and the Electron shell.
