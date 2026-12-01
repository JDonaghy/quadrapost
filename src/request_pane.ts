/**
 * The request sub-tabs below the request bar: Params, Body, Headers and
 * Auth. `src/app.ts` stacks {@link renderRequestPane} under
 * `src/request_bar.ts`'s own `renderRequestBar` as a tab's full content,
 * the same way that module's own doc already anticipated. Each open tab
 * gets its own {@link RequestPaneTabState} (params/headers/body edits, plus
 * which sub-tab is showing), lazily seeded from `OpenTab.request` the first
 * time it's touched -- same "edits stay in memory, never written back to
 * the `.bru` file" rule `tabs.ts`'s own method/URL state already follows,
 * just for one more slice of the same tab.
 *
 * Params and the URL's query string are kept in sync in both directions:
 * {@link urlWithParams} rewrites the URL from an edited params list (an
 * edit this module's own caller applies back onto `OpenTab.url` through
 * `tabs.ts`'s existing `setTabUrl` -- this module never reaches into
 * `TabsState` itself); {@link mergeParamsFromUrl} rewrites the params list
 * from an edited URL, replacing every row the new query string mentions
 * (always enabled, in the query's own order) while keeping every other
 * disabled row exactly as it was -- one the query string says nothing
 * about at all has nothing to reconcile it against.
 */
import { Tab, Tabs, Text } from "@quadraui/node/app";
import type { Node } from "@quadraui/node/app";
import { renderBodyEditor } from "./body_editor.ts";
export { setBodyMode } from "./body_editor.ts";
import { createKvGridState, renderKvTable } from "./kv_table.ts";
import type { KvGridState } from "./kv_table.ts";
import type { BodyMode, KeyValuePair, RequestBody, RequestNode } from "./model.ts";
import type { OpenTab } from "./tabs.ts";

export type SubTabKind = "params" | "body" | "headers" | "auth";

const SUB_TAB_ORDER: readonly SubTabKind[] = ["params", "body", "headers", "auth"];

/** One open tab's own params/headers/body edits, plus which sub-tab is showing. Seeded from the tab's `RequestNode` the first time {@link getRequestPaneTab} sees that tab's id. */
export interface RequestPaneTabState {
  activeSubTab: SubTabKind;
  params: KeyValuePair[];
  paramsGrid: KvGridState;
  headers: KeyValuePair[];
  headersGrid: KvGridState;
  body: RequestBody;
  bodyFieldsGrid: KvGridState;
  /** The JSON body `Editor`'s own cursor, an absolute character offset into `body.content` -- `src/app.ts`'s own `onEvent` round trip of `body_editor.ts`'s `applyJsonEditorKey`. Meaningless (and never read) outside `body.mode === "json"`. */
  bodyEditorCursor: number;
  /** The JSON body `Editor`'s own `scrollTop` -- `src/app.ts`'s own round trip of `body_editor.ts`'s `scrollToKeepLineVisible`/`clampScrollTop`, kept alongside `bodyEditorCursor` for the same reason. Meaningless (and never read) outside `body.mode === "json"`. */
  bodyEditorScrollTop: number;
}

/** Every open tab's own {@link RequestPaneTabState}, keyed by `OpenTab.id`. */
export type RequestPaneState = Record<string, RequestPaneTabState>;

/** A fresh, empty `RequestPaneState` -- no tab has been touched yet. */
export function createRequestPaneState(): RequestPaneState {
  return {};
}

function freshTabState(request: RequestNode): RequestPaneTabState {
  return {
    activeSubTab: "params",
    params: request.params.map((row) => ({ ...row })),
    paramsGrid: createKvGridState(),
    headers: request.headers.map((row) => ({ ...row })),
    headersGrid: createKvGridState(),
    body: { ...request.body },
    bodyFieldsGrid: createKvGridState(),
    bodyEditorCursor: 0,
    bodyEditorScrollTop: 0,
  };
}

/** `state`'s own entry for `tab`, creating (and storing) one from `tab.request` the first time this tab's id is seen. */
export function getRequestPaneTab(state: RequestPaneState, tab: OpenTab): RequestPaneTabState {
  const existing = state[tab.id];
  if (existing !== undefined) {
    return existing;
  }
  const created = freshTabState(tab.request);
  state[tab.id] = created;
  return created;
}

/** Drops `tabId`'s own entry -- `src/app.ts` calls this alongside `tabs.ts`'s own `closeTab` so a closed tab's edits don't linger forever. */
export function removeRequestPaneTab(state: RequestPaneState, tabId: string): void {
  delete state[tabId];
}

const TEMPLATE_TOKEN = /\{\{[^{}]*\}\}/g;

