/**
 * An editable key/value table: Params, Headers and (for the form-url-encoded
 * body mode) `body_editor.ts`'s own fields, all the same shape. Bruno paints
 * these as a literal grid -- an enabled checkbox, key and value side by side
 * as one column each -- and `@quadraui/node/app`'s `CellGrid` is the real
 * widget for exactly that: a spreadsheet of cells with Tab/Shift+Tab
 * navigation and inline single-line edits built into the engine itself.
 *
 * `CellGrid`'s own cursor, selection, scroll and in-progress edit are *app*
 * state -- the widget reports what a navigate/edit gesture did through its
 * `onNavigate`/`onEdit*` callbacks, and the app must echo the latest values
 * straight back through `cursor`/`selectionAnchor`/`rowScroll`/`colScroll`/
 * `editing` on every render or the grid snaps back to wherever it was
 * (`app/nodes.d.ts`'s own doc on `CellGrid`). That round-tripped state is
 * {@link KvGridState}, kept by whichever caller owns this table's own tab
 * state (`request_pane.ts`), one instance per table so two tables on screen
 * at once (Params and Headers, say) never share a cursor.
 *
 * Column 0 is the enabled flag. `CellGrid`'s own `Cell` is plain styled
 * text -- there is no checkbox cell kind -- so it paints as `"[x]"`/`"[ ]"`,
 * the nearest honest text encoding available; `CellGrid` having no
 * checkbox/toggle cell kind, which Bruno's Params/Headers tables use, is a
 * quadraui gap. Toggling it never goes through a real inline text edit:
 * `CellEditStarted` -- which 0.13's engine fires only on a typed character,
 * not F2 (`CellEditRequested`, unhandled by this grid) or Enter with no
 * edit active (just moves the cursor) -- flips the row's `enabled` flag
 * instead, and the app never echoes back an `editing` state for that
 * column, so the grid never actually shows an edit box there. A mouse
 * click only navigates onto the cell, so there is no way to toggle it
 * without a keyboard at all; Bruno toggles its checkbox on click, so this
 * is a second quadraui gap (`CellGrid` has no per-cell click/activate
 * event distinct from navigating into the cell).
 *
 * A trailing always-present empty row is this table's own "new row"
 * affordance, same as before `CellGrid`: committing non-empty text into its
 * key or value promotes it into a real row and a fresh empty one takes its
 * place. Deleting a row is still its own `Button`, one per real row (never
 * the trailing one) -- `CellGrid`'s own event set has no per-cell "activate"
 * distinct from navigating into it, so a row action needs a widget outside
 * the grid regardless; a standalone {@link Button} column alongside it,
 * each row's own height, is the nearest honest one.
 */
import { Button, CellGrid, Column, Row } from "@quadraui/node/app";
import type { CellPos, Node } from "@quadraui/node/app";
import type { CellEditState } from "@quadraui/node/wire";
import type { KeyValuePair } from "./model.ts";

/** One TUI row's height in portable pixels -- see `app.ts`'s own `STATUS_BAR_HEIGHT` for the same constant. A delete `Button` gets exactly one of these so it paints level with its own grid row. */
const ROW_HEIGHT_PX = 16;

const EMPTY_ROW: KeyValuePair = { name: "", value: "", enabled: true };

/** This table's three columns, in sheet order. */
export const KV_COL_ENABLED = 0;
export const KV_COL_KEY = 1;
export const KV_COL_VALUE = 2;

export function kvGridId(idPrefix: string): string {
  return `${idPrefix}:grid`;
}

export function kvDeleteButtonId(idPrefix: string, index: number): string {
  return `${idPrefix}:delete:${index}`;
}

/**
 * `CellGrid`'s own round-tripped navigation/edit state for one table --
 * the cursor, selection, scroll and in-progress edit the engine reported
 * last, echoed straight back on this table's next render. One of these
 * belongs to each table a caller renders (see this module's own doc).
 */
export interface KvGridState {
  cursor: CellPos;
  selectionAnchor: CellPos | null;
  rowScroll: number;
  colScroll: number;
  editing: CellEditState | null;
}

/** A fresh `KvGridState` -- cursor at the first cell, nothing selected or being edited. */
export function createKvGridState(): KvGridState {
  return { cursor: [0, 0], selectionAnchor: null, rowScroll: 0, colScroll: 0, editing: null };
}

