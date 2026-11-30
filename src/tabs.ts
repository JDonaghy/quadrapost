/**
 * The request tab strip: one `Tabs` node, one `Tab` per open request.
 * Opening a request that's already open just focuses its tab; closing one
 * (its own close button, a real click's `TabClosed`, or `Ctrl+W`) drops it
 * from `TabsState.open` and picks a sensible neighbour to show instead;
 * `Ctrl+Tab`/`Ctrl+Shift+Tab` cycle through the open tabs in order.
 *
 * Too many tabs to fit is entirely `TabBar`'s own concern -- it auto-scrolls
 * the strip to keep whichever tab is active in view and never slices a
 * label mid-character, the same as a `Tree`'s own scroll; nothing in this
 * module measures or clips anything itself.
 *
 * A tab's content area is built by `TabsCallbacks.renderContent`, which
 * `src/app.ts` supplies -- this module knows nothing about what that
 * content actually is (`src/request_bar.ts`'s method/URL/Send bar today, a
 * request/response pane alongside it once a later issue adds one); it only
 * owns the strip itself and each tab's own edited method/URL, both in
 * memory only (never written back to the `.bru` file, per CLAUDE.md).
 * `isTabDirty` is true exactly when a tab's edited method or URL has
 * diverged from its request's own, same as an editor's unsaved-changes dot.
 *
 * `TabOptions.title` (and the wire's own `TabItem.label`) is a plain
 * `string` -- unlike `TreeRow.text`, there is no `StyledText` span support
 * for a tab's title, so the method prefix here can't be coloured the way
 * the sidebar's own method badge is. Reported upstream; see this issue's
 * closing notes.
 */
import { Tab, Tabs, Text } from "@quadraui/node/app";
import type { Node } from "@quadraui/node/app";
import type { RequestNode } from "./model.ts";
import { pathKey } from "./sidebar.ts";

export const TABS_STRIP_ID = "tabs:strip";
export const TABS_IDLE_TEXT_ID = "tabs:idle";

/** One open request tab: which request it shows, and this tab's own in-memory edit of its method and URL. */
export interface OpenTab {
  /** Stable across re-render: derived from the request's own tree path, so re-opening the same request focuses this tab instead of duplicating it. */
  id: string;
  path: number[];
  request: RequestNode;
  /** This tab's own copy of the request's method -- diverges from `request.method` only in memory, never written back to it. */
  method: string;
  /** This tab's own copy of the request's URL -- diverges from `request.url` only in memory, never written back to it. */
  url: string;
}

/** The tab strip's state: every open tab, and which one is showing. */
export interface TabsState {
  open: OpenTab[];
  /** The `id` of the tab currently shown, or `null` when none is open. */
  activeId: string | null;
}

/** A fresh, empty `TabsState`: no tabs open. */
export function createTabsState(): TabsState {
  return { open: [], activeId: null };
}

/** The stable tab id for a request at `path` -- the same path shape `sidebar.ts`'s own callbacks carry. */
export function tabIdForPath(path: readonly number[]): string {
  return `tab:${pathKey(path)}`;
}

function findTabIndex(state: TabsState, id: string): number {
  return state.open.findIndex((tab) => tab.id === id);
}

/** True once a tab's edited method or URL has diverged from its request's own -- this tab strip's whole notion of "edited". */
export function isTabDirty(tab: OpenTab): boolean {
  return tab.url !== tab.request.url || tab.method !== tab.request.method;
}

/**
 * Opens `request` (found at `path`) as a new tab, or just focuses its tab
 * if `request` is already open -- the same "open or focus" rule a browser's
 * own tab strip follows.
 */
export function openTab(state: TabsState, path: readonly number[], request: RequestNode): void {
  const id = tabIdForPath(path);
  const existing = findTabIndex(state, id);
  if (existing !== -1) {
    state.activeId = id;
    return;
  }
  state.open.push({ id, path: [...path], request, method: request.method, url: request.url });
  state.activeId = id;
}

/**
 * Closes the tab `id`, picking the tab that slides into its place to show
 * next (or the new last tab, if it was the last one) -- the same neighbour
 * a browser's own tab strip activates on a close. Does nothing if `id`
 * isn't open, or isn't the active tab, is unaffected.
 */
export function closeTab(state: TabsState, id: string): void {
  const index = findTabIndex(state, id);
  if (index === -1) {
    return;
  }
  state.open.splice(index, 1);
  if (state.activeId !== id) {
    return;
  }
  state.activeId = state.open.length === 0 ? null : state.open[Math.min(index, state.open.length - 1)].id;
}

/** Closes the active tab (`Ctrl+W`'s own target). Does nothing when no tab is open. */
export function closeActiveTab(state: TabsState): void {
  if (state.activeId !== null) {
    closeTab(state, state.activeId);
  }
}

/** Focuses tab `id`, if it's open. */
export function activateTab(state: TabsState, id: string): void {
  if (findTabIndex(state, id) !== -1) {
    state.activeId = id;
  }
}

/** Cycles the active tab by `delta` (`+1`/`-1`), wrapping around -- `Ctrl+Tab`/`Ctrl+Shift+Tab`'s own effect. Does nothing with zero or one tab open. */
export function activateRelative(state: TabsState, delta: 1 | -1): void {
  if (state.open.length === 0) {
    return;
  }
  const current = state.activeId === null ? -1 : findTabIndex(state, state.activeId);
  const base = current === -1 ? 0 : current;
  const next = ((base + delta) % state.open.length + state.open.length) % state.open.length;
  state.activeId = state.open[next].id;
}

