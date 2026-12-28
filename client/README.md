# Bruno HTTP, GraphQL, WebSocket and gRPC client on Nona

The [native entry](../native.js) opens a blank HTTP request. **Send** makes
a real request through Nona's HTTP client. Nothing is sent at startup.
For an existing standalone Bruno request or a different deadline, run

```sh
./native --request ./example.bru --timeout 10000
./native --collection ./inventory --environment Local
```

## Collection import and export

1. Choose **Collections** in the editor or collection sidebar. **Open folder**
   opens an existing Bruno collection. To import JSON, choose a file, type
   its absolute path in **Source** or select **Paste JSON**.
2. Select **Preview import**. Check the format, collection name, request,
   folder, environment and script counts. Use **Choose folder** or enter an
   existing absolute directory outside any collection. Give the new folder
   a single name and select **Import collection**.
3. Choose **Open imported** to inspect the generated requests. Review scripts
   before enabling them. Opening a different collection prompts you to discard
   unsaved edits. **Back** returns to the current editor.
4. Save edits before choosing **Export Bruno** or **Export Postman**. Check
   the snapshot, choose a destination and a new JSON filename and select
   **Save export**. Reopen the preview to pick up later changes on disk.

Use a private location. Credentials and variables can appear in plaintext.
New directories use mode `0700` and files use `0600` on Linux. Import and
export refuse existing names. Import generates filenames from item labels,
adds suffixes for duplicates and stores the original labels in the requests.
Bruno runs folders before requests at each level, which can change the order
of interleaved Postman items. Postman export uses Bruno's runner order.

| Format | Supported subset |
| --- | --- |
| Bruno JSON v1 | Folders, requests, documentation, tags, assertions, scripts and flow, scoped auth, variables and headers, request header omissions, named environments with literal variables and empty secret references. |
| Postman v2.0 and v2.1, export v2.1 | Folders, documentation, plain collection variables, URL strings or objects, disabled request headers and query rows, automatic header omissions, scoped auth, raw text, XML, JSON, GraphQL, URL-encoded fields, multipart and binary file references. |

Both formats preserve Basic, Bearer and API key settings at their original
level. In Postman, omitted auth inherits from the parent and `noauth` stops
inheritance. Check the chosen scope before moving a request into a new folder.

Use Bruno JSON for collections with headers on a folder or the collection
itself. Postman export stops if either contains header rows, including
inactive ones. For individual requests the converter maps Bruno's
`settings.omitHeaders` to Postman's `protocolProfileBehavior.disabledSystemHeaders`.

Keep active query parameters in the URL. Examples, other transport settings
and OpenCollection YAML remain unsupported. Both formats record local paths.
They do not copy the referenced files. Check paths after moving a collection.
Use Bruno JSON to preserve SPARQL, binary file alternatives and per-file
types for binary requests. Use a new filename other than `bruno.json`,
which is reserved for collection settings.
Postman events and scoped variables have no translation here. Use Bruno JSON
to include environments. Export rejects nested collections, skipped requests
and unsupported settings. Keep the original files for data outside this subset.

Collection JSON is limited to 16 MiB, with up to 5,000 folders and requests
and 32 folder levels. Generated files are limited to 1 MiB each and 32 MiB
in total. See the [file tests](transfer.test.mjs), [GTK scenario](../ci/transfer.sh)
and [saved export](../docs/exported.png).

## Scripts and tests

Open **Scripts** to edit **Pre request**, **Post response** and **Tests**.
Inspect inherited code with **Next scope**. Return to the request and save
to write the three blocks to its `.bru` file. Each block holds up to 65,535
UTF-16 units. Scripts start disabled. A request with code stops before
dispatch unless you choose **Enable scripts**. The runner requires a
separate opt-in for its saved requests.

![Test editor with inherited scopes](../docs/scripts-editor.png)

Enable only trusted scripts. They can read variables, headers, responses and
other runtime values, then place that information in outgoing requests.
The destination origin must resolve from the original template without
script changes. The [helper](../ci/script-host.c) embeds QuickJS 2025-09-13
with no host modules, filesystem, network or Node bindings. Its JS heap is
limited to 64 MiB. Each phase gets one second of execution, with a three-second
process alarm and 4 MiB per pipe. These limits do not provide OS-level
isolation for hostile code. Keep the verified helper next to the client.

