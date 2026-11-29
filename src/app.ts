import { App, Column, SidebarPanel, Split, StatusBar, Text } from "@quadraui/node/app";
import type { Renderable } from "@quadraui/node/app";
import type { Point } from "@quadraui/node/wire";
import type { Collection, RequestNode } from "./model.ts";
import {
  CONTEXT_MENU_OPEN_ID,
  SIDEBAR_TREE_ID,
  activateItemAtPath,
  buildContextMenuItems,
  createSidebarState,
  findItemAtPath,
  readContextMenuItemId,
  readTreeRowActivated,
  renderSidebar,
  toggleExpandedPath,
} from "./sidebar.ts";
import type { SidebarState } from "./sidebar.ts";

/** The status bar's one-row height in portable pixels (a TUI row is 16px tall). */
const STATUS_BAR_HEIGHT = 16;

const STATUS_TEXT_COLOR = { r: 255, g: 255, b: 255, a: 255 };
const STATUS_BG_COLOR = { r: 30, g: 30, b: 30, a: 255 };

/**
 * All of this app's mutable state, held by `createApp`'s own closure --
 * `src/sidebar.ts` and (once they exist) its sibling screen-region modules
 * read slices of it and report back through callbacks; none of them own
 * any of it themselves.
 */
interface AppState {
  collection: Collection;
  sidebar: SidebarState;
  /** The request the sidebar's "open request" last named -- a placeholder main-pane signal until a tabs module consumes this event instead. */
  openedRequest: RequestNode | null;
}

/** The main pane's placeholder text: idle copy, or a readable trace of the last "open request" the sidebar emitted. */
function mainPaneText(state: AppState): string {
  if (state.openedRequest === null) {
    return "Select a request to get started.";
  }
  return `Opened: ${state.openedRequest.method} ${state.openedRequest.name}`;
}

export interface CreateAppOptions {
  /** Headless grid width in cells, for a fixed-size test run. Omit for a real `runTui`/`runNative` session, which sizes to the real terminal/window. */
  width?: number;
  /** Headless grid height in cells, for a fixed-size test run. Omit for a real `runTui`/`runNative` session. */
  height?: number;
  /** The Bruno collection to show, already loaded off disk (see `src/collection.ts`'s `loadCollection`). */
  collection: Collection;
}

/** Builds the quadrapost app shell, ready for `runTui()`/`runNative()` or a test harness. */
export function createApp(options: CreateAppOptions): App {
  const state: AppState = {
    collection: options.collection,
    sidebar: createSidebarState(),
    openedRequest: null,
  };

  // Assigned right after `new App(...)` below returns; only ever read from
  // inside a callback the view registers, which never runs during that
  // same construction -- see `examples/file_manager_app.ts` (quadraui-node)
  // for the same forward-reference shape.
  let appInstance: App;

  function openContextMenu(position: Point): void {
    appInstance.actions.showOverlay("context_menu", { items: buildContextMenuItems() }, position);
  }

  function view(): Renderable {
    const sidebarContent = renderSidebar({
      items: state.collection.items,
      filterText: state.sidebar.filterText,
      expandedPaths: state.sidebar.expandedPaths,
      onFilterChange: (text) => {
        state.sidebar.filterText = text;
      },
      onToggleExpand: (path) => {
        toggleExpandedPath(state.sidebar.expandedPaths, path);
      },
      onOpenRequest: (request) => {
        state.openedRequest = request;
      },
      onContextMenuRequested: (path, position) => {
        state.sidebar.pendingContextPath = path;
        openContextMenu(position);
      },
    });
    const sidebar = SidebarPanel(sidebarContent, { id: "sidebar" });
    const main = Text(mainPaneText(state), { id: "main-placeholder" });
    const body = Split(sidebar, main, { id: "shell-split", ratio: 0.25 });
    const statusBar = StatusBar(
      [{ text: "quadrapost", fg: STATUS_TEXT_COLOR, bg: STATUS_BG_COLOR }],
      [],
      { id: "status-bar", size: STATUS_BAR_HEIGHT },
    );
    return Column([body, statusBar]);
  }

  /**
   * Three sidebar events that don't route through a node callback, so all
   * three land here instead: a `Tree` row's `RowActivated` (Enter on a
   * focused row -- see `readTreeRowActivated`'s doc for why `Tree.onActivate`
   * itself never fires for this), the context menu resolving
   * (`ContextMenuItemActivated`), and the context menu being dismissed
   * without a choice (`ContextMenuDismissed`).
   */
  function onEvent(event: unknown): void {
    const activatedPath = readTreeRowActivated(event, SIDEBAR_TREE_ID);
    if (activatedPath !== null) {
      activateItemAtPath(state.collection.items, activatedPath, {
        onToggleExpand: (path) => {
          toggleExpandedPath(state.sidebar.expandedPaths, path);
        },
        onOpenRequest: (request) => {
          state.openedRequest = request;
        },
      });
      return;
    }
    if (event === "ContextMenuDismissed") {
      state.sidebar.pendingContextPath = null;
      return;
    }
    const itemId = readContextMenuItemId(event);
    if (itemId === null) {
      return;
    }
    const path = state.sidebar.pendingContextPath;
    state.sidebar.pendingContextPath = null;
    if (itemId === CONTEXT_MENU_OPEN_ID && path !== null) {
      const item = findItemAtPath(state.collection.items, path);
      if (item !== null && item.kind === "request") {
        state.openedRequest = item;
      }
    }
  }

  if (options.width !== undefined && options.height !== undefined) {
    appInstance = new App(options.width, options.height, { view, onEvent });
  } else {
    appInstance = new App({ view, onEvent });
  }
  return appInstance;
}
