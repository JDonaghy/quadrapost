# Parity pass: quadrapost vs. Bruno's main screen

This issue asked for a side-by-side capture, at the same window size, of the
`--gui` build and the TUI, in four states (empty, request open, JSON
response, many tabs), saved next to screenshots of Bruno itself doing the
same four things.

## What's actually here, and why it's partial

This capture round ran inside a sandboxed, headless Linux worker with no
display and no macOS machine. Two of the three things a full pass needs
weren't available to it:

- **The `--gui` (native) build.** `src/main.ts`'s own `app.runNative()` call
  throws `NoNativeBackendError` in this environment -- there is no native
  backend registered here at all, independent of whether quadraui-node's own
  GUI milestone (referenced in this issue as "#3142") has shipped. A macOS
  machine with a released native build is required to capture this half;
  neither is available to this worker.
- **Real Bruno screenshots.** This worker has no way to run the Electron app
  itself (no display, no Electron) and no permission in this session to
  fetch reference images from `usebruno/bruno`'s own README/docs. Nothing
  under this directory is a real Bruno screenshot; inventing one would
  violate this repo's own "gaps are the deliverable -- never fake them"
  rule.

What *is* here: `tui/` holds four plain-text captures of quadrapost's own
TUI, taken headlessly through `tests/harness.ts`'s `boot()` (the same
harness `tests/*.test.ts` drives) at a fixed 160x44 character grid --
large enough to show the full shell without truncation; this sandbox has no
way to measure Bruno's own default Electron window in pixels against a
terminal's own cell size, so this is a documented choice, not a verified
match to it.

- `tui/01-empty.txt` -- no tab open, the sidebar's idle default.
- `tui/02-request-open.txt` -- `ping` open: request bar, Params sub-tab, the
  response pane's own idle placeholder, side-by-side (the default
  orientation).
- `tui/03-json-response.txt` -- `ping` sent against a local HTTP server
  returning a small JSON body, showing the status badge, elapsed time, size,
  and the pretty-printed/highlighted body.
- `tui/04-many-tabs.txt` -- nine tabs open, the tab strip's own overflow
  handling.

A follow-up pass, once a macOS machine and a released native build are both
available, should add `gui/` screenshots (real `.png`s from `--gui`) and a
`bruno/` directory of Bruno's own screenshots (with their own `NOTICE`, the
same attribution `tests/fixtures/` already carries for files copied from
`usebruno/bruno`), then revise the list below from a real side-by-side.

## An unverified assumption

`layout.ts`'s default request | response orientation (side by side) is this
worker's best recollection of Bruno's own main screen, not something this
pass could check: there is no `usebruno/bruno` checkout in this sandbox, and
this session had no permission to fetch `packages/bruno-app/src/components/`
from it (the reference CLAUDE.md names). If Bruno's own default turns out to
be stacked instead, flip `createLayoutState`'s own default in `layout.ts` --
everything else (the toggle, the drag, the tests) is orientation-agnostic.

## Known differences

Everything below is inferred from this repo's own code and its existing
code comments (not from a side-by-side against a real Bruno window, which
this pass couldn't produce). Each is marked by which side it belongs to.

### quadraui-side (reported upstream already; see each module's own doc)

- **No scroll control on `TextDisplay`.** `response_pane.ts`'s Body sub-tab
  paints a scrollbar on a large body, but nothing in `@quadraui/node`'s own
  `TextDisplayOptions`, wire `TextDisplay` struct, or testing harness lets a
  keyboard, mouse wheel, or test drive it off the tail it renders by
  default. Bruno's own response body scrolls freely.
- **No `StyledText` on a tab's own title.** `tabs.ts`'s `TabOptions.title`
  (and the wire's own `TabItem.label`) is a plain `string`, so the method
  prefix in a tab's title (`"GET ping"`) can't be coloured the way the
  sidebar's own method badge is -- visible in every capture above as plain
  text where Bruno colours its own method badges.
- **No spacing/separator between adjacent `StatusBar` segments.** The wire's
  own `StatusBarSegment` (`wire.d.ts`) has only `text`/`fg`/`bg`/`bold`/
  `action_id` -- no gap or divider between one segment and the next, so
  `StatusBar` paints them edge to edge. Was visible in `tui/01-empty.txt`
  as `"bruno-testbenchEnv: No Environment"` and in
  `tui/03-json-response.txt` as `"… 200 OK, 65 msquadrapost"`.
  `status_bar.ts`'s own `segment` doc explains why padding *every* adjacent
  pair app-side was tried and reverted: at this bar's typical 80-column
  test width, the couple of extra characters per gap push a bar that
  already fits right at the edge into overflowing, and `StatusBar` drops a
  whole segment rather than truncating one -- worse than the squeeze it's
  meant to fix. `renderStatusBar` now pads just those two specific pairs
  (the collection name/`Env:` pair, and the right side's last-request
  summary/`"quadrapost"` pair) narrowly enough to stay inside that budget;
  every other adjacent pair stays edge to edge, still tracked here. Bruno's
  own status bar pads each segment with visible horizontal space.

### app-side

- **The orientation toggle is a labelled text button, not an icon.** Bruno's
  own toggle lives as a small icon pair near the response pane's header.
  `layout.ts`'s `renderMainSplit` instead places one `Button` reading
  `"Layout: Stacked"` / `"Layout: Side by side"` above the whole split --
  a real, honest `Button`, just placed and labelled for legibility in a
  terminal rather than matching Bruno's own icon-only placement pixel for
  pixel.
- **The response pane's own header (status/size/time) is a single
  `TextDisplay` line**, not Bruno's own richer badge row (separate coloured
  chips plus a "Save Response" affordance). `response_pane.ts` already notes
  this as a deliberate simplification, not a missing widget.
- **Params/Headers are a plain `kv_table.ts` `Table`+`Form` pair**, not
  Bruno's own drag-reorderable row list. Reordering isn't attempted here;
  out of this issue's own scope (layout, not the request pane's editors).
