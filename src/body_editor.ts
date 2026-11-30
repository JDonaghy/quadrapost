/**
 * The Body sub-tab: a mode selector, then whichever editor that mode needs
 * -- `@quadraui/node/app`'s `Editor` with live JSON syntax highlighting for
 * the `json` mode, a plain multi-line `TextArea` for Text/XML/SPARQL/
 * GraphQL, {@link renderKvTable} for Form URL Encoded (the same key/value
 * grid Params/Headers use), or a plain notice for No Body. `request_pane.ts`
 * owns which sub-tab is showing; this module only builds the Body one's own
 * content.
 *
 * `Editor`'s own doc (`app/nodes.d.ts`) is explicit that "the `Editor` kind
 * does not edit its buffer": its wire-level `EditorEvent` union is only
 * `Pointer`/`Scrollbar`/`Wheel` (`wire.d.ts`), with no keystroke/text-change
 * variant of its own. What it *does* do -- confirmed by quadraui-node's own
 * `tests/app_cellgrid_editor.test.ts` "leaves keys unconsumed" case -- is
 * leave every key alone: while it holds focus, each keystroke still reaches
 * `AppOptions.onEvent` as a plain top-level `KeyPressed`, exactly like a key
 * with no focused widget at all. `src/app.ts`'s own `onEvent` reads
 * `appInstance._focusedId` to notice that focus is this tab's own JSON
 * `Editor`, hands the key to {@link applyJsonEditorKey} below, and writes
 * the result's `content`/`cursorOffset` back into this tab's
 * `RequestPaneTabState` -- the same "app owns the buffer, widget just
 * paints it" round trip `CellGrid`'s own `cursor`/`editing` state already
 * follows elsewhere in this app. This module owns the buffer-editing and
 * JSON-highlighting logic; `app.ts` owns wiring it to a keystroke.
 *
 * `Editor` has no `placeholder` of its own (unlike `TextArea`), so an empty
 * JSON body just renders empty rather than showing a `"{}"` hint the way
 * this editor's Text/XML modes still do via `TextArea`.
 *
 * `Editor` is, by its own doc, a viewport the app must scroll itself:
 * `scrollTop` "defaults to 0" and "the app moves `cursor`/`scrollTop` in
 * response" to a gesture. There is no way for this module to learn how
 * many rows that viewport actually painted, though -- its wire descriptor
 * (`EditorLine[]`) is never clipped to one, and `rect` (the one field that
 * might have said so) comes back zeroed under the TUI backend this app
 * runs against by default (confirmed empirically; `nodes.d.ts`'s own doc
 * already says only GTK/Win-GUI honour it). {@link JSON_EDITOR_ASSUMED_VISIBLE_ROWS}
 * is this module's own stand-in for that missing number -- a quadraui
 * gap, not a bug here: a real Body pane taller or shorter than the guess
 * only ever means this editor scrolls a little early or late, never that
 * it edits the wrong line.
 */
import { Column, Editor, Select, Text, TextArea } from "@quadraui/node/app";
import type { EditorPos, Node } from "@quadraui/node/app";
import type { EditorStyledSpan, ScrollAxis, Style } from "@quadraui/node/wire";
import type { BodyMode, KeyValuePair, RequestBody } from "./model.ts";
import { renderKvTable } from "./kv_table.ts";
import type { KvGridState } from "./kv_table.ts";
import type { ParsedKeyPress } from "./tabs.ts";

/** The modes this editor's own selector offers, in Bruno's own dropdown order. A request already set to a mode outside this list (`multipartForm`/`file`/`sparql`/`graphql` -- every one still loadable from a real `.bru` file) keeps that mode and its own content/fields rendered below; the selector just grows one extra entry for it so nothing is silently switched away. */
const BODY_MODE_CHOICES: ReadonlyArray<{ label: string; mode: BodyMode }> = [
  { label: "No Body", mode: "none" },
  { label: "JSON", mode: "json" },
  { label: "Text", mode: "text" },
  { label: "XML", mode: "xml" },
  { label: "Form URL Encoded", mode: "formUrlEncoded" },
];

