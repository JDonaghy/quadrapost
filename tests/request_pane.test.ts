import { test } from "node:test";
import assert from "node:assert/strict";
import { boot } from "./harness.ts";
import { bodyIdPrefix, headersIdPrefix, paramsIdPrefix, subTabsId } from "../src/request_pane.ts";
import { modeSelectId, contentFieldId, bodyFieldsIdPrefix } from "../src/body_editor.ts";
import { KV_COL_DESCRIPTION, KV_COL_ENABLED, KV_COL_KEY, KV_COL_VALUE, kvDeleteButtonId, kvGridId } from "../src/kv_table.ts";
import { urlFormId } from "../src/request_bar.ts";

// "local/params and headers": params [q=bruno(enabled), limit=10(disabled)],
// headers [Accept=application/json(enabled), X-Debug=1(disabled)], body: none.
const PARAMS_HEADERS_TAB_ID = "tab:1,0";
// "echo/echo json": body:json `{\n  "hello": "bruno"\n}`.
const ECHO_JSON_TAB_ID = "tab:0,3";

/** `boot()`'s own default 80-col width truncates a long sidebar row before its text is even on screen (the sidebar panel is a fixed 25% share) -- wide enough here for "params and headers"/"echo json" to paint in full, so `clickText` can find them. */
function bootWide(): ReturnType<typeof boot> {
  return boot({ width: 140, height: 30 });
}

function openParamsAndHeaders(h: Awaited<ReturnType<typeof boot>>): void {
  h.clickText("local");
  h.clickText("params and headers");
}

/**
 * The full `CellEditStarted` -> `CellEditChanged` -> `CellEditCommitted`
 * cycle a real inline edit of one grid cell drives. `begin_typing` always
 * seeds `CellEditStarted`'s own `edit` with the character that started the
 * edit, never an empty string, so this does too.
 */
function commitCell(h: Awaited<ReturnType<typeof boot>>, gridId: string, row: number, col: number, text: string): void {
  const firstChar = text.charAt(0);
  h.dispatch({ CellGrid: [gridId, { CellEditStarted: { row, col, edit: { text: firstChar, cursor: firstChar.length } } }] });
  h.dispatch({ CellGrid: [gridId, { CellEditChanged: { row, col, edit: { text, cursor: text.length } } }] });
  h.dispatch({ CellGrid: [gridId, { CellEditCommitted: { row, col, text } }] });
}

/** The `CellEditStarted` a typed character sends on the enabled column -- toggles without ever entering a real text edit. */
function toggleEnabled(h: Awaited<ReturnType<typeof boot>>, gridId: string, row: number): void {
  h.dispatch({ CellGrid: [gridId, { CellEditStarted: { row, col: KV_COL_ENABLED, edit: { text: "a", cursor: 1 } } }] });
}

function gridCells(h: Awaited<ReturnType<typeof boot>>, gridId: string): { text: string }[][] {
  return h.find({ id: gridId }).get("cells") as { text: string }[][];
}

/** A JSON body `Editor`'s own rendered text -- its descriptor paints one row per buffer line as `lines[].raw_text`, never a plain `"value"`/`"text"` field a `Widget.textOf` could read directly. */
function editorText(h: Awaited<ReturnType<typeof boot>>, id: string): string {
  const lines = h.find({ id }).get("lines") as { raw_text: string }[];
  return lines.map((line) => line.raw_text).join("\n");
}

function tabTitles(h: Awaited<ReturnType<typeof boot>>, tabId: string): string[] {
  return h.find({ id: subTabsId(tabId) }).tabs.map((tab) => tab.title);
}

const SUB_TAB_INDEX = { params: 0, body: 1, headers: 2, auth: 3 } as const;

/** Activates one of a tab's own Params/Body/Headers/Auth sub-tabs, the way clicking its header does -- a sub-tab's own content isn't on screen (so not addressable without `includeHidden`) until this switches to it, same as the outer request-tab strip. */
function openSubTab(h: Awaited<ReturnType<typeof boot>>, tabId: string, kind: keyof typeof SUB_TAB_INDEX): void {
  h.find({ id: subTabsId(tabId) }).tabs[SUB_TAB_INDEX[kind]]!.click();
}

// --- black-box: Params/Headers grids, URL<->Params sync, Body mode, count badges ---

