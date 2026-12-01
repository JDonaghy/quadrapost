import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { boot } from "./harness.ts";
import {
  SIDEBAR_FILTER_FIELD_ID,
  SIDEBAR_FILTER_FORM_ID,
  SIDEBAR_TREE_ID,
  applyFolderToggle,
  createSidebarState,
  findItemAtPath,
  flattenTree,
  pathKey,
  toggleExpandedPath,
} from "../src/sidebar.ts";
import { loadCollection } from "../src/collection.ts";
import { TABS_STRIP_ID } from "../src/tabs.ts";

/** Longer than `applyFolderToggle`'s own duplicate-suppression window, so a test using this as a real delay between two actions proves they're two separate clicks rather than a backend's duplicate delivery of one. */
const PAST_DUPLICATE_WINDOW_MS = 250;

const FIXTURE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "collection");

// --- black-box: the tree, badges, filter, expand/collapse, context menu ---

test("the tree renders the fixture's root items", async () => {
  const h = await boot();
  try {
    const tree = h.find({ id: SIDEBAR_TREE_ID });
    assert.deepEqual(tree.rowTexts, ["echo", "local", "multipart", "GET     ping"]);
  } finally {
    h.close();
  }
});

test("a request row's badge shows its method text", async () => {
  const h = await boot();
  try {
    assert.ok(h.contains("GET"));
    const row = h.find({ id: SIDEBAR_TREE_ID }).row({ text: "ping" });
    assert.match(row.text, /^GET\s+ping$/);
  } finally {
    h.close();
  }
});

test("toggling a folder's chevron expands it, revealing its requests", async () => {
  const h = await boot();
  try {
    h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart" }).toggle();
    const rowTexts = h.find({ id: SIDEBAR_TREE_ID }).rowTexts;
    assert.ok(rowTexts.some((text) => text.includes("multipart-mixed-form-data-file")));

    // A second, later, deliberate click toggles it again, collapsing it
    // back -- past `applyFolderToggle`'s own duplicate-suppression window,
    // so this is a real second click, not the artifact under test below.
    await sleep(PAST_DUPLICATE_WINDOW_MS);
    h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart" }).toggle();
    assert.deepEqual(h.find({ id: SIDEBAR_TREE_ID }).rowTexts, ["echo", "local", "multipart", "GET     ping"]);
  } finally {
    h.close();
  }
});

// Regression coverage for native's own first-click-expands-then-collapses
// bug: a single physical click can deliver two distinct wire events for
// the same folder row (a `RowToggleExpand` from the chevron, a
// `RowClicked` from the row body, or the mirror of either), both of which
// `src/app.ts` wires to the same folder-toggle path. Dispatched back to
// back, with nothing a real click wouldn't also produce in between, they
// must net to exactly one toggle -- not cancel out.
test("a chevron's RowToggleExpand immediately followed by the row's own RowClicked still nets to one toggle", async () => {
  const h = await boot();
  try {
    const row = () => h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart" });
    const path = row().path;
    assert.ok(path !== null);

    h.dispatch({ Tree: [SIDEBAR_TREE_ID, { RowToggleExpand: { path } }] });
    h.dispatch({ Tree: [SIDEBAR_TREE_ID, { RowClicked: { path, button: "Left", modifiers: {} } }] });

    assert.ok(row().expanded, "one physical click should leave the folder expanded, not flip back to collapsed");
  } finally {
    h.close();
  }
});

test("a chevron click, then a later separate chevron click, collapses the folder again", async () => {
  const h = await boot();
  try {
    const row = () => h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart" });
    row().toggle();
    assert.ok(row().expanded);

    await sleep(PAST_DUPLICATE_WINDOW_MS);
    row().toggle();
    assert.ok(!row().expanded, "a later, separate click must still toggle -- suppression is per-click, not permanent");
  } finally {
    h.close();
  }
});

test("applyFolderToggle suppresses a duplicate call for the same path within its window, but not a later one", () => {
  const state = createSidebarState();
  applyFolderToggle(state, [1], 1000);
  assert.equal(state.expandedPaths.has("1"), true);

  // Same path, 10ms later -- the two-wire-events-for-one-click artifact.
  applyFolderToggle(state, [1], 1010);
  assert.equal(state.expandedPaths.has("1"), true, "a duplicate within the window must not cancel the first toggle");

  // Same path, well past the window -- a real second click.
  applyFolderToggle(state, [1], 2000);
  assert.equal(state.expandedPaths.has("1"), false, "a later call past the window must still toggle");
});