/** The body modes whose content is free text, edited in the `TextArea`. */
const CONTENT_MODES: ReadonlySet<BodyMode> = new Set(["json", "text", "xml", "sparql", "graphql"]);
/** The free-text modes that stay on the plain, unstyled `TextArea` -- every {@link CONTENT_MODES} entry except `json`, which gets the highlighted `Editor` instead. */
const PLAIN_TEXT_MODES: ReadonlySet<BodyMode> = new Set(["text", "xml", "sparql", "graphql"]);
/** The body modes whose content is a key/value row list, edited with {@link renderKvTable}. */
const FIELDS_MODES: ReadonlySet<BodyMode> = new Set(["formUrlEncoded", "multipartForm", "file"]);

function modeLabel(mode: BodyMode): string {
  const known = BODY_MODE_CHOICES.find((choice) => choice.mode === mode);
  if (known !== undefined) {
    return known.label;
  }
  switch (mode) {
    case "multipartForm":
      return "Multipart Form";
    case "file":
      return "File";
    case "graphql":
      return "GraphQL Query";
    case "sparql":
      return "SPARQL Query";
    default:
      return mode;
  }
}

export function modeSelectId(idPrefix: string): string {
  return `${idPrefix}:body-mode`;
}

export function contentFieldId(idPrefix: string): string {
  return `${idPrefix}:body-content`;
}

export function bodyFieldsIdPrefix(idPrefix: string): string {
  return `${idPrefix}:body-fields`;
}

export const BODY_NONE_TEXT = "No body for this request.";

/**
 * `body` with its mode set to `mode`. Both `content` and `fields` keep
 * riding along regardless of which one `mode` actually reads, so flipping
 * JSON -> Form URL Encoded -> JSON, say, never loses what was typed in the
 * first mode just because the middle one never looked at it; whichever one
 * `mode` newly needs defaults to empty the first time it's touched.
 */
export function setBodyMode(body: RequestBody, mode: BodyMode): RequestBody {
  const content = body.content ?? (CONTENT_MODES.has(mode) ? "" : undefined);
  const fields = body.fields ?? (FIELDS_MODES.has(mode) ? [] : undefined);
  return { mode, content, fields };
}

export interface BodyEditorCallbacks {
  fieldsGridState: KvGridState;
  /** The JSON `Editor`'s own cursor, as an absolute character offset into `body.content` -- `src/app.ts`'s own round trip of {@link applyJsonEditorKey}'s result. Ignored for every other mode. */
  jsonCursorOffset: number;
  /** The JSON `Editor`'s own `scrollTop` -- the first buffer line painted, round-tripped by `src/app.ts` the same way `jsonCursorOffset` is. Ignored for every other mode. */
  jsonScrollTop: number;
  onModeChange(mode: BodyMode): void;
  onContentChange(content: string): void;
  onFieldsChange(fields: KeyValuePair[]): void;
  onFieldsGridStateChange(next: KvGridState): void;
  /** Fires when a wheel or scrollbar gesture over the JSON `Editor` should move `jsonScrollTop` -- a {@link clampScrollTop}-ed value, ready to write straight back. */
  onScrollTopChange(scrollTop: number): void;
}

// --- JSON syntax highlighting -----------------------------------------

/** This editor's own JSON token colours -- exported so a test can assert a given span is styled as the kind of token it actually is, not just that some span is there. */
export const JSON_KEY_STYLE: Style = { fg: { r: 156, g: 220, b: 254, a: 255 }, font_scale: 1 };
export const JSON_STRING_STYLE: Style = { fg: { r: 206, g: 145, b: 120, a: 255 }, font_scale: 1 };
export const JSON_NUMBER_STYLE: Style = { fg: { r: 181, g: 206, b: 168, a: 255 }, font_scale: 1 };
export const JSON_PUNCTUATION_STYLE: Style = { fg: { r: 212, g: 212, b: 212, a: 255 }, font_scale: 1 };

