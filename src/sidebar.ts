/**
 * The left sidebar: a filter input above a `Tree` of the loaded collection.
 * Folders expand/collapse (by chevron click, row click, or the keyboard);
 * a request row's method is a coloured prefix on its own row text, as in
 * Bruno; a right-click on a request row opens a quadraui `context_menu`
 * overlay with Open (wired) plus Rename/Clone/Delete (disabled, pending a
 * real rename/clone/delete flow). Enter or a left-click on a request row
 * opens it -- the click goes through `Tree`'s own `onClick`, Enter through
 * `createApp`'s `onEvent` escape hatch reading {@link readTreeRowActivated}
 * (see that function's doc for why Enter can't go through `onActivate`
 * instead). This module owns no state of its own -- it reads the
 * `SidebarState` slice `src/app.ts` holds and reports back through the
 * callbacks on `SidebarViewOptions`.
 */
import { Column, Form, TextInputField, Tree } from "@quadraui/node/app";
import type { Node } from "@quadraui/node/app";
import type { Color, ContextMenuItem, MouseButton, Point, StyledText, TreeRow, TreeStyle } from "@quadraui/node/wire";
import type { CollectionItem, RequestNode } from "./model.ts";

export const SIDEBAR_FILTER_FORM_ID = "sidebar:filter";
export const SIDEBAR_FILTER_FIELD_ID = "sidebar:filter:field";
export const SIDEBAR_TREE_ID = "sidebar:tree";

export const CONTEXT_MENU_OPEN_ID = "sidebar:menu:open";
export const CONTEXT_MENU_RENAME_ID = "sidebar:menu:rename";
export const CONTEXT_MENU_CLONE_ID = "sidebar:menu:clone";
export const CONTEXT_MENU_DELETE_ID = "sidebar:menu:delete";

/** The mutable slice of sidebar UI state `src/app.ts` holds, read (never owned) by this module's render function. */
export interface SidebarState {
  /** Narrows the tree to rows matching this text (case-insensitive); empty means unfiltered. */
  filterText: string;
  /** Serialized (`pathKey`) tree paths of folders the user has manually expanded. */
  expandedPaths: Set<string>;
  /** The tree path a right-click's context menu was opened for, until its menu resolves or is dismissed. */
  pendingContextPath: number[] | null;
  /** The path key, origin and timestamp of the last folder toggle {@link applyFolderToggle} actually applied, or `null` before the first one -- see that function's doc. */
  lastToggle: { key: string; source: ToggleSource; atMs: number } | null;
}

/** A fresh, empty `SidebarState`: no filter, nothing expanded, no pending menu, no recorded toggle. */
export function createSidebarState(): SidebarState {
  return { filterText: "", expandedPaths: new Set(), pendingContextPath: null, lastToggle: null };
}

export interface SidebarCallbacks {
  onFilterChange(text: string): void;
  onToggleExpand(path: number[], source: ToggleSource): void;
  onOpenRequest(request: RequestNode, path: number[]): void;
  onContextMenuRequested(path: number[], position: Point, request: RequestNode): void;
}

export interface SidebarViewOptions extends SidebarCallbacks {
  items: readonly CollectionItem[];
  filterText: string;
  expandedPaths: ReadonlySet<string>;
}

/** Joins a tree path into the string key `SidebarState.expandedPaths` stores it under. */
export function pathKey(path: readonly number[]): string {
  return path.join(",");
}

/** Toggles `path`'s membership in `expandedPaths`, in place. */
export function toggleExpandedPath(expandedPaths: Set<string>, path: readonly number[]): void {
  const key = pathKey(path);
  if (expandedPaths.has(key)) {
    expandedPaths.delete(key);
  } else {
    expandedPaths.add(key);
  }
}

/**
 * Which kind of input produced a folder-toggle call: the `Tree`'s own
 * `onToggleExpand` -- a chevron click *or* the keyboard's Left/Right on a
 * focused folder row, the wire has no way to tell those two apart (both
 * arrive as the same `RowToggleExpand`/`on_toggle_expand`) -- versus
 * "activating" the row itself (a left-click on the row body, a
 * double-click, or Enter on a focused row), all three of which already
 * shared {@link activateItemAtPath} before this type existed. See
 * {@link applyFolderToggle}'s own doc for why this split, not a timing
 * window alone, is what keeps keyboard input safe.
 */
export type ToggleSource = "toggleExpand" | "rowActivate";

