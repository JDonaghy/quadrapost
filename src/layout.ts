/**
 * The two resizable splits that frame the whole shell: sidebar | main
 * (`SHELL_SPLIT_ID`, built once in `src/app.ts`'s own `view()`) and, per
 * open tab, request | response (`responseSplitId`, built here through
 * {@link renderMainSplit}). Both are a plain `@quadraui/node/app` `Split`:
 * the divider drag and the "remembers its size for the session" behaviour
 * the sidebar | main split gets for free are the engine's own uncontrolled-
 * ratio widget state (`Split`'s own doc, `WidgetState`), keyed by the
 * `id` passed in here -- as long as that `id` stays the same across
 * renders (it does: `SHELL_SPLIT_ID` is a constant, `responseSplitId`
 * is keyed only by the tab's own stable id), nothing in this module has to
 * track a dragged ratio itself.
 *
 * The request | response split additionally toggles between Bruno's two
 * orientations -- side by side (`"horizontal"`, this module's own default;
 * see `docs/parity/GAPS.md` for why this is a best-effort guess rather than
 * a verified match to Bruno's own default, unavailable to check from this
 * checkout) and stacked (`"vertical"`) -- through a small button {@link
 * renderOrientationToggle} builds on its own. `src/app.ts` stacks that
 * button at the top of the response pane, right-aligned, as Bruno does, so
 * the request pane's sub-tabs still sit directly below the request bar. `LayoutState.responseOrientation` is one value
 * shared by every open tab (treated here as a single app-wide preference,
 * not a per-tab one, the simpler of the two readings of "toggles between
 * horizontal and vertical" this issue could mean), held in `src/state.ts`'s
 * `AppState` and flipped by {@link toggleResponseOrientation}; `src/app.ts`
 * is the only writer.
 *
 * Toggling orientation keeps the same `responseSplitId(tabId)`, so a ratio
 * a user already dragged in one orientation carries over as the starting
 * ratio in the other (replacing {@link defaultRatio}'s own 0.5/0.6) --
 * intended, not a bug: the engine's own uncontrolled `Split` state is keyed
 * by this id alone, and giving each orientation its own remembered ratio
 * per tab would need a second id per tab this module doesn't track.
 */
import { Button, Column, Row, Split, TextDisplay } from "@quadraui/node/app";
import type { Node } from "@quadraui/node/app";

/** The sidebar | main split's own stable id -- built once, never per-tab. */
export const SHELL_SPLIT_ID = "shell-split";

export type ResponseOrientation = "horizontal" | "vertical";

/** Which way the request | response split lays out -- shared by every open tab, the same as Bruno's own single app-wide preference. */
export interface LayoutState {
  responseOrientation: ResponseOrientation;
}

/** A fresh `LayoutState`: side by side -- see this module's own doc for why that default is unverified. */
export function createLayoutState(): LayoutState {
  return { responseOrientation: "horizontal" };
}

/** Flips `state.responseOrientation` to the other value -- the toggle button's own `onClick`. */
export function toggleResponseOrientation(state: LayoutState): void {
  state.responseOrientation = state.responseOrientation === "horizontal" ? "vertical" : "horizontal";
}

export function responseSplitId(tabId: string): string {
  return `${tabId}:response-split`;
}

export function orientationToggleButtonId(tabId: string): string {
  return `${tabId}:response-orientation-toggle`;
}

/** The toggle button's own label -- names where a click would take the layout next, not the state it's already in. */
export function orientationToggleLabel(orientation: ResponseOrientation): string {
  return orientation === "horizontal" ? "Layout: Stacked" : "Layout: Side by side";
}

/** The ratio a fresh (never-dragged) split starts at for a given orientation -- `Split`'s own uncontrolled state takes over from here once a user drags it. */
function defaultRatio(orientation: ResponseOrientation): number {
  return orientation === "horizontal" ? 0.5 : 0.6;
}

export interface MainSplitCallbacks {
  onToggleOrientation(): void;
}

/**
 * The request | response orientation toggle button, right-aligned in its
 * own row, for `src/app.ts` to stack at the top of the response pane --
 * where Bruno keeps its own layout toggle. A `1fr` spacer ahead of the
 * button pushes it to the row's right edge.
 *
 * Wrapped in a `Row`, not returned as a bare `Button`: `LayoutOptions.size`
 * sizes a child along its *parent's* main axis only (`nodes.d.ts`'s own
 * doc), and `src/app.ts` stacks this directly inside a `Column`, whose main
 * axis is vertical -- so a `size: "content"` on the `Button` itself only
 * ever bounded its height, never its width, leaving the engine's own
 * cross-axis stretch to size (and hit-test, and paint its background
 * across) the button's width to the full `Column`, the small toggle
 * reading as a full-width banner. Nesting it one level
 * inside a `Row` -- whose main axis is horizontal -- makes that same
 * `size: "content"` bound the button's width instead, to no wider than its
 * own label; the `Row`'s own width in the enclosing `Column` is itself
 * `"content"`-sized, to the one row this single child needs, so it still
 * takes exactly the vertical space it did before this change.
 */
export function renderOrientationToggle(tabId: string, orientation: ResponseOrientation, callbacks: MainSplitCallbacks): Node {
  return Row(
    [
      TextDisplay([], { size: "1fr" }),
      Button(orientationToggleLabel(orientation), {
        id: orientationToggleButtonId(tabId),
        onClick: callbacks.onToggleOrientation,
        size: "content",
      }),
    ],
    { size: "content", padding: { x: 12, y: 4 } },
  );
}

/**
 * One open tab's resizable request | response `Split` itself -- `tabId`
 * keys its own id, so each open tab keeps its own dragged ratio (the
 * orientation itself is shared -- see this module's own doc).
 */
export function renderMainSplit(tabId: string, requestSide: Node, responseSide: Node, orientation: ResponseOrientation): Node {
  return Split(Column([requestSide], { padding: { x: 8, y: 0 } }), responseSide, {
    id: responseSplitId(tabId),
    orientation,
    ratio: defaultRatio(orientation),
  });
}