const JSON_NUMBER_PATTERN = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/;
const JSON_PUNCTUATION_CHARS = "{}[]:,";

function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/**
 * `line`'s own UTF-16-index -> byte-offset table, `line.length + 1` entries
 * (one past the last code unit, for an end-of-line span) -- one running
 * total, built by code point (so a surrogate pair is measured once, as the
 * one character it encodes, not as two lone, invalid halves), rather than
 * `tokenizeJsonLine` re-measuring `line.slice(0, i)` from scratch for every
 * span it pushes.
 */
function lineByteOffsets(line: string): number[] {
  const offsets: number[] = [0];
  let total = 0;
  for (const ch of line) {
    total += byteLength(ch);
    offsets.push(total);
    if (ch.length === 2) {
      // A surrogate pair occupies two UTF-16 code units; `i`'s own index
      // into `line` (and so every `startChar`/`endChar` a span ever uses)
      // steps over both, but a span boundary never falls between them --
      // `tokenizeJsonLine` only starts/ends a span at a quote, digit or
      // `{}[]:,`, all single-unit ASCII -- so the skipped index's own
      // offset is never actually read.
      offsets.push(total);
    }
  }
  return offsets;
}

/**
 * One line's own highlight spans: a `"key":` string styled apart from an
 * ordinary string value (peeking past the closing quote, skipping
 * whitespace, for a following `:`), a number, and `{}[]:,` punctuation.
 * Byte, not character, offsets -- `EditorStyledSpan`'s own doc -- so a
 * multi-byte character earlier on the line doesn't shift every span after
 * it. A string is never treated as spanning a `\n`: this tokenizes one
 * already-split line at a time, same as a real `.bru` body ever written by
 * hand or by this editor.
 */
function tokenizeJsonLine(line: string): EditorStyledSpan[] {
  const spans: EditorStyledSpan[] = [];
  const len = line.length;
  const byteOffsets = lineByteOffsets(line);
  let i = 0;
  const pushSpan = (startChar: number, endChar: number, style: Style): void => {
    spans.push({
      start_byte: byteOffsets[startChar] ?? 0,
      end_byte: byteOffsets[endChar] ?? 0,
      style,
    });
  };
  while (i < len) {
    const ch = line[i];
    if (ch === " " || ch === "\t") {
      i++;
      continue;
    }
    if (ch === "\"") {
      const start = i;
      i++;
      while (i < len && line[i] !== "\"") {
        if (line[i] === "\\") {
          i++;
        }
        i++;
      }
      if (i < len) {
        i++; // the closing quote
      }
      let j = i;
      while (j < len && (line[j] === " " || line[j] === "\t")) {
        j++;
      }
      pushSpan(start, i, line[j] === ":" ? JSON_KEY_STYLE : JSON_STRING_STYLE);
      continue;
    }
    if (ch === "-" || (ch >= "0" && ch <= "9")) {
      const match = JSON_NUMBER_PATTERN.exec(line.slice(i));
      if (match !== null && match[0].length > 0) {
        pushSpan(i, i + match[0].length, JSON_NUMBER_STYLE);
        i += match[0].length;
        continue;
      }
    }
    if (ch !== undefined && JSON_PUNCTUATION_CHARS.includes(ch)) {
      pushSpan(i, i + 1, JSON_PUNCTUATION_STYLE);
      i++;
      continue;
    }
    i++;
  }
  return spans;
}

/** `content`'s own per-line highlight spans, keys/strings/numbers/punctuation -- the `Editor` node's own `highlights` option. */
export function jsonHighlights(content: string): EditorStyledSpan[][] {
  return content.split("\n").map(tokenizeJsonLine);
}

// --- buffer-cursor conversion and editing ------------------------------

function splitLines(content: string): string[] {
  return content.split("\n");
}

