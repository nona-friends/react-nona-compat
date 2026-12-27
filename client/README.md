# Bruno request headers on Nona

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

## Try it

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

`App.jsx` supplies the editor, paging, history and offline echo. The echo
formats the 100 current headers as request timeline events and reads them
back with Bruno's parser. It sends no traffic to the URL in the fixture.
Only the literal header block of this fixture is supported. The Electron
shell, general collection loading, scripts and HTTP transport are outside
this example. `check.js` drives the rendered controls and checks the text
shown after each interaction.