export interface KvTableOptions {
  /** Scopes every grid/button id this table builds -- callers give each table (Params, Headers, a body's form-url-encoded fields) its own, so the same tab can hold more than one without an id collision. */
  idPrefix: string;
  gridState: KvGridState;
  onGridStateChange(next: KvGridState): void;
  /** The full replacement row list, after any one row's edit, add (committing text into the trailing empty row) or delete. */
  onChange(rows: KeyValuePair[]): void;
  /**
   * Escape while a cell is mid-edit: `CellEditCancelled` fires `onEditCancel`
   * below, claimed entirely by the grid -- the raw key never reaches
   * `app.ts`'s own global `onEvent`, unlike a `Form` field's Escape (see
   * that module's own doc). Reverting the edit alone leaves the cursor on
   * the same cell, so the very next character typed would start a fresh
   * edit right there (`CellEditStarted` fires on any typed character);
   * Bruno's own "Escape blurs the field, text intact" needs the grid to
   * give up keyboard focus too, which only the caller holding the `App`
   * instance can do. Optional so `body_editor.ts`'s own form-url-encoded
   * table -- out of this behaviour's scope today -- needn't supply it.
   */
  onBlurRequested?: () => void;
}

function rowAt(rows: readonly KeyValuePair[], index: number): KeyValuePair {
  return rows[index] ?? EMPTY_ROW;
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

function enabledCellText(enabled: boolean): string {
  return enabled ? "[x]" : "[ ]";
}

/**
 * Builds one editable key/value table: a `CellGrid` of `rows` plus a
 * trailing empty row (enabled/key/value columns), with one delete `Button`
 * per real row alongside it.
 */
export function renderKvTable(rows: readonly KeyValuePair[], options: KvTableOptions): Node {
  const allRows = [...rows, EMPTY_ROW];
  const cells = allRows.map((row) => [enabledCellText(row.enabled), row.name, row.value]);

  // A single key press during an edit can make the engine dispatch two
  // events back to back -- `Navigated` then `CellEditCommitted` -- with no
  // render between them (`handle_key_editing`'s `commit_and` in
  // `cell_grid.rs`, dispatched straight through `engine.rs`). Both events
  // reach the callbacks built by *this* render, so merging each patch into
  // the render-time `options.gridState` would let the second event's patch
  // stomp the first event's write with stale data. `current` tracks the
  // latest state across both calls instead.
  let current = options.gridState;
  const setGridState = (patch: Partial<KvGridState>): void => {
    current = { ...current, ...patch };
    options.onGridStateChange(current);
  };

  const grid = CellGrid(cells, {
    id: kvGridId(options.idPrefix),
    rowCount: allRows.length,
    colCount: 3,
    colWidths: { [KV_COL_ENABLED]: 5 },
    columnSeparators: true,
    cursor: current.cursor,
    selectionAnchor: current.selectionAnchor,
    rowScroll: current.rowScroll,
    colScroll: current.colScroll,
    editing: current.editing,
    size: "1fr",
    onNavigate: (cursor, selectionAnchor, rowScroll, colScroll) =>
      setGridState({ cursor, selectionAnchor, rowScroll, colScroll }),
    onEditStart: (row, col, edit) => {
      if (col === KV_COL_ENABLED) {
        // Never actually enters edit mode -- see this module's own doc.
        options.onChange(replaceRow(rows, row, { ...rowAt(rows, row), enabled: !rowAt(rows, row).enabled }));
        setGridState({ cursor: [row, col], editing: null });
        return;
      }
      setGridState({ cursor: [row, col], editing: edit });
    },
    onEditChange: (row, col, edit) => {
      if (col === KV_COL_ENABLED) {
        return;
      }
      setGridState({ editing: edit });
    },
    onEditCommit: (row, col, text) => {
      if (col === KV_COL_KEY) {
        options.onChange(replaceRow(rows, row, { ...rowAt(rows, row), name: text }));
      } else if (col === KV_COL_VALUE) {
        options.onChange(replaceRow(rows, row, { ...rowAt(rows, row), value: text }));
      }
      setGridState({ editing: null });
    },
    onEditCancel: () => {
      setGridState({ editing: null });
      options.onBlurRequested?.();
    },
  });

  if (rows.length === 0) {
    return grid;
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
  return Row([grid, deleteButtons]);
}
