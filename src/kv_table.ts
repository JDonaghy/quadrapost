/**
 * An editable key/value table: Params, Headers and (for the form-url-encoded
 * body mode) `body_editor.ts`'s own fields, all the same shape. Bruno paints
 * these as a literal grid -- an enabled checkbox, key and value side by
 * side as one column each. `@quadraui/node/app` has no widget for that: a
 * `Form` lays its fields out one per line (confirmed against a running
 * harness -- `ToggleField`/`TextInputField` never share a line no matter
 * what `labelPosition` is given), and `Table`/`DataTable` paints only
 * read-only `StyledText` cells, never an editable control inside one (see
 * `wire.d.ts`'s own `DataRow` -- `cells: StyledText[]`, nothing else). The
 * wire protocol does define an editable `CellGrid` widget (`CellGridEvent`'s
 * `CellEditRequested`/`Started`/`Changed`/`Committed`/`Cancelled`), but
 * `@quadraui/node/app` and `@quadraui/node/testing` expose no builder or
 * test-harness support for it at all. Reported upstream; see this issue's
 * closing notes.
 *
 * So every row here is one `Form` field triple (`ToggleField`/
 * `TextInputField`/`TextInputField`, each with its column name as a visible
 * `Left` label) stacked vertically rather than painted side by side, and
 * every row of every table lives in the *same* `Form` -- the only way
 * `Tab`/`Shift+Tab` actually walks every cell in the table: confirmed
 * against a running harness that `Form`'s own field-to-field `Tab` cycling
 * never crosses into a sibling `Form`/`Checkbox`/`Button`, so splitting the
 * rows across one `Form` per row (closer to Bruno's own per-row grouping)
 * would strand `Tab` at each row's own boundary instead of reaching the
 * next one.
 *
 * A trailing always-present empty row is this table's own "new row"
 * affordance: typing into its key or value promotes it into a real row and
 * a fresh empty one takes its place, the same pattern a spreadsheet's own
 * trailing blank row follows. Deleting a row is its own `Button`, one per
 * real row (never the trailing one), painted in a column alongside the
 * `Form` rather than inline in it -- `Form`'s own field kinds have no
 * `Button` kind exposed at this layer (`wire.d.ts`'s own `ControlWidth` doc
 * lists one at the wire level, but `app/nodes.d.ts` builds no
 * `ButtonField`), so a standalone {@link Button} leaf is this table's
 * nearest honest stand-in; each is given a fixed three-line height so it
 * paints roughly level with its own row's middle line.
 */
import { Button, Column, Form, Row, ToggleField, TextInputField } from "@quadraui/node/app";
import type { Node } from "@quadraui/node/app";
import type { KeyValuePair } from "./model.ts";

/** One TUI row's height in portable pixels -- see `app.ts`'s own `STATUS_BAR_HEIGHT` for the same constant. */
const FIELD_HEIGHT_PX = 16;
/** A kv row is three stacked fields (enabled/key/value); a delete button spans all three so it paints level with its own row. */
const ROW_HEIGHT_PX = FIELD_HEIGHT_PX * 3;

const EMPTY_ROW: KeyValuePair = { name: "", value: "", enabled: true };

export function kvFormId(idPrefix: string): string {
  return `${idPrefix}:form`;
}

export function kvEnabledFieldId(idPrefix: string, index: number): string {
  return `${idPrefix}:enabled:${index}`;
}

export function kvKeyFieldId(idPrefix: string, index: number): string {
  return `${idPrefix}:key:${index}`;
}

export function kvValueFieldId(idPrefix: string, index: number): string {
  return `${idPrefix}:value:${index}`;
}

export function kvDeleteButtonId(idPrefix: string, index: number): string {
  return `${idPrefix}:delete:${index}`;
}

export interface KvTableOptions {
  /** Scopes every field/button id this table builds -- callers give each table (Params, Headers, a body's form-url-encoded fields) its own, so the same tab can hold more than one without an id collision. */
  idPrefix: string;
  /** The full replacement row list, after any one row's edit, add (typing into the trailing empty row) or delete. */
  onChange(rows: KeyValuePair[]): void;
}

function replaceRow(rows: readonly KeyValuePair[], index: number, row: KeyValuePair): KeyValuePair[] {
  if (index < rows.length) {
    return rows.map((existing, i) => (i === index ? row : existing));
  }
  // `index === rows.length`: the trailing empty row -- promote it into a real row only once it holds something.
  if (row.name === "" && row.value === "") {
    return [...rows];
  }
  return [...rows, row];
}

function deleteRowAt(rows: readonly KeyValuePair[], index: number): KeyValuePair[] {
  return rows.filter((_, i) => i !== index);
}

/**
 * Builds one editable key/value table: `rows` plus a trailing empty row,
 * as a single `Form` (see this module's own doc for why), with one delete
 * `Button` per real row alongside it.
 */
export function renderKvTable(rows: readonly KeyValuePair[], options: KvTableOptions): Node {
  const allRows = [...rows, EMPTY_ROW];
  const fields = allRows.flatMap((row, index) => [
    ToggleField("Enabled", row.enabled, {
      id: kvEnabledFieldId(options.idPrefix, index),
      labelPosition: "Left",
      onChange: (value) => options.onChange(replaceRow(rows, index, { ...row, enabled: value })),
    }),
    TextInputField("Key", row.name, {
      id: kvKeyFieldId(options.idPrefix, index),
      labelPosition: "Left",
      placeholder: "key",
      onChange: (value) => options.onChange(replaceRow(rows, index, { ...row, name: value })),
    }),
    TextInputField("Value", row.value, {
      id: kvValueFieldId(options.idPrefix, index),
      labelPosition: "Left",
      placeholder: "value",
      onChange: (value) => options.onChange(replaceRow(rows, index, { ...row, value })),
    }),
  ]);
  const form = Form(fields, { id: kvFormId(options.idPrefix), size: "1fr" });

  if (rows.length === 0) {
    return form;
  }
  const deleteButtons = Column(
    rows.map((row, index) =>
      // `Widget.click()` (`@quadraui/node/testing`) clicks a button by
      // finding its own label text on the rendered frame, not by its id's
      // own painted position (confirmed against a running harness) -- so
      // every row's delete button needs a label distinct from its
      // siblings', not just a distinct id, or the first "Delete" on
      // screen is the one that is ever actually clicked.
      Button(row.name === "" ? "Delete" : `Delete ${row.name}`, {
        id: kvDeleteButtonId(options.idPrefix, index),
        size: ROW_HEIGHT_PX,
        onClick: () => options.onChange(deleteRowAt(rows, index)),
      }),
    ),
    { size: "content" },
  );
  return Row([form, deleteButtons]);
}
