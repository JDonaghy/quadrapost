import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "@quadraui/node/app";
import { harness } from "@quadraui/node/testing";
import type { Harness } from "@quadraui/node/testing";
import {
  KV_COL_DESCRIPTION,
  KV_COL_ENABLED,
  KV_COL_KEY,
  KV_COL_VALUE,
  createKvGridState,
  kvDeleteButtonId,
  kvGridId,
  renderKvTable,
} from "../src/kv_table.ts";
import type { KvGridState } from "../src/kv_table.ts";
import type { KeyValuePair } from "../src/model.ts";

const PREFIX = "tbl";
const GRID_ID = kvGridId(PREFIX);

/**
 * Boots a standalone harness around one `renderKvTable`, backed by a plain
 * mutable array -- the same closure-over-local-state shape `src/app.ts`
 * itself uses, just without the rest of the app around it. `onBlurRequested`
 * is wired to the same `actions.setFocus("")` call `src/app.ts`'s own
 * `blurFocus` makes -- `app` is read only from inside that callback, which
 * never runs during this same construction, the same forward-reference
 * safety `src/app.ts`'s own `appInstance` relies on.
 */
function boot(
  initialRows: KeyValuePair[],
  options: { title?: string } = {},
): { h: Harness; rows: () => KeyValuePair[]; gridState: () => KvGridState } {
  let rows = initialRows;
  let gridState = createKvGridState();
  const app = new App(80, 24, {
    view: () =>
      renderKvTable(rows, {
        idPrefix: PREFIX,
        gridState,
        onGridStateChange: (next) => {
          gridState = next;
        },
        onChange: (next) => {
          rows = next;
        },
        onBlurRequested: () => {
          app.actions.setFocus("");
        },
        title: options.title,
      }),
    onEvent: () => {},
  });
  return { h: harness(app), rows: () => rows, gridState: () => gridState };
}

/**
 * The full `CellEditStarted` -> `CellEditChanged` -> `CellEditCommitted`
 * cycle a real inline edit of one cell drives. `begin_typing` always seeds
 * `CellEditStarted`'s own `edit` with the character that started the edit,
 * never an empty string, so this does too.
 */
function commitCell(h: Harness, row: number, col: number, text: string): void {
  const firstChar = text.charAt(0);
  h.dispatch({ CellGrid: [GRID_ID, { CellEditStarted: { row, col, edit: { text: firstChar, cursor: firstChar.length } } }] });
  h.dispatch({ CellGrid: [GRID_ID, { CellEditChanged: { row, col, edit: { text, cursor: text.length } } }] });
  h.dispatch({ CellGrid: [GRID_ID, { CellEditCommitted: { row, col, text } }] });
}

/** The `CellEditStarted` a typed character sends on the enabled column -- toggles without ever entering a real text edit. */
function startEdit(h: Harness, row: number, col: number): void {
  h.dispatch({ CellGrid: [GRID_ID, { CellEditStarted: { row, col, edit: { text: "a", cursor: 1 } } }] });
}

function navigate(h: Harness, cursor: [number, number]): void {
  h.dispatch({ CellGrid: [GRID_ID, { Navigated: { cursor, selection_anchor: null, row_scroll: 0, col_scroll: 0 } }] });
}

function cellsOf(h: Harness): { text: string }[][] {
  return h.find({ id: GRID_ID }).get("cells") as { text: string }[][];
}

test("typing into the trailing empty row's key promotes it into a real row", () => {
  const { h, rows } = boot([]);
  try {
    commitCell(h, 0, KV_COL_KEY, "foo");
    assert.deepEqual(rows(), [{ name: "foo", value: "", enabled: true }]);

    // A fresh trailing empty row exists again, one slot further along.
    commitCell(h, 1, KV_COL_VALUE, "bar");
    assert.deepEqual(rows(), [
      { name: "foo", value: "", enabled: true },
      { name: "", value: "bar", enabled: true },
    ]);
  } finally {
    h.close();
  }
});

test("editing an existing row's key/value updates it in place", () => {
  const { h, rows } = boot([{ name: "q", value: "bruno", enabled: true }]);
  try {
    commitCell(h, 0, KV_COL_KEY, "query");
    commitCell(h, 0, KV_COL_VALUE, "brunoo");
    assert.deepEqual(rows(), [{ name: "query", value: "brunoo", enabled: true }]);
  } finally {
    h.close();
  }
});