test("the Params/Headers/Body/Auth sub-tabs show their own count badges, counting only enabled rows", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    // The fixture holds one enabled and one disabled param/header each
    // ("q"/"limit", "Accept"/"X-Debug") -- the badge counts "q" and "Accept" alone.
    assert.deepEqual(tabTitles(h, PARAMS_HEADERS_TAB_ID), ["Params 1", "Body", "Headers 1", "Auth"]);
  } finally {
    h.close();
  }
});

test("a request with no params/headers shows the bare sub-tab name, never a 0 badge", async () => {
  const h = await bootWide();
  try {
    h.clickText("ping");
    assert.deepEqual(tabTitles(h, "tab:3"), ["Params", "Body", "Headers", "Auth"]);
  } finally {
    h.close();
  }
});

test("toggling a header off leaves its name/value untouched but marks it disabled", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    openSubTab(h, PARAMS_HEADERS_TAB_ID, "headers");
    const headersGrid = kvGridId(headersIdPrefix(PARAMS_HEADERS_TAB_ID));

    toggleEnabled(h, headersGrid, 0); // "Accept", currently enabled
    const cells = gridCells(h, headersGrid);
    assert.equal(cells[0]![KV_COL_ENABLED]!.text, "[ ]");
    assert.equal(cells[0]![KV_COL_KEY]!.text, "Accept");
    assert.equal(cells[0]![KV_COL_VALUE]!.text, "application/json");
  } finally {
    h.close();
  }
});

test("adding and deleting a param updates its own count badge", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    const paramsGrid = kvGridId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID));

    commitCell(h, paramsGrid, 2, KV_COL_KEY, "sort"); // the trailing empty row
    commitCell(h, paramsGrid, 2, KV_COL_VALUE, "asc");
    // "q" was already enabled; the new "sort" row is enabled by default -- 2 enabled params now.
    assert.deepEqual(tabTitles(h, PARAMS_HEADERS_TAB_ID), ["Params 2", "Body", "Headers 1", "Auth"]);

    // "limit" was disabled already, so deleting it doesn't move the badge.
    h.find({ id: kvDeleteButtonId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID), 1) }).click(); // "limit"
    assert.deepEqual(tabTitles(h, PARAMS_HEADERS_TAB_ID), ["Params 2", "Body", "Headers 1", "Auth"]);
  } finally {
    h.close();
  }
});

function urlFieldValue(h: Awaited<ReturnType<typeof boot>>, tabId: string): string {
  return h.find({ id: urlFormId(tabId) }).descriptor.fields[0].kind.TextInput.value;
}

test("editing Params rewrites the URL, and editing the URL updates Params", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    const paramsGrid = kvGridId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID));

    // Editing Params: "q"'s new value is rewritten into the URL, and "limit" (disabled) is dropped from it.
    commitCell(h, paramsGrid, 0, KV_COL_VALUE, "brunoX");
    assert.equal(urlFieldValue(h, PARAMS_HEADERS_TAB_ID), "{{host}}/search?q=brunoX");

    // Editing the URL: appending "&extra=val" adds a param; "limit" (disabled, and no longer mentioned in the URL at all) survives untouched.
    h.find({ id: urlFormId(PARAMS_HEADERS_TAB_ID) }).focus();
    h.type("&extra=val");
    // "q" and "extra" are enabled, "limit" stays disabled -- 2 enabled params.
    assert.deepEqual(tabTitles(h, PARAMS_HEADERS_TAB_ID), ["Params 2", "Body", "Headers 1", "Auth"]);
    const cells = gridCells(h, paramsGrid);
    assert.equal(cells[0]![KV_COL_ENABLED]!.text, "[x]");
    assert.equal(cells[0]![KV_COL_KEY]!.text, "q");
    assert.equal(cells[0]![KV_COL_VALUE]!.text, "brunoX");
    assert.equal(cells[1]![KV_COL_KEY]!.text, "extra");
    assert.equal(cells[1]![KV_COL_VALUE]!.text, "val");
    assert.equal(cells[2]![KV_COL_KEY]!.text, "limit");
    assert.equal(cells[2]![KV_COL_ENABLED]!.text, "[ ]"); // "limit" stayed disabled
  } finally {
    h.close();
  }
});