/**
 * How close two folder toggles of the exact same path, from the two
 * *different* {@link ToggleSource}s, must land in wall-clock ms to read as
 * one physical click's own duplicate delivery rather than two separate,
 * deliberate actions. Only ever consulted when the two calls' sources
 * differ -- see {@link applyFolderToggle}'s own doc for why a repeat from
 * the *same* source (notably a keyboard Left/Right pair, or two deliberate
 * chevron clicks) is never subject to this window at all.
 *
 * The TUI backend delivers exactly one Tree event per physical click --
 * one `RowToggleExpand` for the chevron, one `RowClicked` for the row
 * body (pinned by `tests/sidebar.test.ts`'s traced-click tests) -- so it
 * never reaches this window. What the native backend delivers for the
 * same click is not captured: a chevron's `RowToggleExpand` arriving
 * next to the row's own `RowClicked` is the reasoned guess this window
 * covers. Running the app with `QUADRAPOST_TRACE_EVENTS=<file>` under
 * `--gui` (see `CreateAppOptions.eventTracePath` in `src/app.ts`) records
 * the real sequence; a same-source pair there (two `RowClicked`s, or a
 * `RowClicked` plus a `RowActivated`) is not covered by this window.
 */
const DUPLICATE_TOGGLE_PAIR_WINDOW_MS = 150;

/**
 * The one place a folder's expanded/collapsed state actually flips in
 * response to user input: every call site in `src/app.ts` that means "the
 * user (or the keyboard) asked to open/close this folder" goes through
 * this instead of calling {@link toggleExpandedPath} directly.
 *
 * It suppresses a call as a duplicate only when BOTH hold: the same path
 * as the immediately preceding call, AND a *different* {@link
 * ToggleSource} than that preceding call, AND within {@link
 * DUPLICATE_TOGGLE_PAIR_WINDOW_MS} of it. Two calls from the *same*
 * source are never suppressed against each other, no matter how close
 * together -- a keyboard Left right after a Right (both `"toggleExpand"`)
 * must each toggle, and dropping the second because it followed "too
 * fast" is exactly the regression a wall-clock-only window caused. Only a
 * `"toggleExpand"`/`"rowActivate"` pair landing on the same path is a
 * candidate for being one physical click's own double delivery rather
 * than two deliberate actions -- see that constant's own doc for why this
 * is a reasoned guess, not a confirmed trace. `nowMs` defaults to the
 * real clock; a test overrides it to assert the window deterministically
 * without a real sleep.
 */
export function applyFolderToggle(
  state: SidebarState,
  path: readonly number[],
  source: ToggleSource,
  nowMs: number = Date.now(),
): void {
  const key = pathKey(path);
  const { lastToggle } = state;
  if (
    lastToggle !== null &&
    lastToggle.key === key &&
    lastToggle.source !== source &&
    nowMs - lastToggle.atMs < DUPLICATE_TOGGLE_PAIR_WINDOW_MS
  ) {
    // The paired duplicate of the toggle just applied -- consumed, so a
    // later call (even one arriving just after this window, or from the
    // same source again) starts fresh rather than inheriting this slot.
    state.lastToggle = null;
    return;
  }
  state.lastToggle = { key, source, atMs: nowMs };
  toggleExpandedPath(state.expandedPaths, path);
}

/** Walks `path` (a sequence of child indices) down `items`, the real unfiltered tree -- the same path shape a `TreeRow`/`onContextMenu`/`onClick` carries. `null` for an out-of-range index at any depth. */
export function findItemAtPath(items: readonly CollectionItem[], path: readonly number[]): CollectionItem | null {
  let level: readonly CollectionItem[] = items;
  let found: CollectionItem | null = null;
  for (const index of path) {
    found = level[index] ?? null;
    if (found === null) {
      return null;
    }
    level = found.kind === "folder" ? found.items : [];
  }
  return found;
}

const METHOD_BADGE_WIDTH = 6;

/** Bruno's own method colours (GET green, POST orange, PUT blue, DELETE red); anything else (PATCH, OPTIONS, HEAD, ...) falls back to a neutral grey. */
const METHOD_COLORS: Readonly<Record<string, Color>> = {
  GET: { r: 56, g: 161, b: 105, a: 255 },
  POST: { r: 221, g: 142, b: 42, a: 255 },
  PUT: { r: 66, g: 133, b: 221, a: 255 },
  DELETE: { r: 216, g: 76, b: 76, a: 255 },
};
const DEFAULT_METHOD_COLOR: Color = { r: 150, g: 150, b: 150, a: 255 };

