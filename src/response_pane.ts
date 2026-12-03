/**
 * The response pane below the request bar/pane: a status badge line (code,
 * elapsed time, size) while a request is in flight or settled, a Cancel
 * button while it's in flight, and Body/Headers/Timeline sub-tabs once it
 * settles. `src/app.ts` stacks {@link renderResponsePane} under
 * `request_pane.ts`'s own pane in a vertical `Split`, the same "one more
 * slice of the same tab" shape `request_pane.ts` already added over
 * `request_bar.ts`.
 *
 * Each open tab gets its own {@link TabResponseState}, lazily created the
 * first time {@link getResponseTab} sees that tab's id -- same "never
 * written back, dropped with its tab" lifecycle `request_pane.ts`'s own
 * `RequestPaneTabState` follows; `src/app.ts`'s `closeTabAndPane` drops
 * this slice alongside that one. `generation` guards against a slow send's
 * `.then()` landing after a second Send on the same tab already started a
 * newer one (or after that tab closed and a fresh state replaced this
 * one): `src/app.ts`'s `handleSend` reads it back before applying a
 * settled result.
 *
 * A JSON response body is pretty-printed (`JSON.stringify(parsed, null,
 * 2)`) and syntax-highlighted with real `StyledSpan` colour, the same way
 * `request_bar.ts`'s own `highlightedUrl` colours a `{{var}}` token inline
 * on a genuine `TextDisplay` -- not a hand-drawn stand-in, since
 * `TextDisplay` genuinely supports per-span colour. A body that doesn't
 * parse as JSON (including every non-JSON content type) renders as plain
 * text instead.
 *
 * The Body sub-tab's own `TextDisplay` is built with `showScrollbar: true`
 * -- the one lever `TextDisplayOptions` (`@quadraui/node/app`) exposes for
 * a large body. `hasFocus`/`auto_scroll` are real fields on the wire's own
 * `TextDisplay` struct (`wire.d.ts`), but `TextDisplayOptions` builds
 * neither, and `@quadraui/node/testing`'s own `EVENT_SCOPES` has no
 * `text_display` entry at all -- confirmed against a running harness,
 * neither a focus-scoped key nor a real mouse-wheel `Scroll` dispatch
 * moves this pane off the tail it renders by default. A user can still
 * see that a large body has more to it (the scrollbar itself paints), but
 * nothing at this layer can drive, pin, or verify scrolling it. Reported
 * upstream; see this issue's closing notes.
 */
import { Button, Column, Table, Tab, Tabs, Text, TextDisplay } from "@quadraui/node/app";
import type { Node } from "@quadraui/node/app";
import type { Color, StyledSpan, StyledText } from "@quadraui/node/wire";
import type { HttpResponseHeader } from "./http.ts";

export type ResponseSubTabKind = "body" | "headers" | "timeline";

const RESPONSE_SUB_TAB_ORDER: readonly ResponseSubTabKind[] = ["body", "headers", "timeline"];

export type ResponseStatusKind = "idle" | "sending" | "success" | "error" | "cancelled";

/** One settled response -- the fields the status line and Body/Headers sub-tabs read. */
export interface ResponseResult {
  status: number;
  statusText: string;
  headers: HttpResponseHeader[];
  bodyText: string;
  elapsedMs: number;
  sizeBytes: number;
}

/** The request `src/http.ts` was given -- shown on the Timeline sub-tab, since nothing else here still has it once the request has settled. */
export interface SentRequestSummary {
  method: string;
  url: string;
}

/** One open tab's own in-flight/settled response state, plus which sub-tab is showing. */
export interface TabResponseState {
  status: ResponseStatusKind;
  request: SentRequestSummary | null;
  result: ResponseResult | null;
  errorMessage: string | null;
  activeSubTab: ResponseSubTabKind;
  /** Aborts the in-flight request -- `null` once it's settled or none has started. */
  abort: (() => void) | null;
  /** Bumped by every `src/app.ts` `handleSend` call on this tab -- see this module's own doc for why a settled `.then()` checks it before applying. */
  generation: number;
}

/** Every open tab's own {@link TabResponseState}, keyed by `OpenTab.id`. */
export type ResponsePaneState = Record<string, TabResponseState>;

/** A fresh, empty `ResponsePaneState` -- no tab has been touched yet. */
export function createResponsePaneState(): ResponsePaneState {
  return {};
}

function freshTabResponse(): TabResponseState {
  return { status: "idle", request: null, result: null, errorMessage: null, activeSubTab: "body", abort: null, generation: 0 };
}

/** `state`'s own entry for `tabId`, creating (and storing) a fresh one the first time this tab's id is seen. */
export function getResponseTab(state: ResponsePaneState, tabId: string): TabResponseState {
  const existing = state[tabId];
  if (existing !== undefined) {
    return existing;
  }
  const created = freshTabResponse();
  state[tabId] = created;
  return created;
}

