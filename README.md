# grpcAI

Desktop client for calling gRPC and HTTP services, in the spirit of grpcui. Built with Electron, React and TypeScript.

## Features

- **gRPC**: load services through server reflection (v1 and v1alpha) or from local `.proto` files with import paths.
- **All call types**: unary, server streaming, client streaming and bidirectional streaming. Streams can be cancelled.
- **Request form** generated from the message schema: nested messages, repeated fields, maps, oneofs, enums, proto3 `optional`, and well-known types (Timestamp, Duration, wrappers, Struct, Value, Any, FieldMask). Switch to a JSON editor at any time; both edit the same request.
- **Metadata** to send, plus response headers and trailers shown under the response.
- **TLS**: system certificates by default (corporate CAs work), custom CA, client certificates, hostname check override and `:authority` override.
- **HTTP**: any base URL, with an optional OpenAPI 3 or Swagger 2 document (URL or file) whose operations are grouped by tag. Free-form custom requests are always available.
- **Requests** holds independent gRPC and HTTP tabs. Open tabs stay visible in Pages. Click any tab to switch straight to that request.
- **Pages** shows agent-written HTML reports. Select a request link to inspect its draft and latest response below the report. Choose **Open in Requests** to switch to its tab, or **Keep** to add it while staying on the report.

## Install and updates