**Pre request** scripts see the merged headers before variable expansion.
Use `req.setHeader('X-Region', 'west')` to set a value for this send,
`req.deleteHeader('X-Region')` to remove one, or
`req.deleteHeaders(['X-Region', 'Accept'])` to remove several. Deleting
  `Accept` or `Content-Type` this way also suppresses its automatic value.
  Removing `Authorization` suppresses Basic or Bearer authentication for
  this send. A later `req.setHeader` can supply a new value. These changes leave the saved
headers and [omission settings](#header-rules) intact.

For example, use this in **Post response** for a JSON reply.

```js
bru.setVar('ticket', res.getBody().ticket)
```

In **Tests**, use a callback and inspect the results under **Checks**.

```js
test('created', () => expect(res.getStatus()).to.equal(201))
test('has a ticket', async () => {
  const value = await Promise.resolve(bru.getVar('ticket'))
  expect(value).to.be.a('string')
})
```

A later request with scripts enabled can reference `{{ticket}}`. Runtime
variables take precedence over request variables. They stay in memory until
the collection closes or reloads, including when you leave [Scopes](#scopes).
The [bridge](sandbox.js) exposes a subset of `bru`, `req`
and `res`, with Chai and Bruno's [test collector](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-js/src/test.js).
Pre-request scripts run from collection to request. Response scripts run
before static assertions, then tests. The default sandwich flow runs response
scripts and tests from request to collection. Set `scripts.flow` to
`sequential` in `bruno.json` to keep the forward order in all three phases.
Truncated replies fail response scripts and tests. Scripted subrequests,
environment writes, packages, developer mode, console output and debugger
support remain open. Only pass/fail flags enter saved history.

## Collections and environments

Point `--collection` at a directory containing `bruno.json`. The sidebar
lists nested requests in collection sequence and accepts a partial name or
relative path. Switching requests retains edits in memory. Save before
closing or running the collection. An unsupported request can appear in
the list with an explanation when opened.

Click **No environment** to cycle through `environments/*.bru`. Use **Edit**
to change a name, value or enabled state. **Save environment** writes to
the existing file. A conflicting disk change stops the save. To pick up
external changes to the collection, open **Scopes** and choose **Reload**.

Expressions such as `{{host}}/orders` are resolved when sending. The file keeps
the original expressions. Enabled request variables override folder variables,
then the environment, then collection defaults. JSON strings are escaped and
unquoted variables must supply valid JSON values. Unsupported providers, cycles
and unresolved references stop the send. Secret references stay read-only.
Plain environment values are stored on disk as text.

### Authentication

Open **Auth** and click the current mode to cycle through **No auth**,
**Basic**, **Bearer**, **API key** and, in a collection, **Inherit**.
Edits to inactive modes stay in the draft until you save or close the editor.
Saving writes only the active mode. The password, token and key value fields
mask input. Literal values are plain text in files and exports. Use variables
where possible. Remove an explicit Authorization header before choosing
Basic or Bearer.

For an API key, enter the field name and value and choose **Header** or
**Query param**. A query key is visible in the URL and may appear in logs.
The editable URL remains unchanged. Duplicate fields stop the request.
Pre-request scripts can replace or remove a header key. The query key is
appended after pre-request scripts run. Review scripts before enabling them.

**Inherit** uses the nearest folder with an auth setting, falling back to
the collection. **No auth** stops that search. The parent keeps the
credential and the request stores `inherit`. Use [Scopes](#scopes) to
change the parent. When opening an inherited HTTP or GraphQL file alone,
choose **Collections** to open its parent or explicitly choose a local auth
mode before sending.

![A saved query key with a masked value and unchanged URL](../docs/api-key.png)

### Scopes

1. Select a request and choose **Scopes** in the collection sidebar. The
   editor opens at the nearest folder, or the collection root for a top-level
   request. You can edit the root even in an empty collection.
2. Use **Parent scope** and **Child scope** to follow the selected request's
   path. Check the displayed `folder.bru` or `collection.bru` path before
   changing settings. Other requests can inherit changes at this level.
3. Click the authentication mode to choose **No auth**, **Basic**, **Bearer**
   or **API key**. A folder can also **Inherit**. For example, choose
   **Bearer**, enter `{{token}}` and use **Add variable** to define `token`.
4. Use **Previous** and **Next** to select a variable. Edit its name and
   value, toggle **Enabled** or **Disabled**, or choose **Remove**.
   These `vars:pre-request` values are single-line literals without leading
   or trailing spaces. Names must be unique within the scope. Disabled
   rows leave lower-priority values available.
5. Choose **Add header** or browse with **Prev header** and **Next header**.
   Enter a name and a single-line value such as `{{region}}`. Toggle
   **Active** or **Inactive**, or choose **Delete row**. Check which
   requests inherit the value before saving.
6. Choose **Save settings** or, for a missing settings file, **Create file**.
   This writes only the selected file. Credentials, variables and headers
   are plain text on disk. Variable and header values are visible on screen.

![Folder settings with a Bearer token reference and a local variable](../docs/scopes.png)

The **Scopes** button is disabled in trace mode. The [editor](scope-editor.js) checks
the request, ancestor files and collection configuration before writing.
It refuses linked settings files, ignored targets and conflicting edits.
If you switch scopes, reload or go back with unsaved settings, choose
**Keep editing** or **Discard changes**. This prompt applies only to the
settings you are editing.

### Header rules

Open **Header rules** in HTTP or GraphQL. Use **Earlier** and **Later** to
inspect the active parent headers and their source files. These values
are templates before scripts run. Edit the source in [Scopes](#scopes).
For WebSocket handshakes and gRPC metadata, choose **Inherited** when
parent headers are available. Protocol restrictions still apply.

Header names match case-insensitively. An enabled request row wins over
the nearest folder, then outer folders, then the collection. Within a
folder or collection the last active row of the same name wins. Disabling
a row lets the next active value through. For example, disabling a request's
`x-region` reveals its folder's `X-Region`. **No auth** affects the
authentication settings only. Check for explicit `Authorization` headers
in parent files before sending.

![Source of an inherited header and automatic HTTP header controls](../docs/header-rules.png)

Under **Automatic headers**, choose **Omit** or **Restore** for each HTTP
default. Select **Back to request** and **Save** to persist the list in
`settings.omitHeaders`. Omitting a default keeps any explicit value from a
request, parent or script. To remove an inherited value for a single send,
use a trusted [pre-request script](#scripts-and-tests).

| Header | Native HTTP default |
| --- | --- |
| `User-Agent` | `bruno-runtime/2.0.0` |
| `Accept` | `application/json, text/plain, */*` |
| `Accept-Encoding` | `identity` because the preview cannot decompress responses |
| `Connection` | `keep-alive` |
| `Host` | Required. The transport derives it from the URL. |

These controls apply to HTTP and GraphQL. The [native defaults](default-headers.js)
use Bruno's [header list](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-common/src/headers/default-headers.ts).
Bruno advertises compression. Leave `Accept-Encoding` at `identity` if
you need to read the reply as text.

### Reload and recover drafts

**Save settings**, **Create file**, **Reload** and **Back** reload the
collection and clear script runtime variables. Request drafts stay in
memory. If a draft's file changed, disappeared or became unsupported, the
client pauses requests and shows the first conflict. If you see
**Settings written · reload required**, the settings are already on disk.

- To keep every draft, restore the affected files to their original state
  and choose **Retry reload**. Keep the window open while resolving conflicts.
- To drop one draft, check its path. Choose **Discard affected draft…**
  and confirm **Discard this draft**. **Keep draft** cancels the discard.
  Resolve any remaining conflicts one at a time.
- If the selected environment cannot load, fix it and retry or choose
  **Open without environment**. Check variable values before sending.

## Run a selection

Filter by name or folder, then choose **Collection runner**. The runner
uses Bruno's [upstream tag helpers](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-common/src/tags/index.ts).
Include any matching tag and exclude all requests with a matching exclusion.
Folder tags cascade to children. Review the selection before **Start run**.
Every iteration sends real requests, including any writes. Requests run in
sequence with an optional delay in milliseconds. **Stop run** cancels the
active HTTP request or the wait before the next one.

To require a status or response field, place a static assertion block in
the request file. For example, a POST can require all three checks below.

```text
assert {
  res.status: eq 201
  res.body.reply: isString
  res.headers["bruno-id"]: isDefined
}
```

The [evaluator](assertions.js) handles literal comparisons, ranges, membership,
length, containment and type checks. It rejects unsupported expressions.
A truncated preview fails body assertions. HTTP errors are completed responses
unless an assertion fails. Transport errors and timeouts fail the request.

![A run stopped after the second iteration returned 422](../docs/runner.png)

## Make a request

1. Click the method to cycle through GET, POST, PUT, PATCH, DELETE, HEAD
   and OPTIONS. Enter an absolute HTTP or HTTPS URL, including any query.
2. Enter a header name and value. Use **Add** for another row, **Previous**
   and **Next** to inspect rows, and **Enabled** to omit a header from the
   request. **Remove** deletes the selected row from the draft.
3. For JSON, click **No body** to select **JSON**, then type the body.
   Typing directly into an empty request body selects plain text. Clear
   the editor and cycle to **No body** to omit the body. An empty text
   request retains its text/plain type. GET and HEAD require an empty editor.
   An enabled Content-Type header takes precedence over the JSON default.
4. Click **Send** or **Cancel**. A completed HTTP response, including a 4xx
   or 5xx, has its own status, elapsed time, preview size, header table and
   scrollable body. **More headers** cycles through four fields at a time.
   **Older** and **Newer** navigate the last five completed responses in
   this session. Connection failures, cancellations and timeouts have
   separate messages. The default deadline is 15 seconds.
5. If a file was opened, **Save** writes to that file. Sending uses the
   current draft even before saving. Closing discards unsaved changes.
   Scratch requests and the default response history exist only in memory.

## Forms and file uploads

Choose **Body types** in a request. XML and SPARQL use the text editor.
Switching from GET or HEAD selects POST when the new mode requires a body.
Switching away from a populated form prompts before clearing the draft.

| Mode | How to edit |
| --- | --- |
| Form URL encoded | Select **Add field** for each name and value. Repeated names keep their order. Empty values are sent with an equals sign. |
| Multipart | Combine **Add field** with **Add file**. Use **Add path** for multiple files under the same field name. Set a part's media type when needed. The client generates a fresh boundary on each send. |
| Binary file | Add one or more file choices and select one. Its bytes become the entire body. A selected file's explicit media type takes precedence over the request header. |

Use **Edit body** to reopen the rows. Change their order, toggle individual
rows or remove a field. **Choose file** opens a GTK dialog. A relative path
starts at the collection root or, for a standalone request, the directory of
the `.bru` file. A scratch request needs an absolute path. Variables expand
in enabled field names and text values. Paths must be literal. Scripts cannot
inspect or replace form and file bodies through `req.getBody` or `req.setBody`.

Before every upload, review the [method, destination and absolute paths](../docs/approval.png).
The prompt omits the query string. Check it in the URL editor and inspect
any scripts before enabling them. **Send files** authorizes this send once.
**Cancel run** stops the entire collection run. The request deadline includes
the time spent reviewing. Saving stores paths in plaintext.

The current limits are 64 rows, 1,024 Unicode characters per single-line
field or path list, eight active files and 8 MiB of file data per request.
Use regular files in trusted directories. The client rejects links and
parent traversal. It reads each file into memory and checks metadata before
and after reading. Avoid changing files during upload.

See the [file tests](bodies.test.mjs), [transport tests](uploads.test.mjs),
[original Bruno requests](pinned-uploads.test.mjs) and [GTK scenario](../ci/uploads.sh).

## GraphQL

Open a Bruno GraphQL request or choose **GraphQL** in an existing editor.
This sets POST. Enter a query or mutation, then choose **Variables** to edit
a JSON object. **Query** returns to the operation. Both inputs support Bruno
templates. Variables may contain JSON comments. **Save** writes the source
templates into `body:graphql` and `body:graphql:vars` blocks. **Send** submits
the resolved query and variables in one JSON body. Inspect both `data` and
`errors` in the response even if the status is 200. Clear the variables
before using **Exit GraphQL**.

**Schema** sends an introspection POST using the current URL, enabled
headers, environment and authentication. It can read up to 8 MiB. The
schema is separate from response history. Use **Find a field**, **Next field**
and **Open type** to browse fields and documentation. Enter argument values,
then select **Add field** on the desired children. **Up** returns to the
parent. The **Query** button switches to **Mutation** when the schema offers it.

Review the generated operation and variables before selecting **Use query**.
This replaces both editors in memory. **Discard** keeps the original text.
The builder regenerates one operation and can change formatting, names and
variable layout. For aliases, directives, named fragments or multiple operations,
use the text editor or explicitly choose **Reset fields** to start over.
Recursive paths, lists of input objects, subscriptions and schema file import
remain incomplete. The operation and variables editors each accept up to
65,535 UTF-16 units.

The original [Bruno query builder](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/graphql/queryBuilder.js)
supplies the field descriptions, selection parser and query generator.
The native program bundles GraphQL.js 16.11.0 for introspection and validation.
Only the [test service](../ci/graphql.mjs) needs Node.js at run time.

## gRPC

Open a gRPC `.bru` file, a collection or the **gRPC** scratch editor.
In scratch mode **HTTP** returns to the original draft.

1. Set **Server** to a host and port. Use `grpcs://` for TLS or `grpc://`
   for plaintext. Without a scheme the client uses plaintext for loopback
   and TLS for other hosts. Use **Metadata** for request fields, including
   repeated keys and base64 values for names ending in `-bin`. Use **Auth**
   for Basic, Bearer or a header API key, preferably with variable references.
2. **Discover** asks the server for services through reflection v1 or
   v1alpha. This sends the enabled metadata and authentication to that
   server. For local discovery, choose **Open proto** first. Imports can
   come from the same directory or a directory selected with **Import path**.
   **Reflection** switches back to the network. The client remembers
   these choices per request while this collection stays open.
3. Enter a method as `/package.Service/Method`, or search after discovery,
   use **Next** and click **Use method**. **Template** adds a message
   with the selected method's default fields. Edit it before sending.
   Quote 64-bit integer values in JSON to preserve their precision.
4. **Invoke** sends the selected message. Server streams update the
   response panel as replies arrive. For client and bidirectional
   streams, select or edit another message and choose **Send next**.
   **Finish** ends input and keeps reading until the server finishes.
   **Cancel** terminates this RPC.
5. **Earlier**, **Later** and **Latest** browse replies. **Details**
   displays response headers and trailers. **Save** writes the method,
   metadata and messages to the original request. It preserves the saved
   schema path. Opening a collection does not grant access to that path.

To use a schema or trust bundle for the whole process, pass absolute paths.

```sh
./native --collection ./example --grpc-proto /work/ledger.proto --grpc-import /work/types
./native --request ./secure.bru --grpc-ca /work/ca.pem
```

The CA option replaces the system roots for encrypted gRPC connections in
this process. The hostname must match. It has no effect on other protocols.
Nona 0.38.0 lacks an HTTP/2 client. The React editor starts the packaged
[native Go transport](../transport/main.go) over private pipes for each RPC.
It uses [gRPC](https://github.com/grpc/grpc-go) and
[protocompile](https://github.com/bufbuild/protocompile).
Local schemas have a 16 MiB budget and a 256-file limit. The display retains
the latest 64 replies within four million UTF-16 units. For a long response,
**Page** advances through the JSON and wraps to the start. Each decoded
message has a 4 MiB limit. The launch deadline applies
to the entire RPC. Lifecycle scripts, multiple import directories, client
certificates, code export and the full protobuf manager remain open.
The collection runner skips gRPC requests. Collection export stops when it
encounters one.

## WebSocket

Click **WebSocket** in the scratch editor for a temporary request, or open
an existing WebSocket `.bru` file. In scratch mode, **HTTP** switches back
to the original editor. Each editor keeps its own text. Disconnect before
changing the endpoint, headers, credentials or timers.

1. Enter a `ws://` or `wss://` URL including any query string. Add
   handshake headers under **Headers**. For subprotocols, use one or more
   `Sec-WebSocket-Protocol` rows with comma-separated names in preference
   order. **Auth** supports Basic, Bearer and API keys. Use **Settings** to set
   connection and pong deadlines and the periodic ping interval in milliseconds.
2. Click **Connect**. The status line shows the negotiated protocol.
   **Ping** sends a manual control frame. The counters distinguish incoming
   pings from replies to client pings. The client answers server pings
   automatically.
3. Use **New msg**, **Next msg** and **Previous msg** to select a message.
   The type button cycles through text, JSON and XML. **Send message** sends
   the selected text with variables expanded. The editor retains the template.
   **Save** updates the file's message blocks and selection. Bruno strips
   leading and trailing whitespace when reading saved content. Remove it
   before saving. The viewer keeps the 256 most recent messages in memory.
4. **Earlier** and **Later** inspect incoming and outgoing messages.
   **Latest** follows the conversation. View JSON in indented or raw form.
   Binary replies appear in Base64. **Sent** indicates a completed local write.
   **Disconnect** starts a normal close. **Reconnect** opens a fresh session
   and resets the message log.

For a private WebSocket deployment, launch with
`./native --request ./secure.bru --ws-ca /absolute/path/ca.pem`.
This selects a PEM certificate bundle of up to 1 MiB for the process's
WSS connections in place of the default roots. The server identity still
has to match the URL. Only supply certificates you trust. The option
leaves HTTP requests and the system trust store unchanged.

The client uses [Bruno's pinned ws version](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-requests/package.json)
for message framing and Nona's HTTP upgrade and TLS sockets for transport.
The [WebSocket scenario](../ci/websocket.sh) exercises a separate loopback
server. The [TLS scenario](../ci/socket-tls.sh) checks the certificate
chain and server identity before HTTP. This preview limits individual
messages to 1 MiB and display text to 65,535 UTF-16 units. Compression,
binary sends, scripts on sockets and concurrent live requests remain open.
The runner excludes sockets. Export stops if a collection includes a socket.

## Server-sent events

Send an HTTP request to a server returning `Content-Type: text/event-stream`.
Set `Accept: text/event-stream` if the server needs it. Use **Events** to
see new messages as they arrive. A named event shows its type in brackets.
**Previous event** and **Next event** hold the selected message. **Latest**
follows the stream again. The clock shows total elapsed time and each
message shows its arrival time relative to the start of the exchange.

The viewer indents JSON objects and arrays without changing number literals
or removing duplicate keys. Choose **Raw** for the original message and
**JSON** to indent it again. Plain text, deeply nested JSON and oversized
formatted messages stay in plain text. **Raw stream** shows the wire text,
including comments and field names. **Headers** shows the response headers.
Completed requests pass the wire text to assertions and scripts.

While streaming, you can inspect another file in the collection. Choose
**Return to stream** to resume viewing. One live reader owns the collection
until completion or cancellation. Switching away before response headers
arrive cancels a pending request. **Resend** closes the old connection and
starts a new request. **Cancel** keeps the partial view only in memory.

Only identity encoding is supported. The reader stops at 32 KiB or 256
events and marks the preview truncated. The normal request timeout applies.
A real end of response flushes a final unterminated message. Cancellation
and size limits discard any unfinished message. The [GTK test](../ci/events.sh)
checks incremental display, connection closure and private history after
a restart against a [chunked HTTP service](../ci/events.py).

## Response history

Pass `--history "$HOME/.bruno-previews.json"` alongside `--request` or
`--collection` to reopen saved previews for the current request file.
Use a private directory outside your collection or Git repository.
This option cannot be combined with `--trace`.

**Save new replies** starts saving subsequent completed responses. It resets
when you leave the request or close the window. Switching to another request
also revokes saving for a stream that's still open. **Stop saving** leaves existing
entries intact. To erase this request's saved and in-memory previews, choose
**Clear history** and **Confirm clear**. The collection runner never stores bodies.

**History** lists saved HTTP and GraphQL replies for this file or for all
known requests in the open collection. The newest replies appear first.
Browse four entries at a time or use **Older** and **Newer** to step through
the results. Search checks the request name, relative path, method, status,
UTC time, body type and response text. **Failures only** includes HTTP
errors and failed checks. Select **Checks** to inspect pass and fail flags.
**Open request** returns to the current file or draft without sending it.
The editor and its current values can differ from the original request.

**Remove** asks before deleting the selected reply. **Clear all** includes
entries outside the filter but only for known request paths in this window.
Replies saved for another collection, moved or ignored files remain in the
store. Replies sent with disk saving off stay in memory. If another window
changes the file during confirmation, choose **Refresh** in History and
review the list again. Refresh also updates the editor and turns saving off.
No history management action modifies a `.bru` file.

The [store](history.js) keeps up to five previews per request and up to 32
request files within 2 MiB. It evicts the least recently saved groups first.
An absolute path digest identifies each request. A new Linux file uses mode
`0600`. Each preview includes the HTTP method, status, duration, byte count,
truncation flag, assertion outcomes and selected content metadata. New
entries record the completion time, request body type and number of enabled
editor headers. Older entries without timestamps appear last. Saved
event streams also include message data, names and arrival times. **Bodies
are plain text and can contain credentials or other private data.** The store
omits the request URL, request body and arbitrary headers.

## File and transport limits

The [file adapter](bru.js) handles a subset of Bruno v2 HTTP requests.
Use an existing regular UTF-8 `.bru` file up to 1 MiB with two-space
indentation, a named `meta` block, one method block and optional
headers, one supported body, docs, static assertions, auth and variables.
A header name prefixed with `~` disables that row. Unsupported blocks and
duplicate names in a request's own HTTP headers cause an error. See
[Header rules](#header-rules) for inherited rows and automatic defaults.
The adapter checks for external changes
before replacing the file. Reopen the file to pick up external edits.
URL and header fields allow 1,024 Unicode characters each. A text body allows
65,535 UTF-16 code units. The adapter rejects invalid UTF-8 and NUL bytes.
Saving replaces the file using a sibling temporary file with private permissions.

The [HTTP adapter](http.js) returns redirects for inspection. TLS support
depends on Nona 0.38.0. This check covers cleartext loopback HTTP only. The preview
reads up to 32 KiB as UTF-8, marks larger responses as truncated and cancels
the remaining stream. Embedded NUL bytes display as `\0`. Binary downloads,
decompression, cookies, YAML and global environments are
outside this preview. Request data and saved files can contain plaintext.

Use `--trace` only with synthetic test data. Trace mode limits sends to
loopback and blocks common credential headers. It logs controls, visible
response headers and a body excerpt. Responses can repeat submitted data.
Never use it with personal files or secrets.

## Upstream code and offline demo

This experiment runs part of [Bruno's React client](https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src)
against native controls. It uses Bruno's **Headers** JSX component, its
**useExpandedRows** hook, the bulk key/value parser and serializer, and its
timeline header reader. The data comes from Bruno's
[100-header request fixture](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/request/body-scroll/fixtures/collection/headers-many.bru).

Run `node client/fetch.mjs` from the repository root before bundling. This
downloads the files listed in the script to `client/upstream/` and checks
each SHA-256 digest, including on subsequent offline builds. The source files
stay unmodified. The bundler reads the fixture as text, compiles upstream
`.js` as JSX and resolves `@tabler/icons` to native text chevrons in
`icons.jsx`. Distribute the downloaded
[MIT license](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/license.md)
with copies of the bundle or executable.

The live client uses Bruno's original response header component and
[event parser](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/utils/sse-event-parser.js).
The parser is bundled as CommonJS with Nona's built-in UTF-8 decoder. Run
`./native --demo` to open the earlier offline example.

1. Replace the first value with `nona:42`. Toggle **Headers** twice to
   collapse and reopen the four visible rows.
2. Choose **Send local echo**. The first reply shows
   `X-Custom-Header-1: nona:42`, including the colon in the value.
3. Choose **Next page**, then **Send local echo**. The new reply shows
   `X-Custom-Header-5: value-5`. Choose **Details #1** to inspect the
   first reply's field count. **Hide #1** restores the saved value.
4. **Reset** restores the original 100 fields and selects the first one.
   **Previous** wraps to the last field. Only the two latest replies remain
   in memory.

`App.jsx` supplies the demo editor, paging, history and offline echo. The echo
formats the 100 current headers as request timeline events and reads them
back with Bruno's parser. It sends no traffic to the URL in the fixture.
Only the literal header block of this fixture is supported. The Electron
shell, general collection loading, scripts and HTTP transport are outside
this example. `check.js` drives the rendered controls and checks the text
shown after each interaction.
