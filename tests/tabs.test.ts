import { test } from "node:test";
import assert from "node:assert/strict";
import { boot } from "./harness.ts";
import { SIDEBAR_TREE_ID } from "../src/sidebar.ts";
import {
  TABS_STRIP_ID,
  activateRelative,
  activateTab,
  closeActiveTab,
  closeTab,
  createTabsState,
  isTabDirty,
  openTab,
  readKeyPressed,
  setTabUrl,
  tabShortcutFrom,
} from "../src/tabs.ts";
import type { RequestNode } from "../src/model.ts";

function request(name: string, method = "GET", url = `https://example.test/${name}`): RequestNode {
  return { kind: "request", name, seq: 0, method, url, params: [], headers: [], body: { mode: "none" } };
}

// --- black-box: open, focus-existing, close, switch, overflow, dirty ---

test("opening a request adds a tab with its method and name", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    assert.deepEqual(h.find({ id: TABS_STRIP_ID }).tabs.map((tab) => tab.title), ["GET ping"]);
  } finally {
    h.close();
  }
});

test("opening a request that's already open focuses its tab instead of duplicating it", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    h.clickText("multipart");
    const multiTab = h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart-mixed-form-data-file" });
    multiTab.click();
    assert.equal(h.find({ id: TABS_STRIP_ID }).tabs.length, 2);

    // Re-opening "ping" (not active any more) must focus its existing tab,
    // not add a third.
    h.clickText("ping");
    const tabs = h.find({ id: TABS_STRIP_ID }).tabs;
    assert.equal(tabs.length, 2);
    assert.equal(tabs.find((tab) => tab.title.includes("ping"))?.active, true);
  } finally {
    h.close();
  }
});

test("closing a tab by its close button picks a sensible neighbour to show", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    h.clickText("multipart");
    h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart-mixed-form-data-file" }).click();
    h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart-mixed-form-data-parse" }).click();
    let tabs = h.find({ id: TABS_STRIP_ID }).tabs;
    assert.deepEqual(tabs.map((tab) => tab.title.includes("ping") || tab.title.includes("parse") || tab.title.includes("file")), [true, true, true]);
    assert.equal(tabs[2].active, true);

    // Closing the active (last) tab falls back to its new neighbour, the
    // tab that now sits last.
    tabs[2].close();
    tabs = h.find({ id: TABS_STRIP_ID }).tabs;
    assert.equal(tabs.length, 2);
    assert.equal(tabs[1].active, true);
  } finally {
    h.close();
  }
});

test("Ctrl+W closes the active tab", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    h.clickText("multipart");
    h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart-mixed-form-data-file" }).click();
    assert.equal(h.find({ id: TABS_STRIP_ID }).tabs.length, 2);

    h.press("w", { ctrl: true });
    const tabs = h.find({ id: TABS_STRIP_ID }).tabs;
    assert.deepEqual(tabs.map((tab) => tab.title), ["GET ping"]);
  } finally {
    h.close();
  }
});

test("clicking a tab switches to it", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    h.clickText("multipart");
    h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart-mixed-form-data-file" }).click();
    let tabs = h.find({ id: TABS_STRIP_ID }).tabs;
    assert.equal(tabs[0].active, false);
    assert.equal(tabs[1].active, true);

    tabs[0].click();
    tabs = h.find({ id: TABS_STRIP_ID }).tabs;
    assert.equal(tabs[0].active, true);
    assert.equal(tabs[1].active, false);
  } finally {
    h.close();
  }
});

test("Ctrl+Tab and Ctrl+Shift+Tab cycle the active tab, wrapping around", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    h.clickText("multipart");
    h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart-mixed-form-data-file" }).click();
    h.find({ id: SIDEBAR_TREE_ID }).row({ text: "multipart-mixed-form-data-parse" }).click();
    assert.equal(h.find({ id: TABS_STRIP_ID }).activeTab?.title.includes("parse"), true);

    h.press("Tab", { ctrl: true });
    assert.equal(h.find({ id: TABS_STRIP_ID }).activeTab?.title, "GET ping");

    h.press("Tab", { ctrl: true, shift: true });
    assert.equal(h.find({ id: TABS_STRIP_ID }).activeTab?.title.includes("parse"), true);

    h.press("Tab", { ctrl: true, shift: true });
    assert.equal(h.find({ id: TABS_STRIP_ID }).activeTab?.title.includes("file"), true);
  } finally {
    h.close();
  }
});

test("opening 15 tabs overflows without clipping, and the newly active tab stays visible", async () => {
  const h = await boot();
  try {
    h.clickText("echo");
    const requestNames = h
      .find({ id: SIDEBAR_TREE_ID })
      .rowTexts.filter((text) => /^[A-Z]+\s+/.test(text))
      .map((text) => text.replace(/^[A-Z]+\s+/, ""));
    assert.ok(requestNames.length >= 14, `fixture only has ${requestNames.length} echo requests`);

    for (const name of requestNames.slice(0, 14)) {
      h.find({ id: SIDEBAR_TREE_ID }).row({ text: name }).click();
    }
    h.clickText("ping");

    const strip = h.find({ id: TABS_STRIP_ID });
    assert.equal(strip.tabs.length, 15);
    assert.equal(strip.activeTab?.title, "GET ping");
    // The active tab's full title renders somewhere on screen -- TabBar's
    // own overflow scrolling brought it into view instead of clipping it.
    assert.ok(h.contains("GET ping"));
  } finally {
    h.close();
  }
});