function plainText(text: string): StyledText {
  return { spans: [{ text }] };
}

/**
 * A request row's text: its method, coloured and padded as a left badge,
 * then its name -- Bruno's own layout. `TreeRow.badge` can't be used for
 * this: the wire documents it as a right-aligned status indicator, where
 * Bruno's method chip sits to the left of the name. A padded, coloured
 * span of the row's own `StyledText` is the honest approximation; a real
 * left-aligned `TreeRow` badge is a quadraui-node gap, not something this
 * app can fake its way around.
 */
function requestText(request: RequestNode): StyledText {
  const color = METHOD_COLORS[request.method] ?? DEFAULT_METHOD_COLOR;
  return {
    spans: [
      { text: request.method.padEnd(METHOD_BADGE_WIDTH), fg: color, bold: true },
      { text: ` ${request.name}` },
    ],
  };
}

const TREE_STYLE: TreeStyle = {
  indent: 2,
  show_chevrons: true,
  chevron_expanded: "▾",
  chevron_collapsed: "▸",
};

/** One flattened, visible `Tree` row alongside the real item and path it came from. */
interface FlattenedRow {
  item: CollectionItem;
  path: number[];
  row: TreeRow;
}

/**
 * Flattens `items` into the rows a `Tree` paints, respecting `expandedPaths`
 * -- except that a non-empty `filterText` overrides it: every folder on the
 * path to a match (or that matches itself) is forced open, and only rows
 * that match or lead to a match are kept at all. Every row's `path` is the
 * child-index sequence into the real, unfiltered `items`, matching
 * {@link findItemAtPath}.
 */
export function flattenTree(
  items: readonly CollectionItem[],
  filterText: string,
  expandedPaths: ReadonlySet<string>,
): FlattenedRow[] {
  const needle = filterText.trim().toLowerCase();
  const out: FlattenedRow[] = [];

  function nameMatches(item: CollectionItem): boolean {
    return needle === "" || item.name.toLowerCase().includes(needle);
  }

  function hasMatchingDescendant(item: CollectionItem): boolean {
    return item.kind === "folder" && item.items.some((child) => nameMatches(child) || hasMatchingDescendant(child));
  }

  function walk(list: readonly CollectionItem[], path: number[], indent: number, ancestorMatched: boolean): void {
    list.forEach((item, index) => {
      const itemPath = [...path, index];
      const selfMatches = nameMatches(item);
      const visible = needle === "" || ancestorMatched || selfMatches || hasMatchingDescendant(item);
      if (!visible) {
        return;
      }
      if (item.kind === "folder") {
        const forcedOpen = needle !== "" && (ancestorMatched || selfMatches || hasMatchingDescendant(item));
        const isExpanded = forcedOpen || expandedPaths.has(pathKey(itemPath));
        out.push({
          item,
          path: itemPath,
          row: { path: itemPath, indent, is_expanded: isExpanded, text: plainText(item.name), badge: null },
        });
        if (isExpanded) {
          walk(item.items, itemPath, indent + 1, ancestorMatched || selfMatches);
        }
        return;
      }
      const row: TreeRow =
        item.kind === "error"
          ? {
              path: itemPath,
              indent,
              is_expanded: null,
              text: plainText(`${item.name} — ${item.message}`),
              decoration: "Error",
              badge: null,
            }
          : { path: itemPath, indent, is_expanded: null, text: requestText(item), badge: null };
      out.push({ item, path: itemPath, row });
    });
  }

  walk(items, [], 0, false);
  return out;
}

/** The `context_menu` overlay's items for a request row: Open (wired) plus Rename/Clone/Delete, disabled until this app has a rename/clone/delete flow. */
export function buildContextMenuItems(): ContextMenuItem[] {
  return [
    { id: CONTEXT_MENU_OPEN_ID, label: plainText("Open") },
    { id: CONTEXT_MENU_RENAME_ID, label: plainText("Rename"), disabled: true },
    { id: CONTEXT_MENU_CLONE_ID, label: plainText("Clone"), disabled: true },
    { id: CONTEXT_MENU_DELETE_ID, label: plainText("Delete"), disabled: true },
  ];
}

/** Reads a `UiEvent::ContextMenuItemActivated`'s item id back out, or `null` for any other event. */
export function readContextMenuItemId(event: unknown): string | null {
  if (typeof event !== "object" || event === null) {
    return null;
  }
  const activated = (event as Record<string, unknown>).ContextMenuItemActivated;
  return typeof activated === "string" ? activated : null;
}

