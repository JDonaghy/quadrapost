import { App, Column, SidebarPanel, Split, StatusBar } from "@quadraui/node/app";
import type { Renderable } from "@quadraui/node/app";
import type { Point } from "@quadraui/node/wire";
import { setActiveEnvironmentByIndex } from "./env.ts";
import type { Collection, KeyValuePair } from "./model.ts";
import { isSendShortcut, renderRequestBar } from "./request_bar.ts";
import { getRequestPaneTab, mergeParamsFromUrl, removeRequestPaneTab, renderRequestPane, setBodyMode, urlWithParams } from "./request_pane.ts";
import type { RequestPaneTabState } from "./request_pane.ts";
import {
  CONTEXT_MENU_OPEN_ID,
  SIDEBAR_TREE_ID,
  activateItemAtPath,
  buildContextMenuItems,
  findItemAtPath,
  readContextMenuItemId,
  readTreeRowActivated,
  renderSidebar,
  toggleExpandedPath,
} from "./sidebar.ts";
import {
  activateRelative,
  activateTab,
  closeTab,
  openTab,
  readKeyPressed,
  renderTabs,
  setTabMethod,
  setTabUrl,
  tabShortcutFrom,
} from "./tabs.ts";
import type { OpenTab } from "./tabs.ts";
import { createAppState } from "./state.ts";
import type { AppState } from "./state.ts";

/** The status bar's one-row height in portable pixels (a TUI row is 16px tall). */
const STATUS_BAR_HEIGHT = 16;