test("editing a tab's URL field marks it dirty; the tab strip shows a dirty dot instead of its close ×", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    const tabs = h.find({ id: TABS_STRIP_ID });
    assert.equal(tabs.tabs[0].descriptor.is_dirty, false);
    assert.equal(h.contains("●"), false);

    h.find({ id: "tab:3:url-form" }).focus();
    h.type("x");

    assert.equal(h.find({ id: TABS_STRIP_ID }).tabs[0].descriptor.is_dirty, true);
    assert.ok(h.contains("●"));
  } finally {
    h.close();
  }
});

// --- pure logic: openTab / closeTab / activateRelative / shortcuts ---

test("openTab opens a new tab, then focuses it instead of duplicating on a second open", () => {
  const state = createTabsState();
  const ping = request("ping");
  openTab(state, [3], ping);
  assert.equal(state.open.length, 1);
  assert.equal(state.activeId, state.open[0].id);

  const other = request("other");
  openTab(state, [0], other);
  assert.equal(state.activeId, state.open[1].id);

  openTab(state, [3], ping);
  assert.equal(state.open.length, 2);
  assert.equal(state.activeId, state.open[0].id);
});

test("closeTab picks the tab that slides into the closed one's place", () => {
  const state = createTabsState();
  openTab(state, [0], request("a"));
  openTab(state, [1], request("b"));
  openTab(state, [2], request("c"));
  const [a, b, c] = state.open;

  // Closing a non-active tab leaves the active tab untouched.
  activateTab(state, c!.id);
  closeTab(state, a!.id);
  assert.deepEqual(state.open.map((tab) => tab.id), [b!.id, c!.id]);
  assert.equal(state.activeId, c!.id);

  // Closing the active (last) tab falls back to the new last tab.
  closeTab(state, c!.id);
  assert.deepEqual(state.open.map((tab) => tab.id), [b!.id]);
  assert.equal(state.activeId, b!.id);

  // Closing the only tab leaves nothing active.
  closeTab(state, b!.id);
  assert.equal(state.open.length, 0);
  assert.equal(state.activeId, null);
});

test("closeActiveTab closes whichever tab is active, and does nothing with none open", () => {
  const state = createTabsState();
  closeActiveTab(state);
  assert.equal(state.open.length, 0);

  openTab(state, [0], request("a"));
  openTab(state, [1], request("b"));
  closeActiveTab(state);
  assert.deepEqual(state.open.map((tab) => tab.request.name), ["a"]);
});

test("activateRelative cycles forward and backward, wrapping around", () => {
  const state = createTabsState();
  openTab(state, [0], request("a"));
  openTab(state, [1], request("b"));
  openTab(state, [2], request("c"));
  const [a, b, c] = state.open;
  assert.equal(state.activeId, c!.id);

  activateRelative(state, 1);
  assert.equal(state.activeId, a!.id); // wraps past the end

  activateRelative(state, -1);
  assert.equal(state.activeId, c!.id); // wraps back past the start

  activateRelative(state, -1);
  assert.equal(state.activeId, b!.id);
});

test("isTabDirty is true exactly when a tab's edited URL has diverged from its request's own", () => {
  const state = createTabsState();
  openTab(state, [0], request("a", "GET", "https://example.test/a"));
  const [tab] = state.open;
  assert.equal(isTabDirty(tab!), false);

  setTabUrl(state, tab!.id, "https://example.test/a/edited");
  assert.equal(isTabDirty(tab!), true);

  setTabUrl(state, tab!.id, "https://example.test/a");
  assert.equal(isTabDirty(tab!), false);
});

test("readKeyPressed reads a key out of a bare top-level KeyPressed", () => {
  const parsed = readKeyPressed({ KeyPressed: { key: { Named: "Tab" }, modifiers: { ctrl: true, shift: false }, repeat: false } });
  assert.deepEqual(parsed, { key: "Tab", ctrl: true, shift: false, cmd: false });
});

test("readKeyPressed reads a key out of a focus-scoped container event, whichever container it's wrapped in", () => {
  const parsed = readKeyPressed({ TabBar: ["tabs:strip", { KeyPressed: { key: "w", modifiers: { ctrl: true, shift: false } } }] });
  assert.deepEqual(parsed, { key: "w", ctrl: true, shift: false, cmd: false });

  const treeParsed = readKeyPressed({ Tree: ["sidebar:tree", { KeyPressed: { key: "Tab", modifiers: { ctrl: true, shift: true } } }] });
  assert.deepEqual(treeParsed, { key: "Tab", ctrl: true, shift: true, cmd: false });
});

test("readKeyPressed returns null for anything else", () => {
  assert.equal(readKeyPressed("ContextMenuDismissed"), null);
  assert.equal(readKeyPressed({ Tree: ["sidebar:tree", { RowToggleExpand: { path: [0] } }] }), null);
  assert.equal(readKeyPressed(null), null);
});

test("tabShortcutFrom maps Ctrl+Tab/Ctrl+Shift+Tab/Ctrl+W, and nothing else", () => {
  assert.equal(tabShortcutFrom({ key: "Tab", ctrl: true, shift: false, cmd: false }), "next");
  assert.equal(tabShortcutFrom({ key: "Tab", ctrl: true, shift: true, cmd: false }), "previous");
  assert.equal(tabShortcutFrom({ key: "BackTab", ctrl: true, shift: false, cmd: false }), "previous");
  assert.equal(tabShortcutFrom({ key: "w", ctrl: true, shift: false, cmd: false }), "close");
  assert.equal(tabShortcutFrom({ key: "W", ctrl: true, shift: false, cmd: false }), "close");
  assert.equal(tabShortcutFrom({ key: "Tab", ctrl: false, shift: false, cmd: false }), null);
  assert.equal(tabShortcutFrom({ key: "w", ctrl: false, shift: false, cmd: false }), null);
  assert.equal(tabShortcutFrom(null), null);
});