/** `encodeURIComponent`, except a `{{name}}` token is left exactly as written -- rewriting a param into the URL must not mangle a Bruno variable reference into percent-escaped braces. */
function encodeQueryPart(text: string): string {
  let result = "";
  let lastIndex = 0;
  for (const match of text.matchAll(TEMPLATE_TOKEN)) {
    const start = match.index ?? 0;
    result += encodeURIComponent(text.slice(lastIndex, start));
    result += match[0];
    lastIndex = start + match[0].length;
  }
  result += encodeURIComponent(text.slice(lastIndex));
  return result;
}

function decodeQueryPart(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** `url` split into its base (scheme/host/path), query string (without the leading `?`) and hash (with the leading `#`, or `""`). */
export function splitUrl(url: string): { base: string; query: string; hash: string } {
  const hashIndex = url.indexOf("#");
  const beforeHash = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : url.slice(hashIndex);
  const queryIndex = beforeHash.indexOf("?");
  const base = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : beforeHash.slice(queryIndex + 1);
  return { base, query, hash };
}

/**
 * The query string (no leading `?`) `params`' own enabled rows encode to,
 * in list order. A nameless row (the trailing empty row with only a
 * `description` typed into it) encodes to nothing at all -- Bruno never
 * writes a bare `=` into the URL for one, and neither does this.
 */
export function queryStringFromParams(params: readonly KeyValuePair[]): string {
  return params
    .filter((param) => param.enabled && param.name !== "")
    .map((param) => `${encodeQueryPart(param.name)}=${encodeQueryPart(param.value)}`)
    .join("&");
}

/** `url`'s own query string, decoded into rows (every one `enabled: true` -- a URL carries no disabled marker of its own). */
export function paramsFromUrl(url: string): KeyValuePair[] {
  const { query } = splitUrl(url);
  if (query === "") {
    return [];
  }
  return query.split("&").map((pair) => {
    const eq = pair.indexOf("=");
    const rawName = eq === -1 ? pair : pair.slice(0, eq);
    const rawValue = eq === -1 ? "" : pair.slice(eq + 1);
    return { name: decodeQueryPart(rawName), value: decodeQueryPart(rawValue), enabled: true };
  });
}

/** `url` with its query string rewritten from `params`' own enabled rows -- {@link paramsFromUrl}'s inverse, modulo a disabled row (which never reaches the URL either way). */
export function urlWithParams(url: string, params: readonly KeyValuePair[]): string {
  const { base, hash } = splitUrl(url);
  const query = queryStringFromParams(params);
  return query === "" ? `${base}${hash}` : `${base}?${query}${hash}`;
}

/**
 * `existingParams` after `url`'s own query string wins: every enabled row
 * is replaced outright by {@link paramsFromUrl}`(url)`, in that order,
 * except each row's own `description` carries over from the enabled row
 * `existingParams` had of the same name (matched in order, so a repeated
 * name pairs up by occurrence rather than every row grabbing the first
 * match) -- the URL itself carries no description of its own, so losing
 * the old one on every keystroke would make that column unusable; every
 * disabled row in `existingParams` is kept, appended after, exactly as it
 * was.
 */
export function mergeParamsFromUrl(existingParams: readonly KeyValuePair[], url: string): KeyValuePair[] {
  const fromUrl = paramsFromUrl(url);
  const fromUrlNames = new Set(fromUrl.map((param) => param.name));
  const descriptionsByName = new Map<string, string[]>();
  for (const param of existingParams) {
    if (param.enabled && param.description !== undefined) {
      const queue = descriptionsByName.get(param.name);
      if (queue === undefined) {
        descriptionsByName.set(param.name, [param.description]);
      } else {
        queue.push(param.description);
      }
    }
  }
  const merged = fromUrl.map((param) => {
    const queue = descriptionsByName.get(param.name);
    const description = queue?.shift();
    return description === undefined ? param : { ...param, description };
  });
  // A disabled row survives only if the new URL says nothing at all about
  // its name -- one that *does* reappear there is the live, enabled value
  // now, not a stale duplicate of it.
  const disabled = existingParams.filter((param) => !param.enabled && !fromUrlNames.has(param.name));
  return [...merged, ...disabled];
}

/** `rows`' own enabled count, or `null` when there are none -- Bruno shows the sub-tab's bare name then, never a `0` badge. */
function enabledCount(rows: readonly KeyValuePair[]): number | null {
  const count = rows.filter((row) => row.enabled).length;
  return count === 0 ? null : count;
}

function subTabTitle(kind: SubTabKind, pane: RequestPaneTabState): string {
  switch (kind) {
    case "params": {
      const count = enabledCount(pane.params);
      return count === null ? "Params" : `Params ${count}`;
    }
    case "headers": {
      const count = enabledCount(pane.headers);
      return count === null ? "Headers" : `Headers ${count}`;
    }
    case "body":
      return "Body";
    case "auth":
      return "Auth";
  }
}

export function subTabsId(tabId: string): string {
  return `${tabId}:request-pane`;
}

export function subTabContentId(tabId: string, kind: SubTabKind): string {
  return `${tabId}:request-pane:${kind}`;
}

export function paramsIdPrefix(tabId: string): string {
  return `${tabId}:params`;
}

export function headersIdPrefix(tabId: string): string {
  return `${tabId}:headers`;
}

export function bodyIdPrefix(tabId: string): string {
  return `${tabId}:body`;
}

/** No request in `tests/fixtures` (or any `.bru` file this app loads) carries auth data yet -- `src/model.ts`'s `RequestNode` has no `auth` field, and `src/collection.ts` parses none off disk. This is this sub-tab's own honest state until that lands. */
export const AUTH_PLACEHOLDER_TEXT = "No auth info available for this request.";

export interface RequestPaneCallbacks {
  onParamsChange(params: KeyValuePair[]): void;
  onParamsGridStateChange(next: KvGridState): void;
  onHeadersChange(headers: KeyValuePair[]): void;
  onHeadersGridStateChange(next: KvGridState): void;
  onBodyModeChange(mode: BodyMode): void;
  onBodyContentChange(content: string): void;
  onBodyFieldsChange(fields: KeyValuePair[]): void;
  onBodyFieldsGridStateChange(next: KvGridState): void;
  onSubTabChange(subTab: SubTabKind): void;
  /** Escape cancelling a Params/Headers cell's in-progress edit -- `kv_table.ts`'s own `onBlurRequested` doc explains why that grid needs this on top of reverting the text. */
  onBlurRequested(): void;
  /** A wheel or scrollbar gesture over the JSON body `Editor` moving its `scrollTop` -- see {@link BodyEditorCallbacks.onScrollTopChange}. */
  onBodyScrollTopChange(scrollTop: number): void;
}

/** Builds the sub-tab strip -- Params/Body/Headers/Auth, each with its own content already built -- for one open tab. */
export function renderRequestPane(tabId: string, pane: RequestPaneTabState, callbacks: RequestPaneCallbacks): Node {
  const tabs = SUB_TAB_ORDER.map((kind) => {
    const content: Node =
      kind === "params"
        ? renderKvTable(pane.params, {
            idPrefix: paramsIdPrefix(tabId),
            gridState: pane.paramsGrid,
            onGridStateChange: callbacks.onParamsGridStateChange,
            onChange: callbacks.onParamsChange,
            onBlurRequested: callbacks.onBlurRequested,
            // Bruno's own Params table paints a "Query" title above it --
            // Headers and `body_editor.ts`'s own form-url-encoded fields
            // table get no heading of their own.
            title: "Query",
          })
        : kind === "headers"
          ? renderKvTable(pane.headers, {
              idPrefix: headersIdPrefix(tabId),
              gridState: pane.headersGrid,
              onGridStateChange: callbacks.onHeadersGridStateChange,
              onBlurRequested: callbacks.onBlurRequested,
              onChange: callbacks.onHeadersChange,
            })
          : kind === "body"
            ? renderBodyEditor(pane.body, bodyIdPrefix(tabId), {
                fieldsGridState: pane.bodyFieldsGrid,
                jsonCursorOffset: pane.bodyEditorCursor,
                jsonScrollTop: pane.bodyEditorScrollTop,
                onModeChange: callbacks.onBodyModeChange,
                onContentChange: callbacks.onBodyContentChange,
                onFieldsChange: callbacks.onBodyFieldsChange,
                onFieldsGridStateChange: callbacks.onBodyFieldsGridStateChange,
                onScrollTopChange: callbacks.onBodyScrollTopChange,
              })
            : Text(AUTH_PLACEHOLDER_TEXT);
    return Tab(content, { title: subTabTitle(kind, pane), id: subTabContentId(tabId, kind), closable: false });
  });
  const activeIndex = Math.max(0, SUB_TAB_ORDER.indexOf(pane.activeSubTab));
  return Tabs(tabs, {
    id: subTabsId(tabId),
    activeIndex,
    // This strip fills its own request-side half of `src/layout.ts`'s own
    // request|response `Split` -- `src/app.ts` stacks that `Split` (with
    // this as its request side) directly under `request_bar.ts`'s own
    // `renderRequestBar`, which sizes itself to `"content"` one level up.
    // Explicit here rather than left to default so a reader doesn't have
    // to cross-check that sibling to see where the rest of the height goes.
    size: "1fr",
    onActivate: (index) => {
      const kind = SUB_TAB_ORDER[index];
      if (kind !== undefined) {
        callbacks.onSubTabChange(kind);
      }
    },
  });
}