/**
 * This editor's own assumed visible row count -- see this module's own doc
 * for why it's a guess rather than a real measurement. Exported so a test
 * can drive a buffer past exactly this many lines and know it should have
 * scrolled.
 */
export const JSON_EDITOR_ASSUMED_VISIBLE_ROWS = 20;

/** `scrollTop` clamped to `content`'s own line count -- never negative, never past its last line. */
export function clampScrollTop(scrollTop: number, content: string): number {
  const lastLine = Math.max(0, splitLines(content).length - 1);
  return Math.max(0, Math.min(scrollTop, lastLine));
}

/**
 * `scrollTop`, moved just enough to keep `cursorLine` inside the assumed
 * visible window -- up immediately when the cursor moves above it (exact:
 * `Editor` always paints from `scrollTop` on, so there's nothing to guess
 * there), or down by just enough when it moves past the assumed bottom
 * row. Already in view, `scrollTop` comes back unchanged.
 */
export function scrollToKeepLineVisible(scrollTop: number, cursorLine: number, visibleRows: number = JSON_EDITOR_ASSUMED_VISIBLE_ROWS): number {
  if (cursorLine < scrollTop) {
    return cursorLine;
  }
  if (cursorLine >= scrollTop + visibleRows) {
    return cursorLine - visibleRows + 1;
  }
  return scrollTop;
}

/** `offset` (an absolute character index into `content`) as the `Editor` node's own `{line, col}` cursor, clamped to `content`'s own bounds. */
export function offsetToEditorPos(content: string, offset: number): EditorPos {
  const clamped = Math.max(0, Math.min(offset, content.length));
  const before = splitLines(content.slice(0, clamped));
  const line = before.length - 1;
  return { line, col: before[line]?.length ?? 0 };
}

function editorPosToOffset(content: string, pos: EditorPos): number {
  const lines = splitLines(content);
  const line = Math.max(0, Math.min(pos.line, lines.length - 1));
  let offset = 0;
  for (let i = 0; i < line; i++) {
    offset += (lines[i]?.length ?? 0) + 1; // +1 for the `\n` this line's own length doesn't count.
  }
  const lineLength = lines[line]?.length ?? 0;
  return offset + Math.max(0, Math.min(pos.col, lineLength));
}

/** The edit {@link applyJsonEditorKey} made: the buffer afterwards, and where its own cursor now sits. */
export interface JsonEditorEdit {
  content: string;
  cursorOffset: number;
}

/**
 * Applies one unconsumed keystroke from the focused JSON `Editor` to its
 * buffer -- the character-by-character insert/delete/newline and the
 * arrow/Home/End/Tab cursor moves this editor must own itself, `Editor`
 * being, by design, a read-mostly viewport (this module's own doc). `null`
 * for a key this editor leaves alone entirely -- a Ctrl/Cmd combo (so
 * `src/app.ts`'s own shortcuts, Ctrl+Enter Send included, still see it), or
 * a named key with no text-editing meaning here (Escape, PageUp, ...) --
 * so the caller's own fallback handling still runs for it.
 */
