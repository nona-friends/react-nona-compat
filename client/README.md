# Bruno HTTP client on Nona

The [native entry](../native.js) opens a blank HTTP request. **Send** makes
a real request through Nona's built-in `fetch`. Nothing is sent at startup.
For an existing standalone Bruno request or a different deadline, run

```sh
./native --request ./example.bru --timeout 10000
```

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
   Scratch requests and response history exist only in memory.

## File and transport limits

The [file adapter](bru.js) handles a subset of Bruno v2 HTTP requests.
Use an existing regular UTF-8 `.bru` file up to 1 MiB with two-space
indentation, a named `meta` block, one method block and optional literal
headers, text or JSON body and docs. A header name prefixed with `~`
disables it. Unsupported blocks, inherited auth, templates and duplicate
header names cause an error. The adapter checks for external changes
before replacing the file. Reopen the file to pick up external edits.
URL and header fields allow 1,024 Unicode characters each. The body allows
65,535 UTF-16 code units. The adapter rejects invalid UTF-8 and NUL bytes.
Saving replaces the file using a sibling temporary file with private permissions.

The [HTTP adapter](http.js) returns redirects for inspection. TLS support
depends on Nona 0.38.0. This check covers cleartext loopback HTTP only. The preview
reads up to 32 KiB as UTF-8, marks larger responses as truncated and cancels
the remaining stream. Embedded NUL bytes display as `\0`. Binary downloads,
decompression, cookies, script execution and collection environments are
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
downloads the six files listed in the script to `client/upstream/` and checks
each SHA-256 digest, including on subsequent offline builds. The source files
stay unmodified. The bundler reads the fixture as text, compiles upstream
`.js` as JSX and resolves `@tabler/icons` to native text chevrons in
`icons.jsx`. Distribute the downloaded
[MIT license](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/license.md)
with copies of the bundle or executable.

The live client uses Bruno's original response header component. Run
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