test("applyFolderToggle treats different paths independently, even within the duplicate window", () => {
  const state = createSidebarState();
  applyFolderToggle(state, [0], 1000);
  applyFolderToggle(state, [1], 1005);
  assert.equal(state.expandedPaths.has("0"), true);
  assert.equal(state.expandedPaths.has("1"), true);
});

test("the keyboard (a click to focus, then Right/Left) expands and collapses a folder", async () => {
  const h = await boot();
  try {
    // Click a leaf first so the tree gains real focus/cursor without
    // toggling anything -- a click on a folder row itself also toggles
    // it (see the next test), which would confound this one.
    h.clickText("ping");
    h.press("Up");
    h.press("Up"); // cursor now on "local"

    h.press("Right");
    const expanded = h.find({ id: SIDEBAR_TREE_ID }).rowTexts;
    assert.ok(expanded.some((text) => text.includes("params and headers")));

    // Past applyFolderToggle's own duplicate-click window, so this reads
    // as the separate, deliberate keystroke it is, not a stray repeat of
    // the Right above.
    await sleep(PAST_DUPLICATE_WINDOW_MS);
    h.press("Left");
    assert.deepEqual(h.find({ id: SIDEBAR_TREE_ID }).rowTexts, ["echo", "local", "multipart", "GET     ping"]);
  } finally {
    h.close();
  }
});

test("a click on a folder row's body also toggles it", async () => {
  const h = await boot();
  try {
    h.clickText("echo");
    const rowTexts = h.find({ id: SIDEBAR_TREE_ID }).rowTexts;
    assert.ok(rowTexts.includes("multiline"));
  } finally {
    h.close();
  }
});

test("the filter narrows the tree to matching rows and keeps their folders open", async () => {
  const h = await boot();
  try {
    h.find({ id: SIDEBAR_FILTER_FORM_ID }).focus();
    h.type("ping");
    assert.deepEqual(h.find({ id: SIDEBAR_TREE_ID }).rowTexts, ["GET     ping"]);
    assert.equal(h.contains("echo"), false);
    assert.equal(h.contains("multipart"), false);
  } finally {
    h.close();
  }
});

test("filtering by a folder's own name reveals its whole contents", async () => {
  const h = await boot();
  try {
    h.find({ id: SIDEBAR_FILTER_FORM_ID }).focus();
    h.type("local");
    const rowTexts = h.find({ id: SIDEBAR_TREE_ID }).rowTexts;
    assert.ok(rowTexts.includes("local"));
    assert.ok(rowTexts.some((text) => text.includes("params and headers")));
    assert.ok(rowTexts.some((text) => text.includes("broken")));
  } finally {
    h.close();
  }
});

test("filtering by a nested item's name forces its ancestor folder open", async () => {
  const h = await boot();
  try {
    h.find({ id: SIDEBAR_FILTER_FORM_ID }).focus();
    h.type("broken");
    const rowTexts = h.find({ id: SIDEBAR_TREE_ID }).rowTexts;
    assert.deepEqual(rowTexts.length, 2);
    assert.equal(rowTexts[0], "local");
    assert.ok(rowTexts[1].startsWith("broken"));
  } finally {
    h.close();
  }
});

test("clearing the filter restores the unfiltered tree", async () => {
  const h = await boot();
  try {
    h.find({ id: SIDEBAR_FILTER_FORM_ID }).focus();
    h.type("ping");
    assert.deepEqual(h.find({ id: SIDEBAR_TREE_ID }).rowTexts, ["GET     ping"]);
    h.dispatch({ Form: [SIDEBAR_FILTER_FORM_ID, { TextInputChanged: { id: SIDEBAR_FILTER_FIELD_ID, value: "" } }] });
    assert.deepEqual(h.find({ id: SIDEBAR_TREE_ID }).rowTexts, ["echo", "local", "multipart", "GET     ping"]);
  } finally {
    h.close();
  }
});

