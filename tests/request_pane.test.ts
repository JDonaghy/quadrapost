import { test } from "node:test";
import assert from "node:assert/strict";
import { boot } from "./harness.ts";
import { bodyIdPrefix, headersIdPrefix, paramsIdPrefix, subTabsId } from "../src/request_pane.ts";
import { modeSelectId, contentFieldId, bodyFieldsIdPrefix } from "../src/body_editor.ts";
import { kvDeleteButtonId, kvEnabledFieldId, kvFormId, kvKeyFieldId, kvValueFieldId } from "../src/kv_table.ts";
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

function toggle(h: Awaited<ReturnType<typeof boot>>, id: string, value: boolean): void {
  h.dispatch({ Form: [id, { ToggleChanged: { id, value } }] });
}

function setText(h: Awaited<ReturnType<typeof boot>>, id: string, value: string): void {
  h.dispatch({ Form: [id, { TextInputChanged: { id, value } }] });
}

function tabTitles(h: Awaited<ReturnType<typeof boot>>, tabId: string): string[] {
  return h.find({ id: subTabsId(tabId) }).tabs.map((tab) => tab.title);
}

const SUB_TAB_INDEX = { params: 0, body: 1, headers: 2, auth: 3 } as const;

/** Activates one of a tab's own Params/Body/Headers/Auth sub-tabs, the way clicking its header does -- a sub-tab's own content isn't on screen (so not addressable without `includeHidden`) until this switches to it, same as the outer request-tab strip. */
function openSubTab(h: Awaited<ReturnType<typeof boot>>, tabId: string, kind: keyof typeof SUB_TAB_INDEX): void {
  h.find({ id: subTabsId(tabId) }).tabs[SUB_TAB_INDEX[kind]]!.click();
}

// --- black-box: Params/Headers tables, URL<->Params sync, Body mode, count badges ---

test("the Params/Headers/Body/Auth sub-tabs show their own count badges", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    assert.deepEqual(tabTitles(h, PARAMS_HEADERS_TAB_ID), ["Params 2", "Body", "Headers 2", "Auth"]);
  } finally {
    h.close();
  }
});

test("toggling a header off leaves its name/value untouched but marks it disabled", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    openSubTab(h, PARAMS_HEADERS_TAB_ID, "headers");
    const headersPrefix = headersIdPrefix(PARAMS_HEADERS_TAB_ID);

    toggle(h, kvEnabledFieldId(headersPrefix, 0), false); // "Accept", currently enabled
    const fields = h.find({ id: kvFormId(headersPrefix) }).descriptor.fields;
    assert.deepEqual(fields[0].kind, { Toggle: { value: false } });
    assert.equal(fields[1].kind.TextInput.value, "Accept");
    assert.equal(fields[2].kind.TextInput.value, "application/json");
  } finally {
    h.close();
  }
});

test("adding and deleting a param updates its own count badge", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    const paramsPrefix = paramsIdPrefix(PARAMS_HEADERS_TAB_ID);

    setText(h, kvKeyFieldId(paramsPrefix, 2), "sort"); // the trailing empty row
    setText(h, kvValueFieldId(paramsPrefix, 2), "asc");
    assert.deepEqual(tabTitles(h, PARAMS_HEADERS_TAB_ID), ["Params 3", "Body", "Headers 2", "Auth"]);

    h.find({ id: kvDeleteButtonId(paramsPrefix, 1) }).click(); // "limit"
    assert.deepEqual(tabTitles(h, PARAMS_HEADERS_TAB_ID), ["Params 2", "Body", "Headers 2", "Auth"]);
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
    const paramsPrefix = paramsIdPrefix(PARAMS_HEADERS_TAB_ID);

    // Editing Params: "q"'s new value is rewritten into the URL, and "limit" (disabled) is dropped from it.
    setText(h, kvValueFieldId(paramsPrefix, 0), "brunoX");
    assert.equal(urlFieldValue(h, PARAMS_HEADERS_TAB_ID), "{{host}}/search?q=brunoX");

    // Editing the URL: appending "&extra=val" adds a param; "limit" (disabled, and no longer mentioned in the URL at all) survives untouched.
    h.find({ id: urlFormId(PARAMS_HEADERS_TAB_ID) }).focus();
    h.type("&extra=val");
    assert.deepEqual(tabTitles(h, PARAMS_HEADERS_TAB_ID), ["Params 3", "Body", "Headers 2", "Auth"]);
    const fields = h.find({ id: kvFormId(paramsPrefix) }).descriptor.fields;
    assert.deepEqual(fields[0].kind, { Toggle: { value: true } });
    assert.equal(fields[1].kind.TextInput.value, "q");
    assert.equal(fields[2].kind.TextInput.value, "brunoX");
    assert.equal(fields[4].kind.TextInput.value, "extra");
    assert.equal(fields[5].kind.TextInput.value, "val");
    assert.equal(fields[7].kind.TextInput.value, "limit");
    assert.deepEqual(fields[6].kind, { Toggle: { value: false } }); // "limit" stayed disabled
  } finally {
    h.close();
  }
});

test("Ctrl+W drops a closed tab's own Params edits, so reopening the request starts fresh from it", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    const paramsPrefix = paramsIdPrefix(PARAMS_HEADERS_TAB_ID);

    // Edit "q" -- the URL and Params table both reflect the edit.
    setText(h, kvValueFieldId(paramsPrefix, 0), "brunoX");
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
    const fields = h.find({ id: kvFormId(paramsPrefix) }).descriptor.fields;
    assert.equal(fields[2].kind.TextInput.value, "bruno");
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

    assert.ok(h.find({ id: contentFieldId(prefix) }).textOf("value").includes("hello"));

    const modeId = modeSelectId(prefix);
    h.dispatch({ Form: [modeId, { DropdownChanged: { id: modeId, selected_idx: 4 } } ] }); // "Form URL Encoded"
    assert.ok(h.exists({ id: kvFormId(bodyFieldsIdPrefix(prefix)) }));
    assert.equal(h.exists({ id: contentFieldId(prefix) }), false);

    h.dispatch({ Form: [modeId, { DropdownChanged: { id: modeId, selected_idx: 1 } } ] }); // back to "JSON"
    assert.ok(h.find({ id: contentFieldId(prefix) }).textOf("value").includes("hello"));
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

    const next = '{\n  "hello": "bruno",\n  "extra": true\n}';
    h.dispatch({ Form: [fieldId, { TextInputChanged: { id: fieldId, value: next } } ] });

    assert.equal(h.find({ id: fieldId }).get("value"), next);
  } finally {
    h.close();
  }
});

test("a tab's own Params/Headers/Body table is addressable even while another tab is active", async () => {
  const h = await bootWide();
  try {
    openParamsAndHeaders(h);
    h.clickText("ping");

    assert.ok(h.exists({ id: kvFormId(paramsIdPrefix(PARAMS_HEADERS_TAB_ID)), includeHidden: true }));
  } finally {
    h.close();
  }
});
