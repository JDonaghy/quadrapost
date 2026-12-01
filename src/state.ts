/**
 * All of quadrapost's mutable state, held in one place -- `src/app.ts` is
 * this module's only writer. Every screen-region module (`sidebar.ts`,
 * `tabs.ts`, `env.ts`, and siblings still to come) reads its own slice off
 * this and reports back through callbacks; none of them own any of it
 * themselves. Each slice's own shape and `create*State()` constructor stays
 * with the module it belongs to (`SidebarState` in `sidebar.ts`,
 * `TabsState` in `tabs.ts`, `EnvState` in `env.ts`, `RequestPaneState` in
 * `request_pane.ts`) -- this module only aggregates them.
 */
import { createEnvState } from "./env.ts";
import type { EnvState } from "./env.ts";
import { createLayoutState } from "./layout.ts";
import type { LayoutState } from "./layout.ts";
import type { Collection } from "./model.ts";
import { createRequestPaneState } from "./request_pane.ts";
import type { RequestPaneState } from "./request_pane.ts";
import { createResponsePaneState } from "./response_pane.ts";
import type { ResponsePaneState } from "./response_pane.ts";
import { createSidebarState } from "./sidebar.ts";
import type { SidebarState } from "./sidebar.ts";
import { createTabsState } from "./tabs.ts";
import type { TabsState } from "./tabs.ts";

/** How a `LastSendRequest` is going: still in flight, or settled one of three ways. */
export type LastSendRequestStatus = "sending" | "success" | "error" | "cancelled";

/**
 * The last Send the request bar fired, or `null` before any tab has sent
 * one -- `src/app.ts`'s own `handleSend` creates this (status `"sending"`)
 * and updates it in place once that same send settles, so it carries its
 * own outcome rather than being re-derived from `response`'s per-tab
 * `TabResponseState` every render. That's deliberate: `response[tabId]` is
 * dropped the moment its tab closes (`closeTabAndPane`), but this "last
 * request" summary is meant to outlive the tab it came from -- `status_bar.ts`
 * reads straight off this and never touches `response` at all. It still
 * belongs to one specific tab, though: `status_bar.ts`'s own
 * `lastRequestStatus` hides it the moment a *different* tab becomes
 * active, so switching tabs never leaves a previous tab's "Error"/"200 OK"
 * sitting next to a request nobody just sent. It only outlives a tab close
 * because closing drops `activeId` to `null` (or to whichever tab takes
 * its place) rather than leaving it pointed at this one.
 */
export interface LastSendRequest {
  tabId: string;
  method: string;
  url: string;
  status: LastSendRequestStatus;
  /** Set once `status` becomes `"success"`; `null` otherwise. */
  elapsedMs: number | null;
  /** `"200 OK"` once `status` becomes `"success"`; `null` otherwise -- {@link status} alone drives the `"Sending…"`/`"Error"`/`"Cancelled"` labels. */
  resultLabel: string | null;
}

export interface AppState {
  collection: Collection;
  sidebar: SidebarState;
  tabs: TabsState;
  env: EnvState;
  requestPane: RequestPaneState;
  response: ResponsePaneState;
  layout: LayoutState;
  lastSendRequest: LastSendRequest | null;
}

/** A fresh `AppState` for `collection`: nothing expanded or filtered, no tabs open, no environment active, nothing sent yet. */
export function createAppState(collection: Collection): AppState {
  return {
    collection,
    sidebar: createSidebarState(),
    tabs: createTabsState(),
    env: createEnvState(),
    requestPane: createRequestPaneState(),
    response: createResponsePaneState(),
    layout: createLayoutState(),
    lastSendRequest: null,
  };
}