const STATUS_TEXT_COLOR = { r: 255, g: 255, b: 255, a: 255 };
const STATUS_BG_COLOR = { r: 30, g: 30, b: 30, a: 255 };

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
  const state: AppState = createAppState(options.collection);

  // Assigned right after `new App(...)` below returns; only ever read from
  // inside a callback the view registers, which never runs during that
  // same construction -- see `examples/file_manager_app.ts` (quadraui-node)
  // for the same forward-reference shape.
  let appInstance: App;

  function openContextMenu(position: Point): void {
    appInstance.actions.showOverlay("context_menu", { items: buildContextMenuItems() }, position);
  }

  /**
   * The one way a tab ever closes: drops it from the tab strip and its
   * `RequestPaneTabState` together, so a later `openTab` for the same
   * request starts from `request.url`/`request.method` again instead of
   * resurrecting stale Params/Headers/Body edits. Both the tab strip's own
   * `onClose` and `Ctrl+W` (`onEvent`'s `shortcut === "close"` branch) call
   * this instead of `closeTab` directly.
   */
  function closeTabAndPane(id: string): void {
    closeTab(state.tabs, id);
    removeRequestPaneTab(state.requestPane, id);
  }

  /**
   * The request bar's Send -- its button, or `Ctrl+Enter` while the tab
   * strip holds focus (see `onEvent`'s own `isSendShortcut` check below).
   * Recording `state.lastSendRequest` (shown on the status bar) is this
   * issue's whole contract: "Send fires an event (the response issue wires
   * it up)" -- a later issue replaces this with a real HTTP call.
   */
  function handleSend(tabId: string): void {
    const tab = state.tabs.open.find((candidate) => candidate.id === tabId);
    if (tab !== undefined) {
      state.lastSendRequest = { tabId, method: tab.method, url: tab.url };
    }
  }

  /**
   * The URL field's own `onChange`, extended to keep Params in sync:
   * `setTabUrl` stays this tab's one source of truth for its URL, and
   * `mergeParamsFromUrl` re-derives this tab's own params list from it --
   * see `request_pane.ts`'s own doc for the one-way-per-direction split
   * this and {@link handleParamsChange} together form.
   */
  function handleUrlChange(tabId: string, url: string): void {
    setTabUrl(state.tabs, tabId, url);
    const tab = state.tabs.open.find((candidate) => candidate.id === tabId);
    if (tab !== undefined) {
      const pane = getRequestPaneTab(state.requestPane, tab);
      pane.params = mergeParamsFromUrl(pane.params, url);
    }
  }

  /** Params' own `onChange`, extended to rewrite the tab's URL from the edited list -- {@link handleUrlChange}'s own inverse. */
  function handleParamsChange(tab: OpenTab, pane: RequestPaneTabState, params: KeyValuePair[]): void {
    pane.params = params;
    setTabUrl(state.tabs, tab.id, urlWithParams(tab.url, params));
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
      onOpenRequest: (request, path) => {
        openTab(state.tabs, path, request);
      },
      onContextMenuRequested: (path, position) => {
        state.sidebar.pendingContextPath = path;
        openContextMenu(position);
      },
    });
    const sidebar = SidebarPanel(sidebarContent, { id: "sidebar" });
    const main = renderTabs(state.tabs, {
      onActivate: (id) => activateTab(state.tabs, id),
      onClose: (id) => closeTabAndPane(id),
      renderContent: (tab) => {
        const requestBar = renderRequestBar(tab, state.collection.environments, state.env, {
          onMethodChange: (id, method) => setTabMethod(state.tabs, id, method),
          onUrlChange: (id, value) => handleUrlChange(id, value),
          onSend: (id) => handleSend(id),
          onEnvironmentChange: (selectedIdx) => setActiveEnvironmentByIndex(state.env, state.collection.environments, selectedIdx),
        });
        const pane = getRequestPaneTab(state.requestPane, tab);
        const requestPane = renderRequestPane(tab.id, pane, {
          onParamsChange: (params) => handleParamsChange(tab, pane, params),
          onHeadersChange: (headers) => {
            pane.headers = headers;
          },
          onBodyModeChange: (mode) => {
            pane.body = setBodyMode(pane.body, mode);
          },
          onBodyContentChange: (content) => {
            pane.body = { ...pane.body, content };
          },
          onBodyFieldsChange: (fields) => {
            pane.body = { ...pane.body, fields };
          },
          onSubTabChange: (subTab) => {
            pane.activeSubTab = subTab;
          },
        });
        return Column([requestBar, requestPane]);
      },
    });
    const body = Split(sidebar, main, { id: "shell-split", ratio: 0.25 });
    const sent = state.lastSendRequest;
    const rightSegments = sent === null ? [] : [{ text: `Sent ${sent.method} ${sent.url}`, fg: STATUS_TEXT_COLOR, bg: STATUS_BG_COLOR }];
    const statusBar = StatusBar(
      [{ text: "quadrapost", fg: STATUS_TEXT_COLOR, bg: STATUS_BG_COLOR }],
      rightSegments,
      { id: "status-bar", size: STATUS_BAR_HEIGHT },
    );
    return Column([body, statusBar]);
  }

  /**
   * Events that don't route through a node callback, so they all land here
   * instead: a `Tree` row's `RowActivated` (Enter on a focused row -- see
   * `readTreeRowActivated`'s doc for why `Tree.onActivate` itself never
   * fires for this), the context menu resolving (`ContextMenuItemActivated`)
   * or being dismissed without a choice (`ContextMenuDismissed`), and the
   * tab strip's keyboard shortcuts (`Ctrl+Tab`/`Ctrl+Shift+Tab`/`Ctrl+W` --
   * see `tabShortcutFrom`'s doc for why these are read here rather than
   * through a `Tabs` node option) and the request bar's own `Ctrl+Enter`
   * Send shortcut, read the same way for the same reason.
   */
  function onEvent(event: unknown): void {
    const activatedPath = readTreeRowActivated(event, SIDEBAR_TREE_ID);
    if (activatedPath !== null) {
      activateItemAtPath(state.collection.items, activatedPath, {
        onToggleExpand: (path) => {
          toggleExpandedPath(state.sidebar.expandedPaths, path);
        },
        onOpenRequest: (request, path) => {
          openTab(state.tabs, path, request);
        },
      });
      return;
    }
    if (event === "ContextMenuDismissed") {
      state.sidebar.pendingContextPath = null;
      return;
    }
    const itemId = readContextMenuItemId(event);
    if (itemId !== null) {
      const path = state.sidebar.pendingContextPath;
      state.sidebar.pendingContextPath = null;
      if (itemId === CONTEXT_MENU_OPEN_ID && path !== null) {
        const item = findItemAtPath(state.collection.items, path);
        if (item !== null && item.kind === "request") {
          openTab(state.tabs, path, item);
        }
      }
      return;
    }
    const parsedKey = readKeyPressed(event);
    const shortcut = tabShortcutFrom(parsedKey);
    if (shortcut === "next") {
      activateRelative(state.tabs, 1);
    } else if (shortcut === "previous") {
      activateRelative(state.tabs, -1);
    } else if (shortcut === "close") {
      if (state.tabs.activeId !== null) {
        closeTabAndPane(state.tabs.activeId);
      }
    } else if (isSendShortcut(parsedKey) && state.tabs.activeId !== null) {
      handleSend(state.tabs.activeId);
    }
  }

  if (options.width !== undefined && options.height !== undefined) {
    appInstance = new App(options.width, options.height, { view, onEvent });
  } else {
    appInstance = new App({ view, onEvent });
  }
  return appInstance;
}
