import { test } from "node:test";
import assert from "node:assert/strict";
import { boot } from "./harness.ts";
import { sendButtonId } from "../src/request_bar.ts";
import { SIDEBAR_TREE_ID } from "../src/sidebar.ts";

/** `ping`'s own stable tab id -- the child index path `sidebar.ts` assigns it in the bundled fixture collection, matching `tests/request_bar.test.ts`'s own `PING_TAB_ID`. */
const PING_TAB_ID = "tab:3";

test("the app shell renders the sidebar and a status bar", async () => {
  const h = await boot();
  try {
    assert.equal(h.contains("ping"), true);
    assert.equal(h.contains("Select a request to get started."), true);
    const statusBar = h.find({ role: "status_bar" });
    assert.ok(statusBar.text.includes("quadrapost"));
  } finally {
    h.close();
  }
});

// --- regression: no stray glyph in the column left of the sidebar (#40) ---
//
// The sidebar is the shell's own leftmost pane, so its own tree rows'
// leading column -- the one a folder's expand/collapse chevron paints into,
// a leaf row leaves blank -- is also column 0 of the whole frame, for every
// row between the filter field (row 0) and the status bar (the last row).
// Nothing else should ever land there: not a stray letter, not a box-
// drawing rule. Exercises folders expanded deep enough to fill the tree,
// several open tabs, a dragged shell split, and a settled Send, the same
// mix of state a long session builds up, before scanning every one of
// those rows' own first column.

test("the sidebar's own tree column never paints a stray glyph at column 0", async () => {
  const h = await boot({ width: 100, height: 30 });
  try {
    for (const name of ["echo", "local", "multipart"]) {
      h.clickText(name);
    }
    h.clickText("ping");
    h.find({ id: "shell-split" }).dragDivider(0.3);
    h.find({ id: sendButtonId(PING_TAB_ID) }).click();

    const lines = h.screenLines();
    const statusBarRow = h.locateAll("quadrapost")[0]?.[1] ?? lines.length - 1;
    for (let row = 1; row < statusBarRow; row++) {
      const first = lines[row]?.[0] ?? " ";
      assert.ok(
        first === " " || first === "▸" || first === "▾",
        `row ${row} painted ${JSON.stringify(first)} at column 0, expected a chevron or blank; full row: ${JSON.stringify(lines[row])}`,
      );
    }
  } finally {
    h.close();
  }
});

test("Ctrl+Q quits", async () => {
  const h = await boot();
  try {
    assert.equal(h.step(), true);
    h.press("q", { ctrl: true });
    assert.equal(h.step(), false);
  } finally {
    h.close();
  }
});

test("Cmd+Q quits (the --gui/macOS shortcut, wire's meta mapped to cmd)", async () => {
  const h = await boot();
  try {
    assert.equal(h.step(), true);
    h.press("q", { meta: true });
    assert.equal(h.step(), false);
  } finally {
    h.close();
  }
});

test("Ctrl+C quits", async () => {
  const h = await boot();
  try {
    assert.equal(h.step(), true);
    h.press("c", { ctrl: true });
    assert.equal(h.step(), false);
  } finally {
    h.close();
  }
});

test("a plain q does not quit", async () => {
  const h = await boot();
  try {
    h.press("q");
    assert.equal(h.step(), true);
  } finally {
    h.close();
  }
});

test("Escape with nothing focused does not quit", async () => {
  const h = await boot();
  try {
    h.press("Escape");
    assert.equal(h.step(), true);
  } finally {
    h.close();
  }
});

// --- keyboard-only focus cycling (#23) ---
//
// Every test above (and most of `sidebar.test.ts`) drives a specific
// widget through `Harness.find(...).focus()`, a direct `FocusChanged`
// dispatch that never touches the runtime's own Tab/Shift+Tab cycling at
// all -- it passed even while a real terminal's Tab key couldn't leave the
// sidebar filter. This test instead drives nothing but `h.press(...)`, the
// plain unscoped `KeyPressed` a real backend delivers, so it exercises the
// same Tab-preprocessing step a user's terminal does.

test("Tab, pressed only through the runtime's own key dispatch, eventually moves focus from nothing to the sidebar filter to the request tree", async () => {
  const h = await boot();
  try {
    assert.equal(h.app._focusedId, null);
    let reachedTree = false;
    for (let i = 0; i < 6 && !reachedTree; i++) {
      h.press("Tab");
      reachedTree = h.app._focusedId === SIDEBAR_TREE_ID;
    }
    assert.ok(reachedTree, `Tab never reached the tree -- focus stuck at ${String(h.app._focusedId)}`);
  } finally {
    h.close();
  }
});