test("Escape in the filter clears it instead of quitting the app", async () => {
  const h = await boot();
  try {
    h.find({ id: SIDEBAR_FILTER_FORM_ID }).focus();
    h.type("ping");
    assert.deepEqual(h.find({ id: SIDEBAR_TREE_ID }).rowTexts, ["GET     ping"]);
    h.press("Escape");
    assert.equal(h.step(), true);
    assert.deepEqual(h.find({ id: SIDEBAR_TREE_ID }).rowTexts, ["echo", "local", "multipart", "GET     ping"]);
    const fields = h.find({ id: SIDEBAR_FILTER_FORM_ID }).get("fields") as Array<{ kind: { TextInput?: { value: string } } }>;
    assert.equal(fields[0].kind.TextInput?.value, "");
  } finally {
    h.close();
  }
});

test("Ctrl+Q quits even while the filter has focus", async () => {
  const h = await boot();
  try {
    h.find({ id: SIDEBAR_FILTER_FORM_ID }).focus();
    assert.equal(h.step(), true);
    h.press("q", { ctrl: true });
    assert.equal(h.step(), false);
  } finally {
    h.close();
  }
});

test("a plain q typed into the filter appears in it instead of quitting", async () => {
  const h = await boot();
  try {
    h.find({ id: SIDEBAR_FILTER_FORM_ID }).focus();
    h.type("q");
    assert.equal(h.step(), true);
    const fields = h.find({ id: SIDEBAR_FILTER_FORM_ID }).get("fields") as Array<{ kind: { TextInput?: { value: string } } }>;
    assert.equal(fields[0].kind.TextInput?.value, "q");
  } finally {
    h.close();
  }
});

test("a right-click on a request row opens a context menu through quadraui's own overlay, and clicking Open opens it", async () => {
  const h = await boot();
  try {
    const matches = h.locateAll("ping");
    if (matches.length === 0) {
      throw new Error('expected "ping" to be on screen before right-clicking it');
    }
    const [x, y] = matches[0] as [number, number];
    h.dispatch({ MouseDown: { button: "Right", position: { x, y }, modifiers: {} } });
    h.dispatch({ MouseUp: { button: "Right", position: { x, y } } });
    h.assertText("Open", "Rename", "Clone", "Delete");

    h.clickText("Open");
    assert.deepEqual(h.find({ id: TABS_STRIP_ID }).tabs.map((tab) => tab.title), ["GET ping"]);
  } finally {
    h.close();
  }
});

test("a left click on a request row opens it", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    assert.deepEqual(h.find({ id: TABS_STRIP_ID }).tabs.map((tab) => tab.title), ["GET ping"]);
  } finally {
    h.close();
  }
});

test("pressing Enter on a focused request row opens it", async () => {
  const h = await boot();
  try {
    // Click the "multipart" folder first: it expands (not opening any
    // request) and gives the tree a real focused/current row to move the
    // keyboard cursor from, the same as a user tabbing into the sidebar
    // and arrowing down to a request would.
    h.clickText("multipart");
    const rowTexts = h.find({ id: SIDEBAR_TREE_ID }).rowTexts;
    const pingIndex = rowTexts.indexOf("GET     ping");
    const multipartIndex = rowTexts.indexOf("multipart");
    assert.ok(pingIndex > multipartIndex);
    for (let i = multipartIndex; i < pingIndex; i++) {
      h.press("Down");
    }
    assert.equal(h.query({ id: TABS_STRIP_ID }), null);

    h.press("Enter");
    assert.deepEqual(h.find({ id: TABS_STRIP_ID }).tabs.map((tab) => tab.title), ["GET ping"]);
  } finally {
    h.close();
  }
});

test("Down from the sidebar filter moves focus into the tree, and Enter opens the focused row", async () => {
  const h = await boot();
  try {
    h.find({ id: SIDEBAR_FILTER_FORM_ID }).focus();
    h.type("ping");
    assert.deepEqual(h.find({ id: SIDEBAR_TREE_ID }).rowTexts, ["GET     ping"]);

    // Down leaves the filter's own `Form` -- it has no further field to
    // move to -- and reaches `onEvent` as a plain `KeyPressed`, which calls
    // `setFocus` on the tree the same way Bruno's own filter does. The
    // queued focus move only takes effect once this dispatch returns
    // (`setFocus`'s own doc), so it's the *next* key -- Enter -- that a real
    // backend actually routes to the tree; checking `app._focusedId` here
    // would miss that, since it only mirrors a `FocusChanged` the backend
    // chooses to broadcast, not a programmatic `setFocus` call.
    h.press("Down");
    h.press("Enter");
    assert.deepEqual(h.find({ id: TABS_STRIP_ID }).tabs.map((tab) => tab.title), ["GET ping"]);
  } finally {
    h.close();
  }
});

