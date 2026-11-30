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

/** The last Send the request bar fired, or `null` before any tab has sent one -- `src/app.ts`'s own `handleSend` sets this; `response` (below) carries the actual HTTP outcome. */
export interface LastSendRequest {
  tabId: string;
  method: string;
  url: string;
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
