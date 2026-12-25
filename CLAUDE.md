# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Branch Studio is a VS Code extension modelled on Visual Studio's "Manage Branches" window: a branch tree in the side bar and a commit graph in an editor tab. The README, UI strings and code are in English.

## Commands

```
npm run build        # bundle extension + webviews into dist/
npm run watch        # same, rebuilding on change
npm run typecheck    # tsc for the host and, separately, for src/webview
npm test             # bundle src/test/*.test.ts into dist-test/ and run with node:test
npm run package      # typecheck, production bundle, .vsix
```

Run one test file or one test (the bundle step is required first):

```
node esbuild.mjs --tests && node --test dist-test/graph.test.js
node esbuild.mjs --tests && node --test --test-name-pattern="branch names" dist-test/git.test.js
```

There is no linter. Neither `build` nor `test` type-checks (esbuild only strips types), so run `typecheck` separately. `F5` in VS Code builds and launches an Extension Development Host.

## Architecture

### Host and two webview pages

`Studio` (`src/studio.ts`) owns all shared state and serves two independent webviews: the Branches view (`webview/sidebarPage.ts` + `tree.ts`) and the history tab (`webview/historyPage.ts` + `history.ts`, `details.ts`). Either can exist without the other, and a page only receives messages after it has sent `ready`.

`src/shared/protocol.ts` is the contract (`ToHost` / `ToWebview`). State flows one way: a page sends `setView` or `action`, the host changes its state and posts `state` / `history` back. Pages do not edit `app.view` or `app.snapshot` themselves. Preferences are the exception: the pages own them and the host only stores them in `globalState`.

### Refresh and history loading

Repository change events → `scheduleRefresh` (debounced; only marks `stale` while no page is visible) → `refresh` (overlapping calls are merged) → `git.snapshot()` → post `state` → `loadHistory` only if the signature (view, tips, upstream tip) changed and the tab is ready.

`historySeq` is bumped whenever the history is invalidated, and async results with an old sequence are dropped; keep that check after any new `await` in this path. `loadMore` pages from the tips pinned at load time, not from the current branch positions.

### Two ways to reach Git

- `src/git.ts` spawns git for everything local. It must not import `vscode` at runtime, because the tests bundle it and run it in plain Node against real temporary repositories. Use `read()` for queries (no optional locks) and `run()` for commands that change the repository (logged to the output channel). The process is forced to an English locale because output and errors are matched by regex.
- Fetch, pull and push go through the built-in `vscode.git` extension API (`src/gitApi.ts`) so that VS Code's sign-in answers credential prompts. The same API provides the `git:` URIs used for diffs.

### Actions

`src/actions.ts` implements every toolbar and context menu operation, including confirmations. Wrap mutations in `busyWhile` (one at a time, progress, error reporting, refresh) and commands that can stop on conflicts in `mayConflict`. Adding an operation touches `ActionName` in `protocol.ts`, the menu (`branchMenu` in `tree.ts`, shared with the history badges, or `commitMenu` in `history.ts`) and the dispatch in `Actions.run`, which is split by whether the action needs a branch or a commit hash.

### File icons

`src/fileIcons.ts` picks the icon theme (vscode-icons when installed, otherwise `workbench.iconTheme`) and sends the icons with the `details` message as `data:` URIs, because changing `localResourceRoots` for another theme reloads the page. The matching rules are in `src/iconTheme.ts`, which, like `git.ts`, must not import `vscode`. Without a theme the page falls back to codicons.

## Webview constraints

- `src/webview/tsconfig.json` has DOM but no Node or VS Code types. `src/shared/` is compiled by both configs, so it can use neither DOM nor Node.
- No UI framework: elements are built with `h()` from `dom.ts`, which inserts text as text. Do not use `innerHTML` with repository data.
- The CSP blocks inline `style` attributes; set styles through `element.style`.
- The history list is virtualized with a fixed row height: `ROW` in `history.ts` must match the row height in `style.css`.
- `GraphBuilder` (`shared/graph.ts`) is incremental: commits must arrive children first, and pages are appended to the same builder.

## Packaging

`.vscodeignore` excludes everything and then allows files one by one, and `vsce` runs with `--no-dependencies`. A new build output or asset must be added there, and runtime dependencies must be bundled by esbuild.
