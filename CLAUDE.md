# quadrapost: rules for workers

quadrapost recreates the main screen of Bruno (usebruno/bruno, an MIT Electron API client) on quadraui's Node bindings, `@quadraui/node`. One TypeScript codebase runs in the terminal and, with `--gui`, as a native window. **Its purpose is to find quadraui rendering and layout gaps against a real Electron UI.** A working API client is a side effect.

## Gaps are the deliverable — never fake them
- Build the UI only from `@quadraui/node` / `@quadraui/node/app` widgets and layout. Don't hand-draw widgets, use box-drawing or ASCII stand-ins for a missing widget, or reimplement something quadraui should provide.
- If quadraui can't do what Bruno's UI does (a widget, a property, styling, an event), build the nearest honest version. Then end with `ISSUE_RESOLUTION: partial` and name the exact quadraui gap: the widget, what's missing and where Bruno does it. The coordinator files it upstream. That's a planned partial, not a scope cut.
- Bruno's renderer is the reference for look and behaviour: `packages/bruno-app/src/components/` in usebruno/bruno.

## Architecture
- `src/model.ts` / `src/collection.ts`: Bruno collection on disk → typed model, parsed with `@usebruno/lang`. No hand-written `.bru` parser.
- `src/state.ts`: all app state, one place. UI modules read state and emit events; they don't own state.
- One module per screen region (`sidebar.ts`, `tabs.ts`, `request_bar.ts`, `request_pane.ts`, `response_pane.ts`, `layout.ts`), composed in `src/app.ts`. `src/main.ts` stays tiny: parse args, then run TUI or `startNative`.
- HTTP goes through `src/http.ts` (Node `fetch`, abortable) and must never block the UI.
- Edits stay in memory. Never write to `.bru` files.

## Naming and licence
- Don't use Bruno's name or logo as branding for this app. Describe it as "a quadraui recreation of Bruno's main screen".
- MIT. Fixture files copied from usebruno/bruno stay under `tests/fixtures/` with their `NOTICE`.

## Testing
- Every screen-visible behaviour gets a black-box test that boots the app through `tests/harness.ts` (wrapping `@quadraui/node/testing`) at a fixed size, drives it with keys and mouse, and asserts on rendered text. Locate by text, not by coordinates. Pure logic (the loader, HTTP, URL↔params sync) gets unit tests.
- HTTP tests use a local `http.createServer` started by the test. No network access.
- Before finishing, run `npm run typecheck && npm test`.

## Process
- Node ≥ 22 (tests use Node's built-in TypeScript stripping; no ts-node or tsx).
- `gh` is on the deny-list; use plain `git`. Commit and push before your final message, even if unfinished.
- Don't edit README.md or CHANGELOG; the coordinator owns docs.
