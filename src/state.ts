/**
 * All of quadrapost's mutable state, held in one place -- `src/app.ts` is
 * this module's only writer. Every screen-region module (`sidebar.ts`,
 * `tabs.ts`, and siblings still to come) reads its own slice off this and
 * reports back through callbacks; none of them own any of it themselves.
 * Each slice's own shape and `create*State()` constructor stays with the
 * module it belongs to (`SidebarState` in `sidebar.ts`, `TabsState` in
 * `tabs.ts`) -- this module only aggregates them.
 */
import type { Collection } from "./model.ts";
import { createSidebarState } from "./sidebar.ts";
import type { SidebarState } from "./sidebar.ts";
import { createTabsState } from "./tabs.ts";
import type { TabsState } from "./tabs.ts";

export interface AppState {
  collection: Collection;
  sidebar: SidebarState;
  tabs: TabsState;
}

/** A fresh `AppState` for `collection`: nothing expanded or filtered, no tabs open. */
export function createAppState(collection: Collection): AppState {
  return {
    collection,
    sidebar: createSidebarState(),
    tabs: createTabsState(),
  };
}