test("keyboard only: Tab reaches the tree through the runtime's own focus cycle (no direct .focus()), Down and Enter open the filtered match", async () => {
  const h = await boot();
  try {
    // Reach the filter field by Tab alone, probing with a throwaway
    // character rather than assuming a fixed press count: entering a
    // `Form`'s only field via the global Tab cycle lands on the form as a
    // whole with no child picked yet, and nothing resolves that until a
    // second Tab -- a real but separate gap (reported upstream against
    // quadraui, see issue #23) from the one this test exists to guard,
    // which is that Tab *eventually* reaches the tree and Enter opens a
    // request, both driven by nothing but real key presses.
    let typable = false;
    for (let i = 0; i < 4 && !typable; i++) {
      h.press("Tab");
      h.press("z");
      const fields = h.find({ id: SIDEBAR_FILTER_FORM_ID }).get("fields") as Array<{ kind: { TextInput?: { value: string } } }>;
      typable = fields[0]?.kind.TextInput?.value === "z";
    }
    assert.ok(typable, "Tab never made the sidebar filter field accept keyboard input");
    h.press("Backspace");
    h.type("ping");
    assert.deepEqual(h.find({ id: SIDEBAR_TREE_ID }).rowTexts, ["GET     ping"]);

    let reachedTree = false;
    for (let i = 0; i < 4 && !reachedTree; i++) {
      h.press("Tab");
      reachedTree = h.app._focusedId === SIDEBAR_TREE_ID;
    }
    assert.ok(reachedTree, "Tab never left the filter for the tree");

    h.press("Down");
    h.press("Enter");
    assert.deepEqual(h.find({ id: TABS_STRIP_ID }).tabs.map((tab) => tab.title), ["GET ping"]);
  } finally {
    h.close();
  }
});

test("a right-click on a folder row opens no context menu", async () => {
  const h = await boot();
  try {
    const [x, y] = h.locateAll("echo")[0] as [number, number];
    h.dispatch({ MouseDown: { button: "Right", position: { x, y }, modifiers: {} } });
    h.dispatch({ MouseUp: { button: "Right", position: { x, y } } });
    h.assertNotText("Open", "Rename", "Clone", "Delete");
  } finally {
    h.close();
  }
});

// --- pure logic: flattenTree / findItemAtPath / toggleExpandedPath / pathKey ---

test("pathKey joins a path into its string key", () => {
  assert.equal(pathKey([]), "");
  assert.equal(pathKey([0]), "0");
  assert.equal(pathKey([1, 2, 0]), "1,2,0");
});

test("toggleExpandedPath adds then removes a path's key", () => {
  const expandedPaths = createSidebarState().expandedPaths;
  toggleExpandedPath(expandedPaths, [1]);
  assert.equal(expandedPaths.has("1"), true);
  toggleExpandedPath(expandedPaths, [1]);
  assert.equal(expandedPaths.has("1"), false);
});

test("findItemAtPath walks the real tree, independent of any filter", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  const ping = findItemAtPath(collection.items, [3]);
  assert.ok(ping !== null);
  assert.equal(ping?.kind, "request");
  assert.equal(ping?.name, "ping");

  assert.equal(findItemAtPath(collection.items, [99]), null);
  assert.equal(findItemAtPath(collection.items, [0, 99]), null);
});

test("flattenTree hides collapsed folders' children and shows expanded ones", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  const collapsed = flattenTree(collection.items, "", new Set());
  assert.deepEqual(
    collapsed.map((r) => r.item.name),
    ["echo", "local", "multipart", "ping"],
  );

  const expanded = flattenTree(collection.items, "", new Set([pathKey([1])]));
  const names = expanded.map((r) => r.item.name);
  assert.ok(names.includes("broken"));
  assert.ok(names.includes("params and headers"));
});

test("flattenTree with a filter only keeps matches and their ancestor folders, forced open", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  const rows = flattenTree(collection.items, "ping", new Set());
  assert.deepEqual(
    rows.map((r) => r.item.name),
    ["ping"],
  );
});