/** Drops `tabId`'s own entry -- `src/app.ts` calls this alongside `request_pane.ts`'s own `removeRequestPaneTab` so a closed tab's response doesn't linger forever. */
export function removeResponseTab(state: ResponsePaneState, tabId: string): void {
  delete state[tabId];
}

const SUCCESS_COLOR: Color = { r: 86, g: 182, b: 139, a: 255 };
const REDIRECT_COLOR: Color = { r: 97, g: 175, b: 239, a: 255 };
const CLIENT_ERROR_COLOR: Color = { r: 229, g: 192, b: 123, a: 255 };
const SERVER_ERROR_COLOR: Color = { r: 224, g: 108, b: 117, a: 255 };
const CANCELLED_COLOR: Color = { r: 150, g: 150, b: 150, a: 255 };

/** The colour class Bruno's own status badge paints a code in: green (2xx), blue (3xx), yellow (4xx) or red (5xx and everything else unexpected). */
function statusColor(status: number): Color {
  if (status >= 200 && status < 300) {
    return SUCCESS_COLOR;
  }
  if (status >= 300 && status < 400) {
    return REDIRECT_COLOR;
  }
  if (status >= 400 && status < 500) {
    return CLIENT_ERROR_COLOR;
  }
  return SERVER_ERROR_COLOR;
}

/** `bytes` as Bruno's own status line shows a size: whole bytes under 1 KB, one decimal of KB under 1 MB, one decimal of MB above that. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function statusBadgeId(tabId: string): string {
  return `${tabId}:response-status`;
}

export function idleTextId(tabId: string): string {
  return `${tabId}:response-idle`;
}

export function sendingTextId(tabId: string): string {
  return `${tabId}:response-sending`;
}

export function cancelButtonId(tabId: string): string {
  return `${tabId}:response-cancel`;
}

export function errorTextId(tabId: string): string {
  return `${tabId}:response-error`;
}

export function responseSubTabsId(tabId: string): string {
  return `${tabId}:response-pane`;
}

export function responseSubTabContentId(tabId: string, kind: ResponseSubTabKind): string {
  return `${tabId}:response-pane:${kind}`;
}

export function responseBodyId(tabId: string): string {
  return `${tabId}:response-body`;
}

export function responseHeadersTableId(tabId: string): string {
  return `${tabId}:response-headers`;
}

export function responseTimelineId(tabId: string): string {
  return `${tabId}:response-timeline`;
}

function plainText(text: string): StyledText {
  return { spans: [{ text }] };
}

/** One status badge line: `"200 OK"` (coloured by class), elapsed time and size, space-separated. */
function statusLine(result: ResponseResult): StyledText {
  return {
    spans: [
      { text: `${result.status} ${result.statusText}`, fg: statusColor(result.status), bold: true },
      { text: `   ${result.elapsedMs} ms   ${formatSize(result.sizeBytes)}` },
    ],
  };
}

const JSON_TOKEN =
  /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;

const JSON_KEY_COLOR: Color = { r: 97, g: 175, b: 239, a: 255 };
const JSON_STRING_COLOR: Color = { r: 86, g: 182, b: 139, a: 255 };
const JSON_NUMBER_COLOR: Color = { r: 209, g: 154, b: 102, a: 255 };
const JSON_KEYWORD_COLOR: Color = { r: 198, g: 120, b: 221, a: 255 };

/** One pretty-printed JSON line, coloured span by span: a key, a string value, a number, or `true`/`false`/`null`; everything else (braces, commas, whitespace) stays unstyled. */
function highlightJsonLine(line: string): StyledText {
  const spans: StyledSpan[] = [];
  let lastIndex = 0;
  for (const match of line.matchAll(JSON_TOKEN)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      spans.push({ text: line.slice(lastIndex, start) });
    }
    if (match[1] !== undefined) {
      const isKey = match[2] !== undefined;
      spans.push({ text: match[1], fg: isKey ? JSON_KEY_COLOR : JSON_STRING_COLOR });
      if (match[2] !== undefined) {
        spans.push({ text: match[2] });
      }
    } else if (match[3] !== undefined) {
      spans.push({ text: match[3], fg: JSON_NUMBER_COLOR });
    } else if (match[4] !== undefined) {
      spans.push({ text: match[4], fg: JSON_KEYWORD_COLOR, bold: true });
    }
    lastIndex = start + match[0].length;
  }
  if (lastIndex < line.length) {
    spans.push({ text: line.slice(lastIndex) });
  }
  if (spans.length === 0) {
    spans.push({ text: "" });
  }
  return { spans };
}