Download the build for your platform from [Releases](https://github.com/Svovoniks/grpcAI/releases). The app checks for updates shortly after launch (Settings → General → Check for updates automatically) and asks before installing; Settings → About checks on demand. A downloaded update installs when you press **Restart now** or the next time you quit.

- **macOS:** drag the app to Applications. Releases are signed with a self-signed certificate and not notarized, so the first start needs System Settings → Privacy & Security → **Open Anyway**. Updates install without that step.
- **Windows:** run the installer; SmartScreen may warn because it is not signed.
- **Linux:** make the AppImage executable and run it. Updates work when you run the AppImage itself.

## Settings

Settings (⌘, or the gear in the sidebar) has a search box and these sections: **General** (appearance, restore tabs, automatic updates), **Requests** (default timeout for new servers, whether new tabs open in Form or JSON, code font size), **Agents** (whether agents may run queries or add servers, and one-click setup for Claude Code, Codex or any MCP client), **Data** and **About**. Changes apply immediately and are saved to `settings.json` next to `workspace.json`.

## Development

```sh
npm install          # also downloads the Electron binary
npm run dev          # app with hot reload
npm run build        # production bundles in out/
npm start            # run the built app
npm test             # unit and integration tests
npm run typecheck
```

`npm run demo-server` starts a local backend to try the app against:

- gRPC on `127.0.0.1:50051` with reflection: `demo.v1.DemoService` covers every field kind and streaming mode.
- HTTP on `http://127.0.0.1:50052`, with its spec at `http://127.0.0.1:50052/openapi.json`.

`npm run dist` packages the app for the current platform into `dist/` (`npm run dist:dir` skips the installers).

If npm fails with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` behind a corporate proxy, run it with `NODE_OPTIONS=--use-system-ca`.

## Command line

`npm link` installs a `grpcai` command for managing servers from the terminal:

```sh
grpcai add my-service.example.com:50051 --name "my service"     # gRPC with reflection
grpcai add localhost:50051 --proto ./api/service.proto --import-path ./api
grpcai add secure.example.com:443 --tls --authority secure.example.com
grpcai add https://api.example.com --spec https://api.example.com/swagger.json
grpcai list
grpcai remove "my service"
```

Run `grpcai help` for every option. Adding an address that already exists updates that server. Changes show up in a running app immediately; otherwise they are applied the next time it starts. Under the hood the command queues JSON files in an `inbox` folder next to the app's `workspace.json`, and the app applies them, so the app stays the only writer of the workspace. `GRPCAI_USER_DATA` points the command at a different data folder.

## MCP for AI agents

The app serves MCP over stdio so agents can work in it next to you. Settings → Agents copies the setup command for Claude Code, Codex or a JSON config. The installed app runs the server from its own binary in Node mode (`ELECTRON_RUN_AS_NODE=1`, script `out/main/mcpServer.js` inside the app). Older setups use `grpcAI --mcp`, which still works, but on macOS each such server counts as a running copy of the app: opening grpcAI then shows a dock icon without a window, and updates wait for it to quit. Re-add the server from Settings → Agents to switch. From a development checkout use the `grpcai` command:

```sh
claude mcp add grpcai -- grpcai mcp
```

Tools:

| Tool | What it does |
| --- | --- |
| `list_servers`, `add_server` | See configured servers, add or update one |
| `list_methods`, `describe_method` | Find methods; get request and response fields, enums, oneofs and an example request |
| `fill_query` | Prepare a request in a tab without sending it, with a title and description |
| `run_query` | Send a request in a new named tab (or an existing one) and return the response |
| `list_tabs`, `get_tab` | See visible and hidden tabs, their requests, run marks and latest responses |
| `open_tab` | Reveal an existing tab in Requests without sending it |
| `create_page`, `update_page` | Publish an HTML report in Pages or revise its title or HTML |
| `list_pages`, `get_page` | Find reports and linked request IDs or read the full HTML |
| `update_tab`, `close_tab` | Rename a tab, change its description, close it |

The app must be running: the MCP server forwards each call to it over a socket in the app's data folder that only your user can open. Tabs opened by an agent are marked with ✦, and descriptions show under the request bar where you can edit them. `run_query` is flagged as having side effects, so clients that confirm such tools will ask before a request is sent. Double click a tab to rename it yourself.

### Reports with linked requests

1. Pass `hidden: true` to `fill_query` or `run_query` for each new request in a test. Hidden requests ignore `focus`. Reusing an existing tab preserves its visibility.
2. Use `link` to preview, `open_link` to open in Requests, or `run_link` to open and send in one click. All three links appear under `opened` or `updated` for `fill_query`. Replace `TAB_ID` with the draft's ID when calling `create_page`.

   ```json
   {
     "title": "Order checks",
     "html": "<a href='grpcai://tabs/TAB_ID'>Preview</a> <a href='grpcai://requests/TAB_ID'>Open draft</a> <a href='grpcai://run/TAB_ID'>Run order lookup</a>"
   }
   ```

3. Use `update_page` with the returned `page` ID and a new `html` or `title`. Creating a report opens it by default. Updates happen in the background. Set `focus` to override either default.

Reports support self-contained HTML, inline CSS and embedded data images. The sandbox blocks scripts and network requests. Opening a report, previewing a request or opening a draft never sends it. Each link points to the current tab contents, so use separate IDs to compare different runs.

Label `run_link` anchors clearly. Clicking a ▶ link sends the current request immediately, including any edits since the report was created. Clicking again after the call finishes runs it again. If the call is still running, grpcAI shows it without starting a second call. With **Settings → Agents → Agents can run queries** off, ▶ links only open the request.

grpcAI saves reports and completed responses for hidden, linked or agent-prepared requests in the local `workspace.json`, including response bodies and metadata. Treat this file as sensitive. With **Restore tabs on launch** off, linked requests reopen hidden. Closing a linked request also hides it. Deleting a page removes its hidden requests unless another page links to them. Visible tabs are kept. Unlinked hidden requests can be removed with `close_tab`.

### Run marks

Use `fill_query` for a draft you want the user to send. The user can click **Send** even when agents cannot run queries. grpcAI shows the run mark outside the report HTML, in the preview and on agent-prepared tabs. Tools can read `run_status`. Only grpcAI sets it.

- **Not run** means there is no recorded run for this version of the request. Changing the body, target or enabled headers clears the previous result. Renaming a tab keeps it.
- **Running** means the call is still in progress.
- **Ran** means grpcAI received the displayed response for this request. A server error also counts as a reply. Check the response status before deciding whether the test passed.
- **Unconfirmed** means grpcAI could not confirm a reply. The server may have received the request, so check before retrying.
- **Unverified** identifies saved results grpcAI cannot verify. The evidence stays in memory so editing the workspace file cannot create a verified run. After quitting and restarting grpcAI, saved responses remain available as unverified.

## Shortcuts

| Keys | Action |
| --- | --- |
| ⌘↵ | Send |
| ⌘T | New tab |
| Ctrl+, or Ctrl+. | Switch to the previous or next visible request tab. Uses the physical < and > keys on a US keyboard, with or without Shift. |
| ⌘W | Close tab |
| ⌘⇧N | Add server |
| ⌘P | Find a method |
| Ctrl+F or ⌘F | Find text in the current report. Enter and Shift+Enter move between matches. Esc closes search. |
| ⌘B | Show or hide the sidebar |
| ⌘, on macOS or Ctrl+Alt+, on Windows and Linux | Settings |
| ⌘-click a server | Open it in a new tab |
| ⌘-click or Ctrl-click a request link in Pages | Open the request in a background tab without sending it, even for ▶ links |
| Drag a request tab or a page in the sidebar | Reorder it |
| Double click a tab | Rename it |

## Layout

- `src/main`: Electron main process. `grpc/` handles reflection, `.proto` loading, JSON conversion and calls. `http/` handles OpenAPI import and requests. `store.ts` persists the workspace to `workspace.json` in the app's user data folder.
- `src/preload`: the IPC bridge exposed to the UI as `window.api`.
- `src/renderer`: the React UI.
- `src/shared/types.ts`: types shared across processes.
- `test/`: Vitest suites, including integration tests against a live gRPC server.

## Releases

Bump the version in `package.json`, then push a tag `app-v<version>`:

```sh
git tag app-v0.2.0 && git push origin app-v0.2.0
```

The **Release** workflow checks that the tag matches `package.json`, runs the tests, creates a draft release and builds macOS (arm64 and x64, one job so they share `latest-mac.yml`), Windows and Linux into it. Once every platform has uploaded, it checks that each update manifest and every file it names is present, then publishes the release. The app reads its manifests from `releases/latest/download`, so it never sees a draft. **Release retry** re-runs builds that GitHub cancelled because no runner picked them up.

Secrets the workflow needs:

- `MACOS_CODESIGN_P12` (base64 of a `.p12`) and `MACOS_CODESIGN_P12_PASSWORD`: a self-signed code-signing certificate named exactly **grpcAI Self-Signed**. Create it once in Keychain Access → Certificate Assistant → Create a Certificate (type Code Signing), export it with its private key as `.p12`, then `base64 -i grpcai.p12 | pbcopy`. Keep the same certificate forever: macOS installs an update only when it is signed with the certificate of the running app.

Updates are checked against the hashes in the release manifests, downloaded over HTTPS from GitHub. On macOS the system also refuses an update that is not signed with the same certificate as the installed app. The feed URL is in `electron-builder.yml`.

To try the update flow locally, build two versions with `npm run dist`, serve the newer one's `dist/` folder over HTTP and start the older app with `GRPCAI_UPDATE_URL=http://127.0.0.1:<port>/`.