/** Updates tab `id`'s own edited URL -- the request bar's own `onUrlChange`. */
export function setTabUrl(state: TabsState, id: string, url: string): void {
  const tab = state.open.find((candidate) => candidate.id === id);
  if (tab !== undefined) {
    tab.url = url;
  }
}

/** Updates tab `id`'s own edited method -- the request bar's own `onMethodChange`. */
export function setTabMethod(state: TabsState, id: string, method: string): void {
  const tab = state.open.find((candidate) => candidate.id === id);
  if (tab !== undefined) {
    tab.method = method;
  }
}

function tabTitle(tab: OpenTab): string {
  return `${tab.method} ${tab.request.name}`;
}

export interface TabsCallbacks {
  onActivate(id: string): void;
  onClose(id: string): void;
  /** Builds a tab's own content area -- `src/app.ts` supplies `src/request_bar.ts`'s `renderRequestBar`, bound to its own method/URL/environment callbacks; this module never constructs that content itself. */
  renderContent(tab: OpenTab): Node;
}

/** Builds the tab strip, or the shell's idle placeholder when no request is open yet. */
export function renderTabs(state: TabsState, callbacks: TabsCallbacks): Node {
  if (state.open.length === 0) {
    return Text("Select a request to get started.", { id: TABS_IDLE_TEXT_ID });
  }
  const activeIndex = Math.max(0, findTabIndex(state, state.activeId ?? ""));
  const tabs = state.open.map((tab) =>
    Tab(callbacks.renderContent(tab), {
      title: tabTitle(tab),
      id: tab.id,
      closable: true,
      isDirty: isTabDirty(tab),
    }),
  );
  return Tabs(tabs, {
    id: TABS_STRIP_ID,
    activeIndex,
    onActivate: (index) => {
      const tab = state.open[index];
      if (tab !== undefined) {
        callbacks.onActivate(tab.id);
      }
    },
    onClose: (index) => {
      const tab = state.open[index];
      if (tab !== undefined) {
        callbacks.onClose(tab.id);
      }
    },
  });
}

/**
 * A `KeyPressed` payload's key name and modifiers, read out of either shape
 * a backend delivers one in -- see `readTreeRowActivated` (`sidebar.ts`) for
 * the same bare-vs-focus-scoped split, which this mirrors for whichever
 * widget currently holds focus. `cmd` is the wire's own name for the macOS
 * Cmd key (`wire.d.ts`'s `Modifiers`); it is a separate flag from `ctrl`,
 * never folded into it.
 */
export interface ParsedKeyPress {
  key: string;
  ctrl: boolean;
  shift: boolean;
  cmd: boolean;
}

function keyText(key: unknown): string | null {
  if (typeof key === "string") {
    return key;
  }
  if (typeof key !== "object" || key === null) {
    return null;
  }
  const obj = key as Record<string, unknown>;
  if (typeof obj.Char === "string") {
    return obj.Char;
  }
  if (typeof obj.Named === "string") {
    return obj.Named;
  }
  return null;
}

function readKeyPressedPayload(payload: unknown): ParsedKeyPress | null {
  if (typeof payload !== "object" || payload === null) {
    return null;
  }
  const obj = payload as Record<string, unknown>;
  const key = keyText(obj.key);
  if (key === null) {
    return null;
  }
  const modifiers = (obj.modifiers ?? {}) as Record<string, unknown>;
  return { key, ctrl: modifiers.ctrl === true, shift: modifiers.shift === true, cmd: modifiers.cmd === true };
}

/**
 * Reads a key press out of `event` in any shape it reaches `onEvent` in: a
 * bare top-level `KeyPressed` (nothing has focus, or the focused widget
 * isn't one of the focus-scoped containers), or a focus-scoped
 * `{"<Tree/List/TabBar/...>": [id, {KeyPressed: ...}]}` -- whichever widget
 * currently holds focus wraps its own unclaimed keys in its own event this
 * way, not just `TabBar`'s. `Ctrl+Tab`/`Ctrl+Shift+Tab`/`Ctrl+W` are global
 * shortcuts here precisely because they're read this way regardless of
 * which widget focus happens to be on, rather than through a `Tabs`/`Tab`
 * node option (`Tabs` has none for a keyboard shortcut).
 */
export function readKeyPressed(event: unknown): ParsedKeyPress | null {
  if (typeof event !== "object" || event === null) {
    return null;
  }
  const obj = event as Record<string, unknown>;
  if ("KeyPressed" in obj) {
    return readKeyPressedPayload(obj.KeyPressed);
  }
  for (const inner of Object.values(obj)) {
    if (Array.isArray(inner) && inner.length === 2) {
      const activation = inner[1];
      if (typeof activation === "object" && activation !== null && "KeyPressed" in activation) {
        return readKeyPressedPayload((activation as Record<string, unknown>).KeyPressed);
      }
    }
  }
  return null;
}

/** What a parsed key press means for the tab strip, or `null` for every key that isn't one of this module's shortcuts. */
export function tabShortcutFrom(parsed: ParsedKeyPress | null): "next" | "previous" | "close" | null {
  if (parsed === null || !parsed.ctrl) {
    return null;
  }
  if (parsed.key === "w" || parsed.key === "W") {
    return "close";
  }
  if (parsed.key === "Tab") {
    return parsed.shift ? "previous" : "next";
  }
  if (parsed.key === "BackTab") {
    return "previous";
  }
  return null;
}
