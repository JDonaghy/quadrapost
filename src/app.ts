import { appendFileSync } from "node:fs";
import { App, Column, SidebarPanel, Split } from "@quadraui/node/app";
import type { Renderable } from "@quadraui/node/app";
import type { RenderCtx } from "@quadraui/node";
import type { Point } from "@quadraui/node/wire";
import { applyJsonEditorKey, contentFieldId, offsetToEditorPos, scrollToKeepLineVisible } from "./body_editor.ts";
import { autoSelectedEnvironmentIndex, setActiveEnvironmentByIndex, unresolvedVariableNames, unresolvedVariablesMessage } from "./env.ts";
import { sendRequest } from "./http.ts";
import { SHELL_SPLIT_ID, renderMainSplit, renderOrientationToggle, toggleResponseOrientation } from "./layout.ts";
import type { Collection, KeyValuePair } from "./model.ts";
import { isSendShortcut, renderEnvironmentPickerList, renderRequestBar, urlFormId } from "./request_bar.ts";
import type { RequestBarCallbacks } from "./request_bar.ts";
import { bodyIdPrefix, getRequestPaneTab, mergeParamsFromUrl, removeRequestPaneTab, renderRequestPane, setBodyMode, urlWithParams } from "./request_pane.ts";
import type { RequestPaneTabState } from "./request_pane.ts";
import { getResponseTab, removeResponseTab, renderResponsePane } from "./response_pane.ts";
import { renderStatusBar, statusBarInfo } from "./status_bar.ts";
import {
  CONTEXT_MENU_OPEN_ID,
  SIDEBAR_FILTER_FORM_ID,
  SIDEBAR_TREE_ID,
  activateItemAtPath,
  applyFolderToggle,
  buildContextMenuItems,
  findItemAtPath,
  readContextMenuItemId,
  readTreeRowActivated,
  renderSidebar,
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
import type { OpenTab, ParsedKeyPress } from "./tabs.ts";
import { createAppState } from "./state.ts";
import type { AppState } from "./state.ts";

export interface CreateAppOptions {
  /** Headless grid width in cells, for a fixed-size test run. Omit for a real `runTui`/`runNative` session, which sizes to the real terminal/window. */
  width?: number;
  /** Headless grid height in cells, for a fixed-size test run. Omit for a real `runTui`/`runNative` session. */
  height?: number;
  /** The Bruno collection to show, already loaded off disk (see `src/collection.ts`'s `loadCollection`). */
  collection: Collection;
  /**
   * A file to append every raw wire event to, one JSON line each
   * (`{"atMs": <Date.now()>, "event": <wire event>}`), before the runtime
   * routes it. Defaults to the `QUADRAPOST_TRACE_EVENTS` environment
   * variable; unset (the default) traces nothing. Exists so one physical
   * click on a sidebar folder can be captured under `--gui` and compared
   * with the TUI's -- see `applyFolderToggle` in `src/sidebar.ts`.
   */
  eventTracePath?: string;
}

/** Builds the quadrapost app shell, ready for `runTui()`/`runNative()` or a test harness. */
export function createApp(options: CreateAppOptions): App {
  const state: AppState = createAppState(options.collection);
  // A collection with exactly one environment starts with it already
  // active -- otherwise every `{{var}}` token stays unresolved until the
  // operator finds the picker and chooses it by hand.
  setActiveEnvironmentByIndex(state.env, state.collection.environments, autoSelectedEnvironmentIndex(state.collection.environments));

  // Assigned right after `new App(...)` below returns; only ever read from
  // inside a callback the view registers, which never runs during that
  // same construction -- see `examples/file_manager_app.ts` (quadraui-node)
  // for the same forward-reference shape.
  let appInstance: App;

  function openContextMenu(position: Point): void {
    appInstance.actions.showOverlay("context_menu", { items: buildContextMenuItems() }, position);
  }

  /**
   * Blurs whatever currently holds keyboard focus -- Escape on the URL
   * field (`onEvent`'s own check below) or on a Params/Headers cell
   * (`kv_table.ts`'s `onBlurRequested`), Bruno's own "Escape leaves the
   * text, loses the field" behaviour. `QuiAppActions.setFocus` takes only a
   * widget id, no dedicated "clear" case of its own; `""` is an id no
   * `Form`/`CellGrid` this app ever builds carries (every real one is
   * prefixed, e.g. `${tabId}:...`), so the engine's own next-render resync
   * corrects it to "nothing focused" the same way a click on a
   * since-removed widget would -- `setFocus`'s own doc spells out that
   * exact case.
   */
  function blurFocus(): void {
    appInstance.actions.setFocus("");
  }

  /**
   * The one way a tab ever closes: drops it from the tab strip and its
   * `RequestPaneTabState`/`TabResponseState` together, so a later `openTab`
   * for the same request starts from `request.url`/`request.method` again
   * instead of resurrecting stale Params/Headers/Body edits, and so an
   * in-flight request for a closed tab doesn't keep running (or, once it
   * settles, write into a pane nobody can see). Both the tab strip's own
   * `onClose` and `Ctrl+W` (`onEvent`'s `shortcut === "close"` branch) call
   * this instead of `closeTab` directly.
   */
  function closeTabAndPane(id: string): void {
    state.response[id]?.abort?.();
    closeTab(state.tabs, id);
    removeRequestPaneTab(state.requestPane, id);
    removeResponseTab(state.response, id);
  }

  /**
   * The request bar's Send -- its button, or `Ctrl+Enter` while the tab
   * strip holds focus (see `onEvent`'s own `isSendShortcut` check below).
   * Starts `src/http.ts`'s `sendRequest` (environment-interpolated, body
   * built from this tab's own mode) and returns immediately -- the request
   * runs to completion off this call stack, so the UI stays responsive and
   * {@link handleCancel} can abort it in the meantime. Once it settles,
   * `responseState.generation` is checked before applying the result (see
   * `response_pane.ts`'s own doc for why), then `appInstance.qui.waker()`
   * wakes a live `runTui()`/`runNative()` session so it repaints without
   * waiting for the next real keypress; a test instead calls
   * `Harness.refresh()` after awaiting the same promise directly.
   *
   * A `{{var}}` token the active environment doesn't define never reaches
   * `sendRequest` at all -- `fetch` would otherwise fail to parse the URL
   * with a raw "Failed to parse URL from {{host}}/..." error, the same
   * message `request_bar.ts`'s own highlighting tried (and, on its own,
   * failed) to warn about before Send. This settles the response pane
   * straight into the same `"error"` state a real send failure would, with
   * `unresolvedVariablesMessage`'s own text standing in for that parse
   * error.
   */
  function handleSend(tabId: string): void {
    const tab = state.tabs.open.find((candidate) => candidate.id === tabId);
    if (tab === undefined) {
      return;
    }
    const responseState = getResponseTab(state.response, tabId);
    const unresolvedMessage = unresolvedVariablesMessage(unresolvedVariableNames(tab.url, state.collection.environments, state.env.activeName));
    if (unresolvedMessage !== null) {
      responseState.generation += 1;
      responseState.status = "error";
      responseState.request = { method: tab.method, url: tab.url };
      responseState.result = null;
      responseState.errorMessage = unresolvedMessage;
      responseState.abort = null;
      state.lastSendRequest = { tabId, method: tab.method, url: tab.url, status: "error", elapsedMs: null, resultLabel: null };
      return;
    }
    state.lastSendRequest = { tabId, method: tab.method, url: tab.url, status: "sending", elapsedMs: null, resultLabel: null };
    const pane = getRequestPaneTab(state.requestPane, tab);
    responseState.generation += 1;
    const generation = responseState.generation;
    responseState.status = "sending";
    responseState.request = { method: tab.method, url: tab.url };
    responseState.result = null;
    responseState.errorMessage = null;
    const sent = sendRequest({
      method: tab.method,
      url: tab.url,
      headers: pane.headers,
      body: pane.body,
      environments: state.collection.environments,
      activeEnvironmentName: state.env.activeName,
    });
    responseState.abort = sent.abort;
    sent.result.then((result) => {
      if (responseState.generation !== generation) {
        return;
      }
      responseState.abort = null;
      if (result.ok) {
        responseState.status = "success";
        responseState.result = {
          status: result.status,
          statusText: result.statusText,
          headers: result.headers,
          bodyText: result.bodyText,
          elapsedMs: result.elapsedMs,
          sizeBytes: result.sizeBytes,
        };
      } else {
        responseState.status = result.cancelled ? "cancelled" : "error";
        responseState.errorMessage = result.message;
      }
      // Updates the status bar's own "last request" summary in place, so it
      // reflects this settle even if `tabId`'s tab (and its `responseState`)
      // has since closed. Guarded by the same `tabId` match a later Send on
      // a *different* tab would have already overwritten -- see
      // `LastSendRequest`'s own doc in `state.ts`.
      if (state.lastSendRequest !== null && state.lastSendRequest.tabId === tabId) {
        if (result.ok) {
          state.lastSendRequest = {
            ...state.lastSendRequest,
            status: "success",
            elapsedMs: result.elapsedMs,
            resultLabel: `${result.status} ${result.statusText}`,
          };
        } else {
          state.lastSendRequest = {
            ...state.lastSendRequest,
            status: result.cancelled ? "cancelled" : "error",
            elapsedMs: null,
            resultLabel: null,
          };
        }
      }
      appInstance.qui.waker().wake();
    });
  }

  /**
   * Whether a parsed key press is this app's own quit shortcut: Ctrl+Q or
   * Cmd+Q (Cmd+Q in `--gui` on macOS, reported through its own `cmd` flag
   * -- a separate `Modifiers` field from `ctrl`, see `tabs.ts`'s
   * `ParsedKeyPress` doc), or Ctrl+C. Default `quitKeys` is off (see the
   * `App` construction below), so all three are reimplemented here
   * instead -- Ctrl+C only ever reaches this far when no focused text
   * field has already claimed it for itself, the same "unless a focused
   * text field takes it" exception the native default carried.
   */
  function isQuitShortcut(parsed: ParsedKeyPress | null): boolean {
    if (parsed === null) {
      return false;
    }
    if (parsed.ctrl && (parsed.key === "c" || parsed.key === "C")) {
      return true;
    }
    return (parsed.ctrl || parsed.cmd) && (parsed.key === "q" || parsed.key === "Q");
  }

  /** The response pane's own Cancel button, shown only while a request is in flight. */
  function handleCancel(tabId: string): void {
    getResponseTab(state.response, tabId).abort?.();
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

  function view(ctx: RenderCtx): Renderable {
    const sidebarContent = renderSidebar({
      items: state.collection.items,
      filterText: state.sidebar.filterText,
      expandedPaths: state.sidebar.expandedPaths,
      onFilterChange: (text) => {
        state.sidebar.filterText = text;
      },
      onToggleExpand: (path, source) => {
        applyFolderToggle(state.sidebar, path, source);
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
        const requestBarCallbacks: RequestBarCallbacks = {
          onMethodChange: (id, method) => setTabMethod(state.tabs, id, method),
          onUrlChange: (id, value) => handleUrlChange(id, value),
          onSend: (id) => handleSend(id),
          onEnvironmentChange: (selectedIdx) => setActiveEnvironmentByIndex(state.env, state.collection.environments, selectedIdx),
          onEnvironmentPickerOpenChange: (open) => {
            state.env.pickerOpen = open;
          },
        };
        const requestBar = renderRequestBar(tab, state.collection.environments, state.env, ctx, requestBarCallbacks);
        const envPickerList = renderEnvironmentPickerList(tab, state.collection.environments, state.env, ctx, requestBarCallbacks);
        const pane = getRequestPaneTab(state.requestPane, tab);
        const requestPane = renderRequestPane(tab.id, pane, {
          onParamsChange: (params) => handleParamsChange(tab, pane, params),
          onParamsGridStateChange: (next) => {
            pane.paramsGrid = next;
          },
          onHeadersChange: (headers) => {
            pane.headers = headers;
          },
          onHeadersGridStateChange: (next) => {
            pane.headersGrid = next;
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
          onBodyFieldsGridStateChange: (next) => {
            pane.bodyFieldsGrid = next;
          },
          onBodyScrollTopChange: (scrollTop) => {
            pane.bodyEditorScrollTop = scrollTop;
          },
          onSubTabChange: (subTab) => {
            pane.activeSubTab = subTab;
          },
          onBlurRequested: blurFocus,
        });
        const responseState = getResponseTab(state.response, tab.id);
        const responsePane = renderResponsePane(tab.id, responseState, {
          onCancel: () => handleCancel(tab.id),
          onSubTabChange: (subTab) => {
            responseState.activeSubTab = subTab;
          },
        });
        // The request bar sits above the request|response `Split`, not
        // inside its request-side half -- spanning this tab's whole content
        // width (the same way Bruno's own `QueryUrl` sits above its request/
        // response panes) rather than squeezed into roughly half of it, so
        // the URL field keeps real room even once the method dropdown, Send
        // button and environment picker each claim their own fixed width.
        // The orientation toggle heads the response pane, right-aligned, the
        // way Bruno puts its own layout toggle in the response pane's header.
        const orientationToggle = renderOrientationToggle(tab.id, state.layout.responseOrientation, {
          onToggleOrientation: () => toggleResponseOrientation(state.layout),
        });
        return Column([
          requestBar,
          ...(envPickerList === null ? [] : [envPickerList]),
          renderMainSplit(tab.id, requestPane, Column([orientationToggle, responsePane]), state.layout.responseOrientation),
        ]);
      },
    });
    const body = Split(sidebar, main, { id: SHELL_SPLIT_ID, ratio: 0.25 });
    const statusBar = renderStatusBar(statusBarInfo(state));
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
   * through a `Tabs` node option), the request bar's own `Ctrl+Enter`
   * Send shortcut, read the same way for the same reason, this app's own
   * Ctrl+Q/Cmd+Q/Ctrl+C quit shortcut ({@link isQuitShortcut}), Escape while
   * the sidebar filter holds focus, Down while the sidebar filter holds
   * focus and there's no further `Form` field to move to (moves focus into
   * the tree via `setFocus`, Bruno's own filter-to-tree behaviour), Escape
   * while the active tab's own URL field holds focus ({@link blurFocus}),
   * and every keystroke while a
   * JSON body's own `Editor` holds focus -- each a plain, unscoped
   * `KeyPressed` (unlike `Tree`/`TabBar`/..., a focused `Form` field's key
   * events reach `onEvent` with no focus-scoped wrapper of their own, and
   * `Editor` leaves every key unconsumed regardless -- `body_editor.ts`'s
   * own doc), so `appInstance`'s own `_focusedId` is the only way to tell
   * which field it came from. `_focusedId` is a leading-underscore field
   * `runtime.d.ts` itself calls "not actually private", meant for tests and
   * REPLs -- there is no public getter for the focused widget, nor a
   * focus-scoped `Form` key event, so this reads it anyway rather than
   * losing the check entirely. A Params/Headers cell's own Escape never
   * reaches here at all -- `kv_table.ts`'s own `onBlurRequested` doc
   * explains why.
   */
  function onEvent(event: unknown): void {
    const parsedKey = readKeyPressed(event);
    const activeTab = state.tabs.activeId === null ? undefined : state.tabs.open.find((candidate) => candidate.id === state.tabs.activeId);
    if (parsedKey !== null && activeTab !== undefined) {
      const pane = getRequestPaneTab(state.requestPane, activeTab);
      if (pane.body.mode === "json" && appInstance._focusedId === contentFieldId(bodyIdPrefix(activeTab.id))) {
        const edit = applyJsonEditorKey(pane.body.content ?? "", pane.bodyEditorCursor, parsedKey);
        if (edit !== null) {
          pane.body = { ...pane.body, content: edit.content };
          pane.bodyEditorCursor = edit.cursorOffset;
          const cursorLine = offsetToEditorPos(edit.content, edit.cursorOffset).line;
          pane.bodyEditorScrollTop = scrollToKeepLineVisible(pane.bodyEditorScrollTop, cursorLine);
          return;
        }
      }
    }
    if (parsedKey?.key === "Escape" && appInstance._focusedId === SIDEBAR_FILTER_FORM_ID) {
      state.sidebar.filterText = "";
      return;
    }
    if (parsedKey?.key === "Down" && appInstance._focusedId === SIDEBAR_FILTER_FORM_ID) {
      appInstance.actions.setFocus(SIDEBAR_TREE_ID);
      return;
    }
    if (
      parsedKey?.key === "Escape" &&
      state.tabs.activeId !== null &&
      appInstance._focusedId === urlFormId(state.tabs.activeId)
    ) {
      blurFocus();
      return;
    }
    const activatedPath = readTreeRowActivated(event, SIDEBAR_TREE_ID);
    if (activatedPath !== null) {
      activateItemAtPath(state.collection.items, activatedPath, {
        onToggleExpand: (path, source) => {
          applyFolderToggle(state.sidebar, path, source);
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
    } else if (isQuitShortcut(parsedKey)) {
      appInstance.quit();
    }
  }

  // `quitKeys` off: its default `q`/Escape (quit unless the focused widget
  // takes the key) would otherwise quit the whole app out of a focused
  // text field that doesn't claim Escape itself -- see `onEvent`'s own doc.
  // `isQuitShortcut` reimplements the Ctrl+Q/Cmd+Q/Ctrl+C half that default also
  // carried.
  if (options.width !== undefined && options.height !== undefined) {
    appInstance = new App(options.width, options.height, { view, onEvent, quitKeys: false });
  } else {
    appInstance = new App({ view, onEvent, quitKeys: false });
  }
  // Rounded controls, closer to Bruno than quadraui's VS Code-style defaults.
  appInstance.qui.setStyle({ button_radius: 5, corner_radius: 6 });
  const tracePath = options.eventTracePath ?? process.env.QUADRAPOST_TRACE_EVENTS;
  if (tracePath !== undefined && tracePath !== "") {
    traceWireEvents(appInstance, tracePath);
  }
  return appInstance;
}

/**
 * Wraps `app._handle` -- the single entry every wire event from the backend
 * (TUI, native, or a test's `dispatch`) passes through before routing --
 * so each event is appended to `path` as a JSON line first. `_handle` is
 * the runtime's own "exposed for tests" entry point; `@quadraui/node/app`
 * has no public hook for observing raw events before they are routed to
 * node callbacks, so this reads that one instead.
 */
function traceWireEvents(app: App, path: string): void {
  const handle = app._handle.bind(app);
  app._handle = (event: unknown) => {
    appendFileSync(path, `${JSON.stringify({ atMs: Date.now(), event })}\n`);
    return handle(event);
  };
}
