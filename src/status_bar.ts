/**
 * The shell's own bottom status bar: a plain `@quadraui/node/app`
 * `StatusBar` with no state of its own -- `statusBarInfo` derives
 * everything it shows straight off `src/state.ts`'s `AppState`, and
 * `src/app.ts`'s `view()` calls both every render, the same "read state,
 * emit nothing back" shape every other screen-region module follows (this
 * one just has no callbacks, since nothing on it is editable).
 *
 * Left-aligned: the collection's own name, then which environment is
 * active (`"No Environment"` by default, matching `src/env.ts`'s own
 * label). Right-aligned: the last request `src/app.ts`'s `handleSend`
 * fired, and how it's going -- still sending, its settled status/timing,
 * or why it didn't settle -- read straight off `state.lastSendRequest`
 * itself (`state.ts`), not off that tab's own `TabResponseState`
 * (`response_pane.ts`): `lastSendRequest` carries its own settled outcome,
 * so this stays correct even after the tab it came from has closed and
 * `response[tabId]` no longer exists. {@link lastRequestStatus} hides it as
 * soon as a *different* tab becomes active, so it never reads as the
 * active tab's own status when it belongs to one the operator switched
 * away from. `null` before any Send at all. The literal `"Sent <method>
 * <url>"` prefix is load-bearing:
 * `tests/request_bar.test.ts` already asserts on it from before this
 * module existed, so it stays exactly as it was, with the status/timing
 * appended after `" · "`.
 */
import { StatusBar } from "@quadraui/node/app";
import type { Node } from "@quadraui/node/app";
import type { Color, StatusBarSegment } from "@quadraui/node/wire";
import { NO_ENVIRONMENT_LABEL } from "./env.ts";
import type { AppState } from "./state.ts";

export const STATUS_BAR_ID = "status-bar";

/** The status bar's one-row height in portable pixels (a TUI row is 16px tall). */
const STATUS_BAR_HEIGHT = 16;

const STATUS_TEXT_COLOR: Color = { r: 255, g: 255, b: 255, a: 255 };
const STATUS_BG_COLOR: Color = { r: 30, g: 30, b: 30, a: 255 };

/** The last request `handleSend` fired, and how it's going -- {@link statusBarInfo}'s own projection of `state.lastSendRequest` into what the status bar's right side shows. */
export interface LastRequestStatus {
  method: string;
  url: string;
  /** `null` while sending, or once it failed without a timing to show -- {@link statusLabel} falls back to `label` instead. */
  elapsedMs: number | null;
  /** `"200 OK"` once settled successfully; `"Sending…"` / `"Cancelled"` / `"Error"` otherwise. */
  label: string;
}

export interface StatusBarInfo {
  collectionName: string;
  environmentLabel: string;
  lastRequest: LastRequestStatus | null;
}

/** Everything the status bar shows, read off `state` fresh every render. */
export function statusBarInfo(state: AppState): StatusBarInfo {
  return {
    collectionName: state.collection.name,
    environmentLabel: state.env.activeName ?? NO_ENVIRONMENT_LABEL,
    lastRequest: lastRequestStatus(state),
  };
}

function lastRequestStatus(state: AppState): LastRequestStatus | null {
  const sent = state.lastSendRequest;
  if (sent === null) {
    return null;
  }
  // Belongs to whichever tab is active -- switching to a *different* open
  // tab hides it immediately, rather than showing a previous tab's stale
  // "Error"/"200 OK" next to a request that was never sent. `activeId ===
  // null` (every tab closed, including the one this was sent from) is the
  // one case this still shows through: nothing else to switch to, and
  // `state.ts`'s own `LastSendRequest` doc covers that "survives its own
  // tab closing" case.
  if (state.tabs.activeId !== null && state.tabs.activeId !== sent.tabId) {
    return null;
  }
  const { method, url, elapsedMs } = sent;
  switch (sent.status) {
    case "success":
      return { method, url, elapsedMs, label: sent.resultLabel ?? "Sending…" };
    case "error":
      return { method, url, elapsedMs: null, label: "Error" };
    case "cancelled":
      return { method, url, elapsedMs: null, label: "Cancelled" };
    case "sending":
      return { method, url, elapsedMs: null, label: "Sending…" };
  }
}

/** `"Sent GET https://example.test/ping · 200 OK, 12 ms"` -- `tests/request_bar.test.ts`'s own `"Sent <method> <url>"` check stays a substring of this. */
function statusLabel(status: LastRequestStatus): string {
  const detail = status.elapsedMs !== null ? `${status.label}, ${status.elapsedMs} ms` : status.label;
  return `Sent ${status.method} ${status.url} · ${detail}`;
}

/**
 * `StatusBarSegment` (`wire.d.ts`) has no separator/spacing field of its
 * own, and `StatusBar` lays adjacent segments edge to edge with no gap --
 * `docs/parity/GAPS.md` tracks this as a quadraui gap. Padding every
 * segment's own text this way, tried once, cost enough columns at
 * `tests/request_bar.test.ts`'s own plain 80-column test width to overflow
 * a bar that otherwise fits exactly, which `StatusBar` answers by dropping
 * a whole segment rather than truncating one. A single leading space (or,
 * for the collection name/`Env:` pair, `" · "`) on just the segment that
 * follows the gap costs far less: confirmed against a running harness at
 * that same 80-column width, `StatusBar` absorbs each one entirely out of
 * the blank fill it already stretches between the left and right groups,
 * so nothing is dropped or truncated. {@link renderStatusBar} pads both of
 * those two segments' own text this way; every other adjacent pair stays
 * tracked upstream.
 */
function segment(text: string): StatusBarSegment {
  return { text, fg: STATUS_TEXT_COLOR, bg: STATUS_BG_COLOR };
}

/** Builds the status bar's own `StatusBar` node from {@link statusBarInfo}'s output. */
export function renderStatusBar(info: StatusBarInfo): Node {
  // A leading " · " on the `Env:` segment, the same app-side workaround
  // `segment`'s own doc explains for the right side's "quadrapost" segment
  // -- padding *every* adjacent pair this way was tried and reverted (see
  // that doc and `docs/parity/GAPS.md`), but this one pair reads as a
  // single run-on word (`"bruno-testbenchEnv: No Environment"`) without
  // it, so it gets the same narrow, measured fix.
  const left = [segment(info.collectionName), segment(` · Env: ${info.environmentLabel}`)];
  const right: StatusBarSegment[] = [];
  if (info.lastRequest !== null) {
    right.push(segment(statusLabel(info.lastRequest)));
  }
  right.push(segment(" quadrapost"));
  return StatusBar(left, right, { id: STATUS_BAR_ID, size: STATUS_BAR_HEIGHT });
}