test("the grid paints the enabled column, key and value as its own cells", () => {
  const { h } = boot([{ name: "Accept", value: "application/json", enabled: true }]);
  try {
    const cells = cellsOf(h);
    assert.equal(cells[0]![KV_COL_ENABLED]!.text, "[x]");
    assert.equal(cells[0]![KV_COL_KEY]!.text, "Accept");
    assert.equal(cells[0]![KV_COL_VALUE]!.text, "application/json");
  } finally {
    h.close();
  }
});

test("starting an edit on the enabled column toggles it instead of opening a text edit", () => {
  const { h, rows, gridState } = boot([{ name: "Accept", value: "application/json", enabled: true }]);
  try {
    startEdit(h, 0, KV_COL_ENABLED);
    assert.deepEqual(rows(), [{ name: "Accept", value: "application/json", enabled: false }]);
    assert.equal(gridState().editing, null); // never actually entered edit mode
    assert.equal(cellsOf(h)[0]![KV_COL_ENABLED]!.text, "[ ]");

    startEdit(h, 0, KV_COL_ENABLED);
    assert.deepEqual(rows(), [{ name: "Accept", value: "application/json", enabled: true }]);
  } finally {
    h.close();
  }
});

test("a row's own delete button removes exactly that row", () => {
  const { h, rows } = boot([
    { name: "a", value: "1", enabled: true },
    { name: "b", value: "2", enabled: true },
    { name: "c", value: "3", enabled: true },
  ]);
  try {
    assert.equal(h.find({ id: kvDeleteButtonId(PREFIX, 1) }).textOf("label"), "Delete b");
    h.find({ id: kvDeleteButtonId(PREFIX, 1) }).click();
    assert.deepEqual(rows(), [
      { name: "a", value: "1", enabled: true },
      { name: "c", value: "3", enabled: true },
    ]);
  } finally {
    h.close();
  }
});

test("Navigated events (Tab/Shift+Tab/arrow across cells) round-trip the grid's own cursor", () => {
  const { h, gridState } = boot([{ name: "limit", value: "10", enabled: true }]);
  try {
    navigate(h, [0, KV_COL_VALUE]);
    assert.deepEqual(gridState().cursor, [0, KV_COL_VALUE]);
    assert.deepEqual(h.find({ id: GRID_ID }).get("cursor"), [0, KV_COL_VALUE]);

    navigate(h, [1, KV_COL_KEY]);
    assert.deepEqual(gridState().cursor, [1, KV_COL_KEY]);
  } finally {
    h.close();
  }
});

test("committing an edit clears the grid's in-progress editing state", () => {
  const { h, gridState } = boot([{ name: "limit", value: "10", enabled: true }]);
  try {
    h.dispatch({ CellGrid: [GRID_ID, { CellEditStarted: { row: 0, col: KV_COL_VALUE, edit: { text: "10" } } }] });
    h.dispatch({
      CellGrid: [GRID_ID, { CellEditChanged: { row: 0, col: KV_COL_VALUE, edit: { text: "100", cursor: 3 } } }],
    });
    assert.deepEqual(gridState().editing, { text: "100", cursor: 3, placeholder: null, selection_anchor: null });

    h.dispatch({ CellGrid: [GRID_ID, { CellEditCommitted: { row: 0, col: KV_COL_VALUE, text: "100" } }] });
    assert.equal(gridState().editing, null);
  } finally {
    h.close();
  }
});

test("clicking a cell, typing and pressing Tab commits the edit and advances the cursor -- not just the stale-state round-trip the hand-crafted events above exercise", () => {
  const { h, rows } = boot([{ name: "limit", value: "10", enabled: true }]);
  try {
    // A real key press during a real edit is what reproduces the engine's
    // own two-events-one-dispatch shape (`Navigated` immediately followed
    // by `CellEditCommitted`, no render between them) -- hand-dispatching
    // one `CellGrid` event at a time, as `commitCell`/`navigate` above do,
    // re-renders in between and never exercises it.
    h.clickText("10");
    assert.deepEqual(h.find({ id: GRID_ID }).get("cursor"), [0, KV_COL_VALUE]);

    h.type("5");
    h.press("Tab");

    assert.deepEqual(rows(), [{ name: "limit", value: "5", enabled: true }]);
    // Tab from the value column advances to the description column of the
    // same row -- if the stale snapshot bug were back, this would instead
    // read back [0, KV_COL_VALUE], the cell Tab was pressed from.
    assert.deepEqual(h.find({ id: GRID_ID }).get("cursor"), [0, KV_COL_DESCRIPTION]);
  } finally {
    h.close();
  }
});