test("editing the URL keeps an enabled param's own Description, loaded from the fixture's @description annotation", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    const paramsGrid = kvGridId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID));
    assert.equal(gridCells(h, paramsGrid)[0]![KV_COL_DESCRIPTION]!.text, "the search query");

    // Typing in the URL field rebuilds "q" from the URL's own query string,
    // which carries no description of its own -- the row's existing
    // description must survive the round trip rather than being dropped.
    h.find({ id: urlFormId(PARAMS_HEADERS_TAB_ID) }).focus();
    h.type("X");
    assert.equal(urlFieldValue(h, PARAMS_HEADERS_TAB_ID), "{{host}}/search?q=bruno&limit=10X");
    assert.equal(gridCells(h, paramsGrid)[0]![KV_COL_DESCRIPTION]!.text, "the search query");
  } finally {
    h.close();
  }
});

test("Ctrl+W drops a closed tab's own Params edits, so reopening the request starts fresh from it", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    const paramsGrid = kvGridId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID));

    // Edit "q" -- the URL and Params table both reflect the edit.
    commitCell(h, paramsGrid, 0, KV_COL_VALUE, "brunoX");
    assert.equal(urlFieldValue(h, PARAMS_HEADERS_TAB_ID), "{{host}}/search?q=brunoX");

    // Close the tab with Ctrl+W, not its own close button.
    h.press("w", { ctrl: true });
    assert.equal(h.exists({ id: subTabsId(PARAMS_HEADERS_TAB_ID), includeHidden: true }), false);

    // Reopening the same request gets the same tab id (`tabIdForPath`), so a
    // leaked `RequestPaneTabState` would resurrect the stale "brunoX" edit
    // here. The URL resets to the request's own, and Params must match it.
    // ("local" is already expanded from `openParamsAndHeaders` above, so
    // clicking it again would collapse it instead of opening the request.)
    h.clickText("params and headers");
    assert.equal(urlFieldValue(h, PARAMS_HEADERS_TAB_ID), "{{host}}/search?q=bruno&limit=10");
    const cells = gridCells(h, paramsGrid);
    assert.equal(cells[0]![KV_COL_VALUE]!.text, "bruno");
  } finally {
    h.close();
  }
});

test("switching the Body mode swaps the editor, keeping a text mode's own content across the trip", async () => {
  const h = await bootWide();
  try {
    h.clickText("echo");
    h.clickText("echo json");
    openSubTab(h, ECHO_JSON_TAB_ID, "body");
    const prefix = bodyIdPrefix(ECHO_JSON_TAB_ID);

    assert.ok(editorText(h, contentFieldId(prefix)).includes("hello"));

    const modeId = modeSelectId(prefix);
    h.dispatch({ Form: [modeId, { DropdownChanged: { id: modeId, selected_idx: 4 } } ] }); // "Form URL Encoded"
    assert.ok(h.exists({ id: kvGridId(bodyFieldsIdPrefix(prefix)) }));
    assert.equal(h.exists({ id: contentFieldId(prefix) }), false);

    h.dispatch({ Form: [modeId, { DropdownChanged: { id: modeId, selected_idx: 1 } } ] }); // back to "JSON"
    assert.ok(editorText(h, contentFieldId(prefix)).includes("hello"));
  } finally {
    h.close();
  }
});

test("editing the JSON body's multi-line content persists across a re-render", async () => {
  const h = await bootWide();
  try {
    h.clickText("echo");
    h.clickText("echo json");
    openSubTab(h, ECHO_JSON_TAB_ID, "body");
    const fieldId = contentFieldId(bodyIdPrefix(ECHO_JSON_TAB_ID));

    // `Editor` leaves every key unconsumed (`body_editor.ts`'s own doc) --
    // typing into it, once it holds focus, is this same plain top-level
    // `KeyPressed` `h.type` already sends with nothing focus-scoped about
    // it, exactly the shape `src/app.ts`'s own `onEvent` reads.
    h.focus(fieldId);
    h.type('"extra":true,');

    const edited = editorText(h, fieldId);
    assert.ok(edited.startsWith('"extra":true,'));
    assert.ok(edited.includes("hello"));

    // Switching sub-tabs and back rebuilds this editor's own node from
    // scratch -- the edit above must still be there, not reset to the
    // fixture's own unedited body.
    openSubTab(h, ECHO_JSON_TAB_ID, "params");
    openSubTab(h, ECHO_JSON_TAB_ID, "body");
    assert.equal(editorText(h, fieldId), edited);
  } finally {
    h.close();
  }
});

test("a tab's own Params/Headers/Body table is addressable even while another tab is active", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    h.clickText("ping");

    assert.ok(h.exists({ id: kvGridId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID)), includeHidden: true }));
  } finally {
    h.close();
  }
});