/**
 * Reads a `{Tree: [treeId, {RowActivated: {path}}]}` event's path back
 * out, or `null` for any other event. `Tree`'s own `onActivate` option
 * only ever fires for `RowDoubleClicked` -- `js/app/runtime.ts`'s
 * `CONTAINER_EVENT_MAP.Tree` has no `RowActivated` entry, unlike
 * `DataTable`/`List`, which both map it to the same `on_activate` callback
 * -- even though the wire's `TreeEvent::RowActivated` exists and really is
 * what a real backend emits for Enter on a focused row (confirmed: a
 * focus-scoped `KeyPressed("Enter")` on a `Tree` the engine already
 * tracks a current row for comes back as this event, unclaimed, rather
 * than reaching `onActivate`). `createApp`'s `onEvent` escape hatch reads
 * it directly so Enter and a click both resolve through {@link
 * activateItemAtPath}.
 */
export function readTreeRowActivated(event: unknown, treeId: string): number[] | null {
  if (typeof event !== "object" || event === null) {
    return null;
  }
  const tree = (event as Record<string, unknown>).Tree;
  if (!Array.isArray(tree) || tree.length !== 2 || tree[0] !== treeId) {
    return null;
  }
  const activation = tree[1];
  if (typeof activation !== "object" || activation === null) {
    return null;
  }
  const activated = (activation as Record<string, unknown>).RowActivated;
  if (typeof activated !== "object" || activated === null) {
    return null;
  }
  const path = (activated as Record<string, unknown>).path;
  return Array.isArray(path) ? (path as number[]) : null;
}

/**
 * The shared "what does activating this row mean" logic: a folder toggles
 * open/closed, a request reports "open request". Both the `Tree`'s own
 * `onClick`/`onActivate` (a left-click or a double-click) and
 * `createApp`'s `onEvent` handling of a bare `RowActivated` (Enter) run a
 * path through this.
 */
export function activateItemAtPath(
  items: readonly CollectionItem[],
  path: number[],
  callbacks: Pick<SidebarCallbacks, "onToggleExpand" | "onOpenRequest">,
): void {
  const item = findItemAtPath(items, path);
  if (item === null) {
    return;
  }
  if (item.kind === "folder") {
    callbacks.onToggleExpand(path, "rowActivate");
  } else if (item.kind === "request") {
    callbacks.onOpenRequest(item, path);
  }
}

/** Builds the sidebar's content: the filter input over the collection tree. `src/app.ts` wraps this in a `SidebarPanel`. */
export function renderSidebar(options: SidebarViewOptions): Node {
  const flattened = flattenTree(options.items, options.filterText, options.expandedPaths);

  function activate(path: number[]): void {
    activateItemAtPath(options.items, path, options);
  }

  const tree = Tree(flattened.map((f) => f.row), {
    id: SIDEBAR_TREE_ID,
    // The first visible row, so the tree already has a current row to act
    // on the moment real keyboard focus lands on it -- notably from the
    // filter's own Down (`app.ts`'s `onEvent`): that queues `setFocus` on
    // this tree but only takes effect once its own dispatch returns, so
    // without this the very next Enter would have no row to activate.
    // Doesn't fight a user's own in-tree Up/Down -- the engine moves its
    // real current row from here on its own.
    selectedPath: flattened[0]?.path,
    style: TREE_STYLE,
    onToggleExpand: (path: number[]) => options.onToggleExpand(path, "toggleExpand"),
    onActivate: (path: number[]) => activate(path),
    onClick: (path: number[], button: MouseButton) => {
      if (button === "Left") {
        activate(path);
      }
    },
    onContextMenu: (path: number[], position: Point) => {
      const item = findItemAtPath(options.items, path);
      if (item !== null && item.kind === "request") {
        options.onContextMenuRequested(path, position, item);
      }
    },
  });

  const filterForm = Form(
    [
      TextInputField("Filter", options.filterText, {
        id: SIDEBAR_FILTER_FIELD_ID,
        placeholder: "Filter requests",
        labelPosition: "Hidden",
        onChange: options.onFilterChange,
      }),
    ],
    { id: SIDEBAR_FILTER_FORM_ID, size: "content" },
  );

  return Column([Column([filterForm], { size: "content", padding: { x: 8, y: 0 } }), tree], { padding: { x: 0, y: 8 }, gap: 6 });
}