test("Escape while editing a key cell reverts the edit and blurs the grid, so the next keystroke is not inserted", () => {
  const { h, rows } = boot([{ name: "limit", value: "10", enabled: true }]);
  try {
    // nth 1: occurrence 0 is this row's own "Delete limit" button label
    // (painted above the grid in this fixed-size harness), which also
    // contains "limit" as a substring.
    h.clickText("limit", 1);
    assert.deepEqual(h.find({ id: GRID_ID }).get("cursor"), [0, KV_COL_KEY]);

    h.type("x");
    h.press("Escape");
    assert.deepEqual(rows(), [{ name: "limit", value: "10", enabled: true }]);
    assert.equal(h.find({ id: GRID_ID }).get("editing"), null);

    // Blurred, not just reverted -- a key typed right after Escape must not
    // restart an edit on the same cell (`CellEditStarted` fires on any
    // typed character while the grid still holds focus).
    h.press("y");
    assert.deepEqual(rows(), [{ name: "limit", value: "10", enabled: true }]);
    assert.equal(h.find({ id: GRID_ID }).get("editing"), null);
  } finally {
    h.close();
  }
});

test("every row (and the trailing empty one) is a row of the same grid, by id", () => {
  const { h } = boot([{ name: "a", value: "1", enabled: true }]);
  try {
    const cells = cellsOf(h);
    assert.equal(cells.length, 2); // 1 real row + the trailing empty one
  } finally {
    h.close();
  }
});

// --- black-box: header row, row-number gutter and the description column ---

test("the header row reads Name/Value/Description, blank over the enabled column -- no A/B/C letters", () => {
  const { h } = boot([{ name: "Accept", value: "application/json", enabled: true }]);
  try {
    const grid = h.find({ id: GRID_ID });
    assert.deepEqual(grid.get("col_labels"), {
      [KV_COL_ENABLED]: "",
      [KV_COL_KEY]: "Name",
      [KV_COL_VALUE]: "Value",
      [KV_COL_DESCRIPTION]: "Description",
    });
    assert.ok(h.contains("Name"));
    assert.ok(h.contains("Value"));
    assert.ok(h.contains("Description"));

    // The header line itself: no stray "A"/"B"/"C" column letter, and no
    // "1" row number ahead of the first real row's own cells.
    const lines = h.screenLines();
    const headerLine = lines.find((line) => line.includes("Name"));
    assert.ok(headerLine !== undefined);
    assert.ok(!/(^|\s)A(\s|$)/.test(headerLine!));
    const dataLine = lines.find((line) => line.includes("Accept"));
    assert.ok(dataLine !== undefined);
    assert.ok(!/(^|\s)1(\s|$)/.test(dataLine!));
  } finally {
    h.close();
  }
});

test("the row-number gutter is off", () => {
  const { h } = boot([{ name: "Accept", value: "application/json", enabled: true }]);
  try {
    const grid = h.find({ id: GRID_ID });
    assert.equal(grid.get("show_row_headers"), false);
  } finally {
    h.close();
  }
});

test("an optional title paints a heading above the table", () => {
  const { h } = boot([{ name: "q", value: "bruno", enabled: true }], { title: "Query" });
  try {
    assert.ok(h.contains("Query"));
  } finally {
    h.close();
  }
});

test("no title means no heading", () => {
  const { h } = boot([{ name: "q", value: "bruno", enabled: true }]);
  try {
    assert.ok(!h.contains("Query"));
  } finally {
    h.close();
  }
});

test("typing into the trailing empty row's description promotes it into a real row", () => {
  const { h, rows } = boot([]);
  try {
    commitCell(h, 0, KV_COL_DESCRIPTION, "a note");
    assert.deepEqual(rows(), [{ name: "", value: "", enabled: true, description: "a note" }]);
  } finally {
    h.close();
  }
});

test("the grid paints a row's own description cell", () => {
  const { h } = boot([{ name: "Accept", value: "application/json", enabled: true, description: "expected type" }]);
  try {
    const cells = cellsOf(h);
    assert.equal(cells[0]![KV_COL_DESCRIPTION]!.text, "expected type");
  } finally {
    h.close();
  }
});