export function applyJsonEditorKey(content: string, cursorOffset: number, key: ParsedKeyPress): JsonEditorEdit | null {
  if (key.ctrl || key.cmd) {
    return null;
  }
  const offset = Math.max(0, Math.min(cursorOffset, content.length));
  switch (key.key) {
    case "Backspace":
      return offset === 0 ? null : { content: content.slice(0, offset - 1) + content.slice(offset), cursorOffset: offset - 1 };
    case "Delete":
      return offset >= content.length ? null : { content: content.slice(0, offset) + content.slice(offset + 1), cursorOffset: offset };
    case "Enter":
      return { content: `${content.slice(0, offset)}\n${content.slice(offset)}`, cursorOffset: offset + 1 };
    case "Tab":
      return { content: `${content.slice(0, offset)}  ${content.slice(offset)}`, cursorOffset: offset + 2 };
    case "Left":
      return { content, cursorOffset: Math.max(0, offset - 1) };
    case "Right":
      return { content, cursorOffset: Math.min(content.length, offset + 1) };
    case "Up": {
      const pos = offsetToEditorPos(content, offset);
      return { content, cursorOffset: editorPosToOffset(content, { line: pos.line - 1, col: pos.col }) };
    }
    case "Down": {
      const pos = offsetToEditorPos(content, offset);
      return { content, cursorOffset: editorPosToOffset(content, { line: pos.line + 1, col: pos.col }) };
    }
    case "Home": {
      const pos = offsetToEditorPos(content, offset);
      return { content, cursorOffset: editorPosToOffset(content, { line: pos.line, col: 0 }) };
    }
    case "End": {
      const pos = offsetToEditorPos(content, offset);
      const lineLength = splitLines(content)[pos.line]?.length ?? 0;
      return { content, cursorOffset: editorPosToOffset(content, { line: pos.line, col: lineLength }) };
    }
    default:
      // A `Char` key is exactly one character (`tabs.ts`'s own `keyText`
      // doc); every other named key (`F1`, `Insert`, ...) is longer and has
      // no text-editing meaning here.
      return [...key.key].length === 1
        ? { content: content.slice(0, offset) + key.key + content.slice(offset), cursorOffset: offset + 1 }
        : null;
  }
}

/** Builds the Body sub-tab's own content: the mode selector, then that mode's editor. */
export function renderBodyEditor(body: RequestBody, idPrefix: string, callbacks: BodyEditorCallbacks): Node {
  const choices = BODY_MODE_CHOICES.some((choice) => choice.mode === body.mode)
    ? BODY_MODE_CHOICES
    : [...BODY_MODE_CHOICES, { label: modeLabel(body.mode), mode: body.mode }];
  const selectedIdx = Math.max(0, choices.findIndex((choice) => choice.mode === body.mode));

  const selector = Select(
    choices.map((choice) => choice.label),
    {
      id: modeSelectId(idPrefix),
      selectedIdx,
      size: "content",
      onChange: (idx) => {
        const chosen = choices[idx];
        if (chosen !== undefined) {
          callbacks.onModeChange(chosen.mode);
        }
      },
    },
  );

  let editor: Node;
  if (FIELDS_MODES.has(body.mode)) {
    editor = renderKvTable(body.fields ?? [], {
      idPrefix: bodyFieldsIdPrefix(idPrefix),
      gridState: callbacks.fieldsGridState,
      onGridStateChange: callbacks.onFieldsGridStateChange,
      onChange: callbacks.onFieldsChange,
    });
  } else if (body.mode === "json") {
    const content = body.content ?? "";
    editor = Editor(content, {
      id: contentFieldId(idPrefix),
      highlights: jsonHighlights(content),
      cursor: offsetToEditorPos(content, callbacks.jsonCursorOffset),
      scrollTop: callbacks.jsonScrollTop,
      size: "1fr",
      // `ScrollDelta`'s own doc (`wire.d.ts`): "positive y = scroll up
      // (toward the top of content)" -- so a positive `dy` here moves
      // `scrollTop` down the buffer (toward line 0), same sign convention
      // this editor's own wheel shares.
      onWheel: (_dx, dy) => {
        callbacks.onScrollTopChange(clampScrollTop(callbacks.jsonScrollTop - dy, content));
      },
      onScrollbar: (axis: ScrollAxis, fraction) => {
        if (axis !== "Vertical") {
          return;
        }
        callbacks.onScrollTopChange(clampScrollTop(Math.round(fraction * splitLines(content).length), content));
      },
    });
  } else if (PLAIN_TEXT_MODES.has(body.mode)) {
    editor = TextArea(body.content ?? "", {
      id: contentFieldId(idPrefix),
      onChange: callbacks.onContentChange,
      size: "1fr",
    });
  } else {
    editor = Text(BODY_NONE_TEXT);
  }

  return Column([selector, editor]);
}