/** `bodyText` pretty-printed if it parses as JSON (`JSON.parse`, regardless of its own `Content-Type`), unchanged otherwise -- `isJson` tells the caller whether to run {@link highlightJsonLine} over each resulting line. */
export function prettyBody(bodyText: string): { text: string; isJson: boolean } {
  const trimmed = bodyText.trim();
  if (trimmed === "") {
    return { text: bodyText, isJson: false };
  }
  try {
    const parsed = JSON.parse(trimmed);
    return { text: JSON.stringify(parsed, null, 2), isJson: true };
  } catch {
    return { text: bodyText, isJson: false };
  }
}

function renderBodyLines(result: ResponseResult): StyledText[] {
  const { text, isJson } = prettyBody(result.bodyText);
  if (text === "") {
    return [plainText("(empty body)")];
  }
  const lines = text.split("\n");
  return isJson ? lines.map(highlightJsonLine) : lines.map(plainText);
}

function renderHeadersTable(tabId: string, headers: readonly HttpResponseHeader[]): Node {
  if (headers.length === 0) {
    return Text("No response headers.");
  }
  return Table(
    [{ title: "Name" }, { title: "Value" }],
    headers.map((header) => ({ cells: [plainText(header.name), plainText(header.value)] })),
    { id: responseHeadersTableId(tabId), size: "1fr" },
  );
}

function renderTimeline(tabId: string, state: TabResponseState): Node {
  const lines: string[] = [];
  if (state.request !== null) {
    lines.push(`${state.request.method} ${state.request.url}`);
  }
  if (state.result !== null) {
    lines.push(`Status: ${state.result.status} ${state.result.statusText}`);
    lines.push(`Time: ${state.result.elapsedMs} ms`);
    lines.push(`Size: ${formatSize(state.result.sizeBytes)}`);
    lines.push(`Headers received: ${state.result.headers.length}`);
  } else if (state.errorMessage !== null) {
    lines.push(`Failed: ${state.errorMessage}`);
  }
  return Text(lines.join("\n"), { id: responseTimelineId(tabId) });
}

export interface ResponsePaneCallbacks {
  onCancel(): void;
  onSubTabChange(subTab: ResponseSubTabKind): void;
}

function subTabTitle(kind: ResponseSubTabKind, state: TabResponseState): string {
  switch (kind) {
    case "body":
      return "Body";
    case "headers":
      return `Headers ${state.result?.headers.length ?? 0}`;
    case "timeline":
      return "Timeline";
  }
}

/** Builds the response pane's own content for one open tab, from its {@link TabResponseState}. */
export function renderResponsePane(tabId: string, state: TabResponseState, callbacks: ResponsePaneCallbacks): Node {
  if (state.status === "idle") {
    return Column([Text("Send a request to see its response here.", { id: idleTextId(tabId), size: "1fr" })], { padding: 12 });
  }
  if (state.status === "sending") {
    return Column([
      Text("Sending request...", { id: sendingTextId(tabId), size: "content" }),
      Button("Cancel", { id: cancelButtonId(tabId), onClick: callbacks.onCancel, size: "content" }),
    ]);
  }
  if (state.status === "cancelled") {
    return TextDisplay([{ spans: [{ text: "Cancelled", fg: CANCELLED_COLOR, bold: true }] }], { id: statusBadgeId(tabId), size: "content" });
  }
  if (state.status === "error") {
    return Column([
      TextDisplay([{ spans: [{ text: "Error", fg: SERVER_ERROR_COLOR, bold: true }] }], { id: statusBadgeId(tabId), size: "content" }),
      Text(state.errorMessage ?? "Request failed.", { id: errorTextId(tabId) }),
    ]);
  }

  const result = state.result;
  if (result === null) {
    // Unreachable in practice (every `"success"` state is set alongside a `result`), but keeps this exhaustive without a non-null assertion.
    return Column([Text("Send a request to see its response here.", { id: idleTextId(tabId), size: "1fr" })], { padding: 12 });
  }

  const badge = TextDisplay([statusLine(result)], { id: statusBadgeId(tabId), size: "content" });

  const tabs = RESPONSE_SUB_TAB_ORDER.map((kind) => {
    const content: Node =
      kind === "body"
        ? TextDisplay(renderBodyLines(result), { id: responseBodyId(tabId), showScrollbar: true, size: "1fr" })
        : kind === "headers"
          ? renderHeadersTable(tabId, result.headers)
          : renderTimeline(tabId, state);
    return Tab(content, { title: subTabTitle(kind, state), id: responseSubTabContentId(tabId, kind), closable: false });
  });
  const activeIndex = Math.max(0, RESPONSE_SUB_TAB_ORDER.indexOf(state.activeSubTab));
  const subTabs = Tabs(tabs, {
    id: responseSubTabsId(tabId),
    activeIndex,
    size: "1fr",
    onActivate: (index) => {
      const kind = RESPONSE_SUB_TAB_ORDER[index];
      if (kind !== undefined) {
        callbacks.onSubTabChange(kind);
      }
    },
  });

  return Column([badge, subTabs], { padding: { x: 12, y: 8 }, gap: 8 });
}