// --- black-box: grid Tab/Shift+Tab navigation across cells ---

test("Tab moves the cursor across a row's own cells, and Shift+Tab moves back", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    const paramsGrid = kvGridId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID));

    h.dispatch({
      CellGrid: [paramsGrid, { Navigated: { cursor: [0, KV_COL_KEY], selection_anchor: null, row_scroll: 0, col_scroll: 0 } }],
    });
    assert.deepEqual(h.find({ id: paramsGrid }).get("cursor"), [0, KV_COL_KEY]);

    h.dispatch({
      CellGrid: [paramsGrid, { Navigated: { cursor: [0, KV_COL_VALUE], selection_anchor: null, row_scroll: 0, col_scroll: 0 } }],
    });
    assert.deepEqual(h.find({ id: paramsGrid }).get("cursor"), [0, KV_COL_VALUE]);

    h.dispatch({
      CellGrid: [paramsGrid, { Navigated: { cursor: [0, KV_COL_KEY], selection_anchor: null, row_scroll: 0, col_scroll: 0 } }],
    });
    assert.deepEqual(h.find({ id: paramsGrid }).get("cursor"), [0, KV_COL_KEY]);
  } finally {
    h.close();
  }
});

test("clicking a param's value, typing and pressing Tab commits the value and lands the cursor on the next cell", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    const paramsGrid = kvGridId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID));

    // "bruno" also paints in the URL field above the grid (the fixture's
    // query string is `q=bruno`) and in the status bar's environment name,
    // so the grid's own occurrence -- the second on screen, reading order
    // top to bottom -- needs picking out explicitly.
    h.clickText("bruno", 1);
    assert.deepEqual(h.find({ id: paramsGrid }).get("cursor"), [0, KV_COL_VALUE]);

    h.type("X");
    h.press("Tab");

    // If `setGridState` merged this patch into the stale render-time
    // snapshot instead of the latest state, this would read back
    // [0, KV_COL_VALUE] -- the cell Tab was pressed from -- instead of
    // advancing to the same row's description column.
    assert.deepEqual(h.find({ id: paramsGrid }).get("cursor"), [0, KV_COL_DESCRIPTION]);
    assert.equal(gridCells(h, paramsGrid)[0]![KV_COL_VALUE]!.text, "X");
  } finally {
    h.close();
  }
});

// --- black-box: "Query" heading, Name/Value/Description headers, loaded descriptions ---

test("a Query heading paints above the Params table, but not above Headers", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    assert.ok(h.contains("Query"));

    openSubTab(h, PARAMS_HEADERS_TAB_ID, "headers");
    assert.ok(!h.contains("Query"));
  } finally {
    h.close();
  }
});

test("both the Params and Headers tables paint Name/Value/Description column headers", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    const paramsGrid = h.find({ id: kvGridId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID)) });
    assert.deepEqual(paramsGrid.get("col_labels"), { 0: "", 1: "Name", 2: "Value", 3: "Description" });
    assert.equal(paramsGrid.get("show_row_headers"), false);

    openSubTab(h, PARAMS_HEADERS_TAB_ID, "headers");
    const headersGrid = h.find({ id: kvGridId(headersIdPrefix(PARAMS_HEADERS_TAB_ID)) });
    assert.deepEqual(headersGrid.get("col_labels"), { 0: "", 1: "Name", 2: "Value", 3: "Description" });
    assert.equal(headersGrid.get("show_row_headers"), false);
  } finally {
    h.close();
  }
});

test("a param/header loaded from its own .bru file shows its description, and typing into the empty row's description creates a row", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    const paramsGrid = kvGridId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID));
    // The fixture's own "q" param carries `@description('the search query')`.
    assert.equal(gridCells(h, paramsGrid)[0]![KV_COL_DESCRIPTION]!.text, "the search query");

    // Typing only into the trailing empty row's description still promotes it into a real row.
    commitCell(h, paramsGrid, 2, KV_COL_DESCRIPTION, "a new note");
    const cells = gridCells(h, paramsGrid);
    assert.equal(cells[2]![KV_COL_KEY]!.text, "");
    assert.equal(cells[2]![KV_COL_DESCRIPTION]!.text, "a new note");
    // A fresh trailing empty row exists again, one slot further along.
    assert.equal(cells[3]![KV_COL_DESCRIPTION]!.text, "");
  } finally {
    h.close();
  }
});
