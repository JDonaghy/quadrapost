import { test } from "node:test";
import assert from "node:assert/strict";
import { App } from "@quadraui/node/app";
import { harness } from "@quadraui/node/testing";
import type { Harness } from "@quadraui/node/testing";
import { kvDeleteButtonId, kvEnabledFieldId, kvFormId, kvKeyFieldId, kvValueFieldId, renderKvTable } from "../src/kv_table.ts";
import type { KeyValuePair } from "../src/model.ts";

const PREFIX = "tbl";

/** Boots a standalone harness around one `renderKvTable`, backed by a plain mutable array -- the same closure-over-local-state shape `src/app.ts` itself uses, just without the rest of the app around it. */
function boot(initialRows: KeyValuePair[]): { h: Harness; rows: () => KeyValuePair[] } {
  let rows = initialRows;
  const app = new App(80, 24, {
    view: () => renderKvTable(rows, { idPrefix: PREFIX, onChange: (next) => { rows = next; } }),
    onEvent: () => {},
  });
  return { h: harness(app), rows: () => rows };
}

function toggle(h: Harness, id: string, value: boolean): void {
  h.dispatch({ Form: [id, { ToggleChanged: { id, value } }] });
}

function setText(h: Harness, id: string, value: string): void {
  h.dispatch({ Form: [id, { TextInputChanged: { id, value } }] });
}

test("typing into the trailing empty row's key promotes it into a real row", () => {
  const { h, rows } = boot([]);
  try {
    setText(h, kvKeyFieldId(PREFIX, 0), "foo");
    assert.deepEqual(rows(), [{ name: "foo", value: "", enabled: true }]);

    // A fresh trailing empty row exists again, one slot further along.
    setText(h, kvValueFieldId(PREFIX, 1), "bar");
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
    setText(h, kvKeyFieldId(PREFIX, 0), "query");
    setText(h, kvValueFieldId(PREFIX, 0), "brunoo");
    assert.deepEqual(rows(), [{ name: "query", value: "brunoo", enabled: true }]);
  } finally {
    h.close();
  }
});

test("toggling a row's enabled checkbox off leaves its key/value untouched", () => {
  const { h, rows } = boot([{ name: "Accept", value: "application/json", enabled: true }]);
  try {
    toggle(h, kvEnabledFieldId(PREFIX, 0), false);
    assert.deepEqual(rows(), [{ name: "Accept", value: "application/json", enabled: false }]);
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

test("Tab moves from a row's key field to its value field, and Shift+Tab moves back", () => {
  const { h, rows } = boot([{ name: "limit", value: "10", enabled: true }]);
  try {
    h.clickText("limit");
    h.type("X");
    assert.equal(rows()[0]!.name, "limitX");

    h.press("Tab");
    h.type("Y");
    assert.equal(rows()[0]!.value, "10Y");

    h.press("Tab", { shift: true });
    h.type("Z");
    assert.equal(rows()[0]!.name, "limitXZ");
  } finally {
    h.close();
  }
});

test("every row (and the trailing empty one) lives in the same Form, by id", () => {
  const { h } = boot([{ name: "a", value: "1", enabled: true }]);
  try {
    const fields = h.find({ id: kvFormId(PREFIX) }).descriptor.fields;
    assert.equal(fields.length, 6); // 2 rows (a/1, trailing empty) * 3 fields each
  } finally {
    h.close();
  }
});
