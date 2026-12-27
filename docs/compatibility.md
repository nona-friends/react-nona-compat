# Bruno desktop compatibility on Nona

## Progress since the initial inventory

The [native HTTP editor](../client/README.md) and [GTK network test](../ci/network.sh) cover a standalone file. A [separate HTTP server](../ci/fixture.py) checks the edited header, disabled row, encoded query and UTF-8 JSON after a restart. The native client shows distinct 201 and 422 responses, cancels during a response, times out before headers, recovers and disconnects on close. [File tests](../client/bru.test.mjs) cover optimistic save conflicts, encodings and editor limits.

| Area | New partial evidence | Still open |
| --- | --- | --- |
| [gRPC][src-pkg-bruno-requests-src-grpc-grpc-client.js] | [Files](../client/grpc-file.test.mjs) and [GTK](../ci/grpc.sh) cover four pinned Bruno requests, server reflection, local schema imports, message editing and restart. The [independent service](../ci/grpc-service.mjs) verifies metadata, int64, unary and streaming order, [two-way messages](grpc-stream.png), status, trailers and cancellation. [Native tests](../transport/main_test.go) check both reflection versions, field bounds and import roots. [TLS](../ci/grpc-tls.sh) verifies a private CA and two certificate failures with no HTTP/2 stream on either rejection. | Schema manager, additional import roots, large messages, lifecycle scripts, proxy and mutual TLS settings, grpcurl export, complete authentication and upstream GUI comparison. |
| [WebSocket][src-test-websockets] | [Five pinned requests](../client/ws-file.test.mjs) cover message blocks, variables, headers, query parameters and subprotocols. [GTK](../ci/websocket.sh) edits, saves and reopens a collection, sends JSON, text and XML and checks [fragmented replies](websocket.png), ping and pong, both close directions, reconnect, timeout and 403. [WSS](../ci/socket-tls.sh) checks a private CA, IP mismatch and rejection of an untrusted chain. | Multi-connection operation, broader auth and proxy support, remaining settings and upstream comparison across deployments. |
| [Server-sent events][src-test-sse] | The [reader](../client/sse.js) uses Bruno's original parser. [Transport tests](../client/sse.test.mjs) cover split UTF-8, CRLF, idle partial lines and limits. [GTK](../ci/events.sh) shows a [named event](events.png) before EOF, navigates between requests, confirms socket closure on resend and cancellation, checks the final message and restores it after restart. | Longer streams, compression, simultaneous requests and full upstream layout and interaction comparisons. |
| Bodies and file uploads | [GTK](../ci/uploads.sh) edits a [multipart field](multipart.png), restarts, checks [one-time approval](approval.png), changes the selected binary file, cancels a run and executes a new one. The [listener](../ci/uploads.py) compares six messages including repeated keys, UTF-8, file bytes, fresh multipart boundaries, XML and SPARQL. [Upstream request tests](../client/pinned-uploads.test.mjs) check the binary digest, repeated keys, original script assertions and raw XML. [Transfer tests](../client/uploads.test.mjs) verify both JSON formats without reading any referenced files during import. | Larger streaming uploads, broad MIME inference, multiline fields, full annotations, script body access, other import formats and upstream GUI comparisons. |
| Collection transfer | [GTK](../ci/transfer.sh) imports a [pinned Postman collection](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/import/postman/fixtures/postman-v21.json) adapted for loopback. It checks [import](imported.png), [export](exported.png), overwrite refusal, six server-verified requests across three launches and identical generated files. [Bruno JSON](../client/bruno-json.test.mjs), [Postman](../client/postman.test.mjs) and [filesystem](../client/transfer.test.mjs) tests cover partial formats, names, ordering and conflicts. | All supported formats and transport options, examples, additional form annotations, Postman event translation, complete credential and environment handling, and independent upstream client comparisons. |
| Scripts and tests | [File tests](../client/script-files.test.mjs) cover inherited scopes and partial edits. [QuickJS tests](../client/scripts.test.mjs) send five pinned Bruno requests to a loopback service, check both flow orders and interrupt a loop. [GTK](../ci/scripts.sh) verifies opt-in, saved edits, server-checked headers, a typed response variable, [Chai checks](scripts-checks.png) and a [failed runner check](scripts-runner.png). | All Bruno APIs, environment writes, imports, subrequests, runner control, debugger, developer mode, full responses, other protocols and upstream parity comparisons. |
| GraphQL | [GTK](../ci/graphql.sh) checked saved variables, partial errors, header-bearing introspection, a [nested selection](graphql.png), a [mutation](mutation.png), denial and the original Bruno [query](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-tests/collection/graphql/spacex.bru) and [mutation](https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-tests/collection/graphql/mutation.bru) through the runner. [Schema tests](../client/schema.test.mjs) cover nested input objects and draft safety. | Complete schema browser, import, recursive selections, subscriptions, large responses, full syntax preservation and comparison with the upstream GUI. |
| Response history | [File tests](../client/history.test.mjs) cover legacy entries, permissions, limits, filtering and conflicting writes. The [collection check](../ci/collection.sh) confirms opt-in and [restore](restored.png). The [history check](../ci/journal.sh) reads [five replies](collection-history.png) after restart, searches by content and path, filters failed checks, reopens the editor with a draft, rejects a stale deletion and clears one collection without touching the second window’s file history. | Restoring full request snapshots, cross-workspace search, runner and protocol logs, redirects, retention and parity with upstream SQLite history. |
| BRU collections | [Desktop test](../ci/collection.sh) opens a nested request, filters the list, retains a draft, writes changes and reopens the collection. [Loader tests](../client/collection.test.mjs) cover ignores, sorting and links. | Creation and restructuring, filesystem watching, YAML, complete BRU grammar and upstream comparisons. |
| Variables and auth | The [service](../ci/inventory.py) checks inherited variables, environment selection, a numeric JSON substitution and actual Basic and Bearer headers. [Environment tests](../client/environment.test.mjs) exercise cycles, scope overrides, disabled rows, conflict handling and secret declarations. | Secret providers, global variable management, full runtime APIs, OAuth and other schemes. |
| Scoped authentication | [GTK](../ci/auth.sh) sends six requests to a [private server](../ci/auth.py). Compare the inherited collection header, encoded folder override, explicit opt-out and both pinned API key tests. Cycle modes, change requests and [reopen the saved key](api-key.png). [Script tests](../client/scripts.test.mjs) verify replacement and removal. [Transfer tests](../client/transfer.test.mjs) check scoped Basic, Bearer and API keys across both formats. [WebSocket](../client/socket.test.mjs) and [gRPC](../client/grpc.test.mjs) check protocol-specific placement. | Additional authentication schemes, authenticated cross-protocol comparisons with upstream and credential storage integrations. |
| [Collection and folder settings](../client/README.md#scopes) | [GTK](../ci/scopes.sh) edits a collection variable, creates a [folder override](scopes.png) and rejects a conflicting save. It also changes a second request on disk, restores the original and checks that [retrying the reload](../client/README.md#reload-and-recover-drafts) retains its draft. The [listener](../ci/scopes.py) checks API key and Bearer headers across a restart. [File tests](../client/scope-editor.test.mjs) cover creation, formatting, links and detection of changed, missing or blocked requests. | Automatic file watching, merging concurrent edits, persistent drafts, typed and multiline scope variables, editing inherited scripts and headers, and upstream desktop comparisons. |
| Assertions and runner | The desktop checks inherited tags, exclusions, iterations, assertion results, stop-on-failure and cancellation. [Runner tests](../client/runner.test.mjs) check ordering, deadlines and pending socket cleanup. [Operator tests](../client/assertions.test.mjs) exercise the static subset. | Reordering, datasets, script-controlled flow, dynamic values, complete tests and reports. |

## Baseline inventory

The original offline preview is still available with `--demo`. Its embedded request and two in-memory replies are the baseline used in the tables below. For the current GTK client, see [progress since the initial inventory](#progress-since-the-initial-inventory).

This inventory compares the [local preview at ff26528](https://github.com/nona-friends/react-nona-compat/tree/ff265288ada63a07b817a0ed59ce1b047486c865) with the [public Bruno desktop source at 67a5b48](https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510). The links in each table point to that upstream revision. They identify where to compare behavior. Upstream tests describe scenarios and supply fixtures. They have not been run against this port.

- **Partial** identifies the exact subset available. **Missing** means this preview has no working user flow for that row.
- **Beta** marks missing features listed in the pinned [Beta preferences][src-ui-Preferences-Beta-index.js]. **Verify** flags missing behavior whose availability or exact limits in the open build still need confirmation.
- Each check is a proposed observable comparison. For a pass, retain the Nona commit and SDK, OS, reproducible inputs, native interaction log and relevant output files or server transcript. Exercise both the expected result and a failure or cancellation. Match behavior against the pinned open desktop client with the same inputs. A bundled module, menu or headless test alone cannot establish desktop parity.

## First real request

1. Open a temporary collection from disk. Edit a POST request with an encoded query, a header value containing a colon, a disabled header and a UTF-8 JSON body. Save, close and reopen. Keep unsupported fields intact or stop the save with a visible reason.
2. Send to an independently started loopback server on an ephemeral port. Compare its recorded method, raw target, selected headers and body bytes with the editor. The server should return status 201, a fresh response ID in a header and a distinct body containing that ID. Show all three in GTK. Preserve the request after the response.
3. Repeat with a 422 body, a refused connection and a delayed response. Distinguish a completed HTTP exchange from a transport failure. Cancel the slow call, send again and verify that a late reply cannot overwrite the new response. Close the window during a pending call and confirm the process exits. Use synthetic inputs and keep secrets out of traces.

Compare Bruno's [request preparation][src-ipc-network-prepare-request.js], [send and cancel handlers][src-ipc-network-index.js] and [response pane][src-ui-ResponsePane-index.js]. The server is a test dependency. The application should execute the request itself.

## Existing evidence

The [source manifest](../client/fetch.mjs) checks the upstream files and license. [App.jsx](../client/App.jsx) supplies the editor, paging and local echo. The [tree probe](../client/check.js) covers more interactions than the [GTK scenario](../ci/scenario.sh). See the [run notes](../README.md) and [GTK screenshot](gtk.png) for the platform and exact build used.

| User flow and upstream source | Preview | Comparison still needed |
| --- | --- | --- |
| [Timeline Headers component][src-ui-ResponsePane-Timeline-TimelineItem-Common-Headers-index.js] | Partial. The original JSX toggles a four-row page. Two text chevrons replace SVG icons. | Collapse and restore real request and response header tables independently. Check repeated names, empty tables and values containing colons. |
| [Bulk header editing][src-app-utils-common-bulkKeyValueUtils.js] and [100-field fixture][src-test-request-body-scroll-fixtures-collection-headers-many.bru] | Partial. Only the literal header block is extracted at build or startup. The user can change values, page and reset. | Add, rename, reorder, disable and remove fields in table and bulk modes. Save, reopen and compare enabled fields at the server. |
| [Sent headers][src-app-utils-timeline-index.js] and [row expansion][src-app-hooks-useExpandedRows-index.js] | Partial. The last two simulated replies show a field or count. No server or persistent log participates. | Inspect a redirected request. Verify the final hop's sent headers and keep the older expanded reply associated with its original request as new ones arrive. |

## Workspaces, files and navigation

| User flow and upstream source | Preview | Observable check |
| --- | --- | --- |
| [First launch][src-test-onboarding], [open dialog][src-test-open-collection-modal] and recents | Missing | Open the sample, browse for an existing collection, reopen it from recents and handle a moved directory without losing other entries. |
| [Workspaces][src-ipc-workspace.js] and [workspace.yml][src-electron-utils-workspace-config.js] | Missing | Create, rename and switch workspaces. Move and reorder collections, edit workspace docs and reopen. Distinguish removal from deletion. Include a missing path. |
| [BRU layout][src-pkg-bruno-filestore-src-formats-bru] and [BRU grammar][src-pkg-bruno-lang-v2-src] | Missing | Load a tree with `bruno.json`, collection, folder, environment and request `.bru` files. Edit one request and compare order, multiline fields, examples and untouched files after reopening in Bruno. |
| [OpenCollection YAML][src-pkg-bruno-filestore-src-formats-yml] and [default format][src-pkg-bruno-filestore-src-constants.ts] | Missing | Create the default YAML collection. Round-trip `opencollection.yml`, nested folders, environments and typed requests between both apps. Surface parse errors with filenames. |
| [Migration][src-ipc-yml-migration.js] and [cross-format moves][src-ipc-collection.js] | Missing | Migrate nested BRU collections with unsaved edits, cancel a bulk migration and move a request between formats. Check preserved originals, ordering and failure recovery. |
| [Tree editing][src-test-collection], [folder settings][src-test-folder] and [collisions][src-test-naming-collisions] | Missing | Create, duplicate, rename, multi-select, drag, move and delete inside a temporary tree. Compare display names, filenames, tags, version and order after a restart. |
| [Watchers][src-electron-app] and [mounting][src-test-mounting] | Missing | Externally change a file while another has edits. Observe reload or conflict handling, ignored paths, invalid files and symlinks without duplicate rows or silent loss. |
| [Sidebar search][src-test-sidebar] and [global search][src-ui-GlobalSearchModal] | Missing | Find a nested request by name and URL in a collapsed collection. Navigate to it, clear the query and restore the previous selection, scroll and expansion state. |
| [Temporary requests][src-test-transient-requests], [scratch tabs][src-test-scratch-requests] and [snapshots][src-test-snapshots] | Missing | Open multiple drafts, reorder and close tabs, save a scratch request to a chosen folder and cancel closing a dirty tab. Restart and verify the correct active workspace and restored tabs. |
| [Presets][src-ui-CollectionSettings-Presets-index.js] and [autosave][src-test-preferences-autosave] | Missing | Set default request type, base URL and environment. Create a request, override a preset and compare manual save, save-all and timed autosave on disk. |

## HTTP, authentication and transport

| User flow and upstream source | Preview | Observable check |
| --- | --- | --- |
| [Methods][src-ui-RequestPane-QueryUrl-HttpMethodSelector-index.js], [parameters][src-ui-RequestPane-QueryParams] and [send][src-ipc-network-index.js] | Missing | Compare GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS, TRACE, CONNECT and a custom method against a controlled endpoint or the corresponding upstream error. Test repeated query keys, disabled parameters, path variables and encoding. |
| [Inherited request headers][src-ui-RequestPane-RequestHeaders-getInheritedHeaders.js] | Missing | Define the same header in a collection, nested folders and request with different casing. Inspect inheritance, per-request omissions and actual wire values. |
| [Body modes][src-ui-RequestPane-RequestBody-RequestBodyMode-index.js] | Missing | Send no body, JSON, XML, text, SPARQL and URL-encoded fields. Compare content type, encoding, repeated keys, newlines, empty values and response to invalid input. |
| [Files and multipart][src-test-request-multipart-form] and [binary upload][src-test-request-binary-file] | Missing | Send duplicate fields, several files and binary bytes. Verify boundaries, filenames, MIME types and exact contents. Remove a referenced file and inspect the error. |
| [Redirects and timeouts][src-ui-RequestPane-Settings-index.js] | Missing | Compare inherited and overridden deadlines, disabled follow, redirect limit and authorization forwarding between two controlled origins using dummy headers. |
| [HTTP/2 negotiation][src-pkg-bruno-requests-src-utils-http2] and [collection override][src-ui-CollectionSettings-HttpSettings-index.js] | Beta | Compare HTTP/1.1, auto and forced HTTP/2 against servers advertising different versions. Inspect negotiated protocol, fallback and visible errors. Check GraphQL's separate override. |
| [TLS and CA settings][src-ui-Preferences-General-index.js], [client certificates][src-test-ssl] | Missing | Verify trusted and untrusted local certificates, custom and default roots, hostname mismatch and mutual TLS. Check collection overrides and removal of a client certificate. |
| [Proxy settings][src-ui-Preferences-ProxySettings] and [PAC][src-test-proxy] | Missing | Observe direct, manual, system and PAC routing with and without exclusions. Compare collection overrides, proxy failures and redaction in diagnostics. |
| [Cookies][src-test-cookies] | Missing | Receive cookies, inspect and edit raw and structured values, check host, path, expiry and secure rules on subsequent sends, restart and delete. |
| [Authentication menu][src-ui-RequestPane-Auth-AuthMode-index.js] and [protocol-specific choices][src-app-utils-common-constants.js] | Missing | Compare no auth, inheritance, Basic, Bearer and API key placement. Switch modes without losing drafts, then check which credentials reach the fixture and which choices appear for WebSocket and gRPC. |
| [Challenge and signed authentication][src-ui-RequestPane-Auth] and [transport helpers][src-pkg-bruno-requests-src-auth] | Missing | Exercise Digest, NTLM, AWS SigV4, OAuth 1.0, WSSE and Akamai EdgeGrid against controlled fixtures with synthetic credentials. Check accepted and rejected calls and displayed failures for each mode. |
| [OAuth 2.0 grants][src-ui-RequestPane-Auth-OAuth2-GrantTypeSelector-index.js] and [authorization code][src-ui-RequestPane-Auth-OAuth2-AuthorizationCode-index.js] | Missing | Use a local identity provider for authorization code with PKCE, implicit, password and client credentials. Compare browser callbacks, extra parameters, token placement, refresh, clearing credentials and user cancellation. |

## Other protocols and response inspection

| User flow and upstream source | Preview | Observable check |
| --- | --- | --- |
| [GraphQL][src-test-graphql] and [query builder][src-ui-RequestPane-QueryBuilder] | Missing | Introspect a schema with headers, browse docs, build a nested query with variables, run a mutation and inspect partial data with errors. Repeat with introspection unavailable. |
| [WebSocket][src-test-websockets] and [settings][src-ui-RequestPane-WSSettingsPane-index.js] | Missing | Connect with query, headers and subprotocols. Send saved text, XML and JSON messages. Compare incoming order, formatting, keepalive, disconnect, timeout and reconnect. |
| [Server-sent events][src-test-sse] | Missing | See events incrementally before EOF. Compare formatting, counts and elapsed time. Cancel midstream and confirm no later event appears. |
| [gRPC discovery][src-ui-RequestPane-GrpcQueryUrl], [protobuf management][src-test-protobuf] and [reflection][src-test-grpc] | Missing | Import a proto with dependencies, choose import paths, find a method, generate a message and copy the grpcurl command. Repeat using reflection and a missing method. |
| [gRPC execution][src-pkg-bruno-requests-src-grpc-grpc-client.js] and [response pane][src-ui-ResponsePane-GrpcResponsePane] | Missing | Check unary, client, server and bidirectional streaming. Compare metadata, large integer fields, per-message order, trailers, status, cancellation and failure. |
| [Response details][src-ui-ResponsePane] and [timing][src-test-response-response-time.spec.ts] | Missing | Inspect status, reason, headers, size, time and HTTP version on success and non-2xx responses. Compare copy, clear, download and layout changes. Verify downloaded bytes. |
| [Formats][src-app-utils-response-index.js], [filters][src-ui-ResponsePane-QueryResult-QueryResultFilter-index.js] and [previews][src-ui-ResponsePane-QueryResult-QueryResultPreview] | Missing | Change raw, hex, Base64, JSON, JavaScript, HTML and XML views. Check JSONPath and XPath filtering, malformed bodies, images, media, PDF and a response above the preview limit. |
| [Stored requests][src-electron-services-request-logs-index.js] and [timeline][src-ui-ResponsePane-Timeline-buildEntries.js] | Partial. Response previews with request metadata, scoped search and removal. | Review previous requests with redirects, OAuth and scripted calls. Compare order, filtering, pagination, retention after restart and clearing a single timeline. |
| [Response examples][src-test-response-example] | Missing | Save a request and response as an example, edit, duplicate, retry and remove it. Round-trip a multipart example and a binary preview. |

## Variables, scripts and automation

| User flow and upstream source | Preview | Observable check |
| --- | --- | --- |
| [Environment management][src-test-environments] and [inheritance][src-ui-Environments-Common-InheritsFrom] | Missing | Create, color, copy, rename, inherit, select and delete collection and workspace/global environments. Compare overrides and warnings after a parent change. |
| [Variable scopes][src-app-utils-common-constants.js], [types][src-test-variable-datatypes] and [interpolation][src-test-interpolation] | Missing | Resolve collisions across runtime, request, folder, collection, environment, global and process values. Check typed strings, numbers, booleans, objects, references, dynamic values, prompts and unresolved names. |
| [Variable sidebar][src-test-variables-sidebar], [autocomplete][src-test-autocomplete] and [set as variable][src-test-set-as-variable] | Missing | Inspect the winning scope, insert a completion, store a response value in another scope and use it in a new request. Check tooltips and keyboard selection. |
| [Dotenv editor][src-ui-Environments-DotEnvFileEditor] and [watcher][src-electron-app-dotenv-watcher.js] | Missing | Switch raw and tabular editing, save quoted and multiline values, make an external change and confirm the next request uses the updated file. |
| [Secret store][src-electron-store-env-secrets.js] and [sensitive field warnings][src-test-request-sensitive-field-warnings] | Missing | Mark a synthetic variable secret, restart and verify substitution. Inspect source files, exports, logs and traces for unintended disclosure. Check the plaintext warning and removal from storage. |
| [Safe and developer modes][src-ui-SecuritySettings-JsSandboxMode-index.js] and [script environments][src-pkg-bruno-js-src-sandbox] | Missing | Open an untrusted collection and check the initial mode and permission prompts. Compare allowed libraries and denied access with harmless fixtures. Confirm mode changes remain scoped to the intended collection. |
| [Pre-request and post-response scripts][src-test-scripting] and [Bruno API][src-pkg-bruno-js-src-bru.js] | Missing | Check collection, folder and request sequencing. Mutate a header, inspect a response, set a typed variable, perform a nested fixture request and read the new value on the next send. |
| [gRPC scripts][src-ui-RequestPane-GrpcScript-index.js] | Missing | Log actions before the call, before each outgoing message, after each incoming message and at completion. Verify order and error presentation for a stream. |
| [Assertions][src-ui-RequestPane-Assertions-AssertionOperator-index.js], [tests][src-pkg-bruno-js-src-runtime] and [script errors][src-test-script-errors] | Missing | Compare equality, range, pattern, type, null and missing-field checks. Run passing and failing tests, locate a script error in the correct editor and confirm partial results remain visible. |
| [Runner configuration][src-ui-RunnerResults-RunConfigurationPanel-index.jsx] and [results][src-ui-RunnerResults-index.jsx] | Missing | Run collections and folders. Reorder, select by inherited tags, delay, skip, change the next request, cancel and rerun. Compare pass, fail and skipped filters. The pinned selector disables gRPC and WebSocket. |
| [Mock server][src-ui-MockServer], [matching rules][src-ui-MockServer-MockResponse-MockResponseRules-index.js] and [tests][src-test-mock-server] | Missing | Create and clone a mock from a collection or spec. Match path, header, query and body rules. Inspect fallback, CORS and logs with an independent client. Edit, restart and confirm stop releases the port. |

## Import, export, API design and documentation

| User flow and upstream source | Preview | Observable check |
| --- | --- | --- |
| [File, paste, URL and bulk import][src-app-utils-importers-import-sources.js] | Missing | Import a local file, pasted content and a URL. Mix valid and invalid collections in a batch and inspect skipped filenames. Distinguish a workspace ZIP from a collection ZIP and reject mixed ZIP selections. |
| [Bruno JSON][src-app-utils-importers-bruno-collection.js], [bundled OpenCollection][src-app-utils-importers-opencollection.js] and [sharing][src-ui-ShareCollection-index.js] | Missing | Read legacy JSON and bundled YAML. Export a folder ZIP and bundled YAML, then reopen both. Compare order, examples and variables. Keep Git metadata and external symlink targets out of the archive. |
| [Postman import][src-app-utils-importers-postman-collection.js], [translation][src-pkg-bruno-converters-src-postman] and [export][src-ui-Sidebar-Collections-Collection-ExportCollection-ExportToPostman-index.js] | Missing | Exercise 2.0, 2.1, wrapped and v3-shaped inputs. Compare examples, auth, script translation or preservation and package warnings. Inspect export exclusions for gRPC and WebSocket. Reject unsupported schemas. |
| [Insomnia][src-app-utils-importers-insomnia-collection.js], [cURL][src-test-import-curl] and [WSDL][src-app-utils-importers-wsdl-collection.js] | Missing | Import Insomnia v4 and v5 examples, paste a quoted cURL command and convert a WSDL with local references. Compare resulting requests on the wire and surface missing references. |
| [Environment import][src-test-environments-import-environment] and [export formats][src-ui-Environments-Common-ExportEnvironmentModal-index.js] | Missing | Import Bruno and Postman environments with name conflicts and disabled fields. Export as a JSON object, array or separate files. Reopen and compare scopes, types, secret handling and colors. |
| [Swagger 2 and OpenAPI][src-app-utils-importers-openapi-collection.js] and [conversion settings][src-ui-Sidebar-ImportSettings] | Missing | Generate requests from JSON and YAML. Compare grouping, names, auth placement, parameters, examples and unresolved references. Test Swagger 2 separately from OpenAPI 3. |
| [Spec editor][src-ipc-apiSpec.js], [Swagger view][src-ui-ApiSpecPanel-Renderers-Swagger] and [generation][src-test-api-spec-create-from-collection] | Missing | Create, clone, rename, edit, validate and preview a workspace spec. Generate a collection and generate a spec from a collection. Check that secret values stay out of generated files. |
| [OpenAPI sync][src-ipc-openapi-sync.js] and [source approval][src-test-openapi-sync] | Missing | Compare a changed source with local edits. Review additions, removals and drift per endpoint. Preserve selected local values, reject an unapproved source and confirm cancel leaves files unchanged. |
| [Rich docs][src-test-richtext-editor] and [HTML generation][src-test-collection-generate-docs] | Missing | Round-trip Markdown, links, lists, tables and code through both editors. Export HTML with selected environments, verify hierarchy and Git links and inspect for secret leakage. |
| [Request code generation][src-app-utils-codegenerator-targets.js] and [code view][src-ui-Sidebar-Collections-Collection-CollectionItem-GenerateCodeItem] | Missing | Choose cURL and at least one language client. Copy generated code and compare its request to the original fixture. Enumerate the remaining targets before marking the row complete. |

## Desktop integrations and edition limits

| User flow and upstream source | Preview | Observable check |
| --- | --- | --- |
| [Git clone][src-ipc-git.js] and [workspace links][src-test-workspace-git-backed-collections] | Missing | Pick a branch of a public fixture repository, clone and reopen the collection. Compare missing Git, unavailable remotes, cancellation and workspace linkage. |
| [Display preferences][src-ui-Preferences-Display], [themes][src-ui-Preferences-Themes] and [shortcuts][src-test-shortcuts] | Missing | Change theme, zoom, font and a keybinding. Restart, navigate by keyboard and check focus, search, save and tab shortcuts. |
| [Developer tools][src-ui-Devtools-Console-index.js] and [terminal][src-ipc-terminal.js] | Missing | Inspect console, network and resource panels, filter and clear entries, open and close a terminal session and verify process cleanup. |
| [Cache controls][src-ui-Preferences-Cache-index.js] | Beta | Toggle file caching, edit a collection externally and reopen. Clear file, search and TLS session caches independently. Verify source files survive. |
| [Collection apps][src-ui-CollectionApp] and [request app context][src-ui-AppView-webview-bridge.js] | Missing | Create and clone an app, switch code and preview, use fixture request data and check the isolation boundary before enabling live content. |
| [AI preferences][src-ui-Preferences-AI] and [assistant][src-test-ai-assist] | Beta | With a local test provider, opt in, check script completion, chat and documentation generation. Confirm redaction, cancellation and no provider calls while disabled. |
| [Edition-dependent functions][pricing] | Verify | Check the pinned open build for Git operations beyond clone, workspace and sync limits, managed secrets, external runner datasets and report export. Record the visible result or upgrade prompt separately for each. |

[Bruno's edition comparison][pricing] lists public Git providers, two workspaces and five monthly OpenAPI syncs for Open Source. It places private provider access, several Git write operations, managed secret integrations, data-driven runs and desktop report generation in paid tiers. This page can change independently of the pinned code. Do not infer exact runtime limits from the page or infer free access from a shared module. Keep commercial-only functions and organization administration outside the open desktop target unless the reference build demonstrates otherwise.

The [Golden Edition dialog][src-ui-Sidebar-GoldenEdition-index.js] mentions features that also have public implementation and tests, including gRPC and WebSocket. Its text alone cannot settle edition scope. Socket.IO, MQTT and load testing remain unconfirmed. The [desktop request type list][src-app-utils-common-constants.js] covers HTTP, GraphQL, gRPC and WebSocket. The [separate CLI][src-pkg-bruno-cli] and its [JUnit report test][src-test-runner-collection-run-report-collection-run-report.spec.ts] do not establish a desktop feature.

[pricing]: https://www.usebruno.com/pricing
[src-ui-Preferences-Beta-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Preferences/Beta/index.js
[src-ipc-network-prepare-request.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/ipc/network/prepare-request.js
[src-ipc-network-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/ipc/network/index.js
[src-ui-ResponsePane-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/ResponsePane/index.js
[src-ui-ResponsePane-Timeline-TimelineItem-Common-Headers-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/ResponsePane/Timeline/TimelineItem/Common/Headers/index.js
[src-app-utils-common-bulkKeyValueUtils.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/common/bulkKeyValueUtils.js
[src-test-request-body-scroll-fixtures-collection-headers-many.bru]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/request/body-scroll/fixtures/collection/headers-many.bru
[src-app-utils-timeline-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/timeline/index.js
[src-app-hooks-useExpandedRows-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/hooks/useExpandedRows/index.js
[src-test-onboarding]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/onboarding
[src-test-open-collection-modal]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/open-collection-modal
[src-ipc-workspace.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/ipc/workspace.js
[src-electron-utils-workspace-config.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/utils/workspace-config.js
[src-pkg-bruno-filestore-src-formats-bru]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-filestore/src/formats/bru
[src-pkg-bruno-lang-v2-src]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-lang/v2/src
[src-pkg-bruno-filestore-src-formats-yml]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-filestore/src/formats/yml
[src-pkg-bruno-filestore-src-constants.ts]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-filestore/src/constants.ts
[src-ipc-yml-migration.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/ipc/yml-migration.js
[src-ipc-collection.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/ipc/collection.js
[src-test-collection]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/collection
[src-test-folder]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/folder
[src-test-naming-collisions]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/naming-collisions
[src-electron-app]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/app
[src-test-mounting]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/mounting
[src-test-sidebar]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/sidebar
[src-ui-GlobalSearchModal]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/GlobalSearchModal
[src-test-transient-requests]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/transient-requests
[src-test-scratch-requests]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/scratch-requests
[src-test-snapshots]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/snapshots
[src-ui-CollectionSettings-Presets-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/CollectionSettings/Presets/index.js
[src-test-preferences-autosave]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/preferences/autosave
[src-ui-RequestPane-QueryUrl-HttpMethodSelector-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/QueryUrl/HttpMethodSelector/index.js
[src-ui-RequestPane-QueryParams]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/QueryParams
[src-ui-RequestPane-RequestHeaders-getInheritedHeaders.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/RequestHeaders/getInheritedHeaders.js
[src-ui-RequestPane-RequestBody-RequestBodyMode-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/RequestBody/RequestBodyMode/index.js
[src-test-request-multipart-form]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/request/multipart-form
[src-test-request-binary-file]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/request/binary-file
[src-ui-RequestPane-Settings-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/Settings/index.js
[src-pkg-bruno-requests-src-utils-http2]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-requests/src/utils/http2
[src-ui-CollectionSettings-HttpSettings-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/CollectionSettings/HttpSettings/index.js
[src-ui-Preferences-General-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Preferences/General/index.js
[src-test-ssl]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/ssl
[src-ui-Preferences-ProxySettings]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Preferences/ProxySettings
[src-test-proxy]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/proxy
[src-test-cookies]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/cookies
[src-ui-RequestPane-Auth-AuthMode-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/Auth/AuthMode/index.js
[src-app-utils-common-constants.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/common/constants.js
[src-ui-RequestPane-Auth]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/Auth
[src-pkg-bruno-requests-src-auth]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-requests/src/auth
[src-ui-RequestPane-Auth-OAuth2-GrantTypeSelector-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/Auth/OAuth2/GrantTypeSelector/index.js
[src-ui-RequestPane-Auth-OAuth2-AuthorizationCode-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/Auth/OAuth2/AuthorizationCode/index.js
[src-test-graphql]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/graphql
[src-ui-RequestPane-QueryBuilder]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/QueryBuilder
[src-test-websockets]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/websockets
[src-ui-RequestPane-WSSettingsPane-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/WSSettingsPane/index.js
[src-test-sse]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/sse
[src-ui-RequestPane-GrpcQueryUrl]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/GrpcQueryUrl
[src-test-protobuf]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/protobuf
[src-test-grpc]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/grpc
[src-pkg-bruno-requests-src-grpc-grpc-client.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-requests/src/grpc/grpc-client.js
[src-ui-ResponsePane-GrpcResponsePane]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/ResponsePane/GrpcResponsePane
[src-ui-ResponsePane]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/ResponsePane
[src-test-response-response-time.spec.ts]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/response/response-time.spec.ts
[src-app-utils-response-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/response/index.js
[src-ui-ResponsePane-QueryResult-QueryResultFilter-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/ResponsePane/QueryResult/QueryResultFilter/index.js
[src-ui-ResponsePane-QueryResult-QueryResultPreview]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/ResponsePane/QueryResult/QueryResultPreview
[src-electron-services-request-logs-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/services/request-logs/index.js
[src-ui-ResponsePane-Timeline-buildEntries.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/ResponsePane/Timeline/buildEntries.js
[src-test-response-example]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/response/example
[src-test-environments]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/environments
[src-ui-Environments-Common-InheritsFrom]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Environments/Common/InheritsFrom
[src-test-variable-datatypes]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/variable-datatypes
[src-test-interpolation]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/interpolation
[src-test-variables-sidebar]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/variables-sidebar
[src-test-autocomplete]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/autocomplete
[src-test-set-as-variable]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/set-as-variable
[src-ui-Environments-DotEnvFileEditor]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Environments/DotEnvFileEditor
[src-electron-app-dotenv-watcher.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/app/dotenv-watcher.js
[src-electron-store-env-secrets.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/store/env-secrets.js
[src-test-request-sensitive-field-warnings]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/request/sensitive-field-warnings
[src-ui-SecuritySettings-JsSandboxMode-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/SecuritySettings/JsSandboxMode/index.js
[src-pkg-bruno-js-src-sandbox]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-js/src/sandbox
[src-test-scripting]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/scripting
[src-pkg-bruno-js-src-bru.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-js/src/bru.js
[src-ui-RequestPane-GrpcScript-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/GrpcScript/index.js
[src-ui-RequestPane-Assertions-AssertionOperator-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RequestPane/Assertions/AssertionOperator/index.js
[src-pkg-bruno-js-src-runtime]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-js/src/runtime
[src-test-script-errors]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/script-errors
[src-ui-RunnerResults-RunConfigurationPanel-index.jsx]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RunnerResults/RunConfigurationPanel/index.jsx
[src-ui-RunnerResults-index.jsx]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/RunnerResults/index.jsx
[src-ui-MockServer]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/MockServer
[src-ui-MockServer-MockResponse-MockResponseRules-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/MockServer/MockResponse/MockResponseRules/index.js
[src-test-mock-server]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/mock-server
[src-app-utils-importers-import-sources.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/importers/import-sources.js
[src-app-utils-importers-bruno-collection.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/importers/bruno-collection.js
[src-app-utils-importers-opencollection.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/importers/opencollection.js
[src-ui-ShareCollection-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/ShareCollection/index.js
[src-app-utils-importers-postman-collection.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/importers/postman-collection.js
[src-pkg-bruno-converters-src-postman]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-converters/src/postman
[src-ui-Sidebar-Collections-Collection-ExportCollection-ExportToPostman-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Sidebar/Collections/Collection/ExportCollection/ExportToPostman/index.js
[src-app-utils-importers-insomnia-collection.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/importers/insomnia-collection.js
[src-test-import-curl]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/import/curl
[src-app-utils-importers-wsdl-collection.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/importers/wsdl-collection.js
[src-test-environments-import-environment]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/environments/import-environment
[src-ui-Environments-Common-ExportEnvironmentModal-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Environments/Common/ExportEnvironmentModal/index.js
[src-app-utils-importers-openapi-collection.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/importers/openapi-collection.js
[src-ui-Sidebar-ImportSettings]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Sidebar/ImportSettings
[src-ipc-apiSpec.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/ipc/apiSpec.js
[src-ui-ApiSpecPanel-Renderers-Swagger]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/ApiSpecPanel/Renderers/Swagger
[src-test-api-spec-create-from-collection]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/api-spec/create-from-collection
[src-ipc-openapi-sync.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/ipc/openapi-sync.js
[src-test-openapi-sync]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/openapi-sync
[src-test-richtext-editor]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/richtext-editor
[src-test-collection-generate-docs]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/collection/generate-docs
[src-app-utils-codegenerator-targets.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/utils/codegenerator/targets.js
[src-ui-Sidebar-Collections-Collection-CollectionItem-GenerateCodeItem]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Sidebar/Collections/Collection/CollectionItem/GenerateCodeItem
[src-ipc-git.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/ipc/git.js
[src-test-workspace-git-backed-collections]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/workspace/git-backed-collections
[src-ui-Preferences-Display]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Preferences/Display
[src-ui-Preferences-Themes]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Preferences/Themes
[src-test-shortcuts]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/shortcuts
[src-ui-Devtools-Console-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Devtools/Console/index.js
[src-ipc-terminal.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-electron/src/ipc/terminal.js
[src-ui-Preferences-Cache-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Preferences/Cache/index.js
[src-ui-CollectionApp]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/CollectionApp
[src-ui-AppView-webview-bridge.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/AppView/webview-bridge.js
[src-ui-Preferences-AI]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Preferences/AI
[src-test-ai-assist]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/ai-assist
[src-ui-Sidebar-GoldenEdition-index.js]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-app/src/components/Sidebar/GoldenEdition/index.js
[src-pkg-bruno-cli]: https://github.com/usebruno/bruno/tree/67a5b488e918d35f7d44c8660b4c15dd63bf6510/packages/bruno-cli
[src-test-runner-collection-run-report-collection-run-report.spec.ts]: https://github.com/usebruno/bruno/blob/67a5b488e918d35f7d44c8660b4c15dd63bf6510/e2e/tests/runner/collection-run-report/collection-run-report.spec.ts
