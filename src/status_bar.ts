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
 * `response[tabId]` no longer exists. `null` before any Send at all. The
 * literal `"Sent <method> <url>"` prefix is load-bearing:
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
 * `StatusBarSegment` (`wire.d.ts`) has no separator/spacing field, and
 * `StatusBar` lays adjacent segments edge to edge with no gap -- visible in
 * `docs/parity/tui/*.txt` as `"bruno-testbenchEnv: No Environment"` and
 * `"… 200 OK, 65 msquadrapost"`. Padding each segment's own text here was
 * tried and reverted: at this bar's typical width (`tests/request_bar.test.ts`
 * exercises it at a plain 80-column terminal), the extra 1-2 chars per gap
 * tips a bar that already fits exactly at the edge into overflowing, and
 * `StatusBar` responds by dropping a whole segment rather than truncating
 * it -- worse than the squeeze it's meant to fix. Tracked as a quadraui gap
 * in `docs/parity/GAPS.md` instead.
 */
function segment(text: string): StatusBarSegment {
  return { text, fg: STATUS_TEXT_COLOR, bg: STATUS_BG_COLOR };
}

/** Builds the status bar's own `StatusBar` node from {@link statusBarInfo}'s output. */
export function renderStatusBar(info: StatusBarInfo): Node {
  const left = [segment(info.collectionName), segment(`Env: ${info.environmentLabel}`)];
  const right: StatusBarSegment[] = [];
  if (info.lastRequest !== null) {
    right.push(segment(statusLabel(info.lastRequest)));
  }
  right.push(segment("quadrapost"));
  return StatusBar(left, right, { id: STATUS_BAR_ID, size: STATUS_BAR_HEIGHT });
}
