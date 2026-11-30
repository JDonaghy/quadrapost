import { test } from "node:test";
import assert from "node:assert/strict";
import { boot } from "./harness.ts";
import type { Harness } from "./harness.ts";
import {
  JSON_EDITOR_ASSUMED_VISIBLE_ROWS,
  JSON_KEY_STYLE,
  JSON_NUMBER_STYLE,
  JSON_PUNCTUATION_STYLE,
  JSON_STRING_STYLE,
  applyJsonEditorKey,
  clampScrollTop,
  contentFieldId,
  jsonHighlights,
  offsetToEditorPos,
  scrollToKeepLineVisible,
} from "../src/body_editor.ts";
import { bodyIdPrefix, subTabsId } from "../src/request_pane.ts";

// "echo/echo json": body:json `{\n  "hello": "bruno"\n}`.
const ECHO_JSON_TAB_ID = "tab:0,3";

function bootWide(): ReturnType<typeof boot> {
  return boot({ width: 140, height: 30 });
}

const SUB_TAB_INDEX = { params: 0, body: 1, headers: 2, auth: 3 } as const;

function openSubTab(h: Harness, tabId: string, kind: keyof typeof SUB_TAB_INDEX): void {
  h.find({ id: subTabsId(tabId) }).tabs[SUB_TAB_INDEX[kind]]!.click();
}

/** A JSON body `Editor`'s own rendered lines -- its descriptor paints one row per buffer line as `{raw_text, spans, ...}`, never a plain `"value"`/`"text"` field. */
function editorLines(h: Harness, id: string): { raw_text: string; spans: { start_byte: number; end_byte: number; style: unknown }[] }[] {
  return h.find({ id }).get("lines") as { raw_text: string; spans: { start_byte: number; end_byte: number; style: unknown }[] }[];
}

function editorText(h: Harness, id: string): string {
  return editorLines(h, id)
    .map((line) => line.raw_text)
    .join("\n");
}

function openEchoJsonBody(h: Harness): string {
  h.clickText("echo");
  h.clickText("echo json");
  openSubTab(h, ECHO_JSON_TAB_ID, "body");
  return contentFieldId(bodyIdPrefix(ECHO_JSON_TAB_ID));
}

// --- black-box: the JSON body is a highlighted, live-edited `Editor` ---

test("the JSON body paints as a highlighted Editor, not a plain TextArea", async () => {
  const h = await bootWide();
  try {
    const fieldId = openEchoJsonBody(h);
    const widget = h.find({ id: fieldId });

    assert.equal(widget.role, "editor");
    assert.equal(editorText(h, fieldId), '{\n  "hello": "bruno"\n}');

    // `"hello"` is a key (followed by `:`) -- styled apart from `"bruno"`,
    // an ordinary string value.
    const keyLine = editorLines(h, fieldId)[1];
    assert.ok(keyLine !== undefined);
    const keySpan = keyLine.spans.find((span) => span.start_byte === 2 && span.end_byte === 9);
    assert.deepEqual(keySpan?.style, JSON_KEY_STYLE);
    const stringSpan = keyLine.spans.find((span) => span.start_byte === 11 && span.end_byte === 18);
    assert.deepEqual(stringSpan?.style, JSON_STRING_STYLE);
  } finally {
    h.close();
  }
});

test("typing while the JSON Editor holds focus edits the body and recomputes its highlights", async () => {
  const h = await bootWide();
  try {
    const fieldId = openEchoJsonBody(h);

    // `Editor` leaves every key unconsumed (`body_editor.ts`'s own doc) --
    // once it holds focus, typing reaches `src/app.ts`'s own `onEvent` as
    // the same plain top-level `KeyPressed` `h.type` always sends.
    h.focus(fieldId);
    h.press("Right"); // past the opening `{`
    h.press("Enter");
    h.type('"n":42,');

    assert.equal(editorText(h, fieldId), '{\n"n":42,\n  "hello": "bruno"\n}');

    // The freshly typed number is highlighted too, not just the original
    // content -- highlights are recomputed from the live buffer on every
    // keystroke, not painted once off the fixture's own body.
    const newLine = editorLines(h, fieldId)[1];
    assert.ok(newLine !== undefined);
    assert.equal(newLine.raw_text, '"n":42,');
    const numberSpan = newLine.spans.find((span) => span.start_byte === 4 && span.end_byte === 6);
    assert.deepEqual(numberSpan?.style, JSON_NUMBER_STYLE);
    const punctuationSpan = newLine.spans.find((span) => span.start_byte === 3 && span.end_byte === 4);
    assert.deepEqual(punctuationSpan?.style, JSON_PUNCTUATION_STYLE);

    // Backspace undoes the last character typed, same buffer the `Editor`
    // keeps repainting from.
    h.press("Backspace");
    assert.equal(editorText(h, fieldId), '{\n"n":42\n  "hello": "bruno"\n}');
  } finally {
    h.close();
  }
});

test("typing in the JSON Editor leaves a Ctrl shortcut (Ctrl+Enter Send) alone", async () => {
  const h = await bootWide();
  try {
    const fieldId = openEchoJsonBody(h);
    h.focus(fieldId);

    h.press("Enter", { ctrl: true });

    // Unhandled: the body text is untouched (no literal `\n` was inserted)
    // and the request bar's own Ctrl+Enter Send fired instead -- `src/app.ts`'s
    // `onEvent` saw `applyJsonEditorKey` return `null` for a Ctrl combo and
    // fell through to `isSendShortcut`.
    assert.equal(editorText(h, fieldId), '{\n  "hello": "bruno"\n}');
    assert.ok(h.contains("Sent POST"));
  } finally {
    h.close();
  }
});

test("typing past the assumed visible rows scrolls the Editor to keep the cursor's line in view", async () => {
  const h = await bootWide();
  try {
    const fieldId = openEchoJsonBody(h);
    h.focus(fieldId);
    h.press("Right"); // past the opening `{`

    // One line past `JSON_EDITOR_ASSUMED_VISIBLE_ROWS` to force a scroll.
    const linesToAdd = JSON_EDITOR_ASSUMED_VISIBLE_ROWS + 5;
    for (let i = 0; i < linesToAdd; i++) {
      h.press("Enter");
      h.type(`"k${i}": ${i},`);
    }

    const widget = h.find({ id: fieldId });
    const scrollTop = widget.get("scroll_top") as number;
    const cursor = widget.get("cursor") as { pos: { view_line: number; col: number } };

    // The cursor's own line, relative to `scroll_top`, is the row the real
    // backend paints it on -- it must stay inside the assumed window
    // (never negative, never at or past its own row count), or it would be
    // typed into a line this editor can't actually see.
    assert.ok(cursor.pos.view_line >= 0 && cursor.pos.view_line < JSON_EDITOR_ASSUMED_VISIBLE_ROWS, `view_line ${cursor.pos.view_line} out of the assumed visible window`);
    assert.ok(scrollTop > 0, "typing past the fold should have scrolled the buffer down");

    // The freshly typed, now-scrolled-to line is still the one actually
    // rendered at that row -- not stale content left behind by an
    // unmoved `scrollTop`.
    const lines = editorLines(h, fieldId);
    const renderedAtCursor = lines[cursor.pos.view_line];
    assert.ok(renderedAtCursor !== undefined);
    assert.equal(renderedAtCursor.raw_text, `"k${linesToAdd - 1}": ${linesToAdd - 1},`);
  } finally {
    h.close();
  }
});

test("moving back above the fold scrolls the Editor back up", async () => {
  const h = await bootWide();
  try {
    const fieldId = openEchoJsonBody(h);
    h.focus(fieldId);
    h.press("Right");
    const linesToAdd = JSON_EDITOR_ASSUMED_VISIBLE_ROWS + 5;
    for (let i = 0; i < linesToAdd; i++) {
      h.press("Enter");
      h.type(`"k${i}": ${i},`);
    }
    assert.ok((h.find({ id: fieldId }).get("scroll_top") as number) > 0);

    // Home jumps back to the buffer's very first line -- well above the
    // scrolled-to window -- and the Editor must scroll all the way back to
    // show it, not leave `scroll_top` wherever the last edit left it.
    for (let i = 0; i < linesToAdd + 2; i++) {
      h.press("Up");
    }
    h.press("Home");

    const widget = h.find({ id: fieldId });
    assert.equal(widget.get("scroll_top"), 0);
    const cursor = widget.get("cursor") as { pos: { view_line: number } };
    assert.equal(cursor.pos.view_line, 0);
  } finally {
    h.close();
  }
});

test("a wheel gesture over the JSON Editor moves its scrollTop", async () => {
  const h = await bootWide();
  try {
    const fieldId = openEchoJsonBody(h);
    h.focus(fieldId);
    h.press("Right");
    const linesToAdd = JSON_EDITOR_ASSUMED_VISIBLE_ROWS + 5;
    for (let i = 0; i < linesToAdd; i++) {
      h.press("Enter");
      h.type(`"k${i}": ${i},`);
    }
    const scrollTopAfterTyping = h.find({ id: fieldId }).get("scroll_top") as number;

    // `ScrollDelta`'s own doc (`wire.d.ts`): positive `y` scrolls toward the
    // top of content, so a positive `dy` here should move `scrollTop` back
    // down toward line 0.
    h.dispatch({ Editor: [fieldId, { Wheel: { dx: 0, dy: 3, mods: { shift: false, ctrl: false, alt: false, meta: false } } }] });

    const scrollTopAfterWheel = h.find({ id: fieldId }).get("scroll_top") as number;
    assert.equal(scrollTopAfterWheel, Math.max(0, scrollTopAfterTyping - 3));
  } finally {
    h.close();
  }
});

test("a scrollbar gesture over the JSON Editor jumps its scrollTop by the dragged fraction", async () => {
  const h = await bootWide();
  try {
    const fieldId = openEchoJsonBody(h);
    h.focus(fieldId);

    h.dispatch({
      Editor: [fieldId, { Scrollbar: { axis: "Vertical", fraction: 1, kind: "Move", mods: { shift: false, ctrl: false, alt: false, meta: false } } }],
    });

    // `{\n  "hello": "bruno"\n}` is 3 lines (indices 0-2); dragging all the
    // way down lands on its own last line.
    assert.equal(h.find({ id: fieldId }).get("scroll_top"), 2);
  } finally {
    h.close();
  }
});

// --- unit: pure buffer/highlight/cursor logic ---

test("jsonHighlights tokenizes keys, strings, numbers and punctuation", () => {
  // `{"a": "b", "n": 1.5}`, byte offsets: `{`=0-1 `"a"`=1-4 `:`=4-5 `"b"`=6-9
  // `,`=9-10 `"n"`=11-14 `:`=14-15 `1.5`=16-19 `}`=19-20.
  const lines = jsonHighlights('{"a": "b", "n": 1.5}');
  assert.equal(lines.length, 1);
  const spans = lines[0]!;
  const span = (startByte: number, endByte: number) => spans.find((candidate) => candidate.start_byte === startByte && candidate.end_byte === endByte);
  assert.deepEqual(span(1, 4)?.style, JSON_KEY_STYLE); // "a"
  assert.deepEqual(span(6, 9)?.style, JSON_STRING_STYLE); // "b"
  assert.deepEqual(span(11, 14)?.style, JSON_KEY_STYLE); // "n"
  assert.deepEqual(span(16, 19)?.style, JSON_NUMBER_STYLE); // 1.5
  assert.deepEqual(span(0, 1)?.style, JSON_PUNCTUATION_STYLE); // {
  assert.deepEqual(span(19, 20)?.style, JSON_PUNCTUATION_STYLE); // }
});

test("offsetToEditorPos converts an absolute offset into a multi-line buffer position", () => {
  const content = "ab\ncd\nef";
  assert.deepEqual(offsetToEditorPos(content, 0), { line: 0, col: 0 });
  assert.deepEqual(offsetToEditorPos(content, 2), { line: 0, col: 2 });
  assert.deepEqual(offsetToEditorPos(content, 3), { line: 1, col: 0 });
  assert.deepEqual(offsetToEditorPos(content, 8), { line: 2, col: 2 });
  // Clamped, never past the buffer's own end.
  assert.deepEqual(offsetToEditorPos(content, 999), { line: 2, col: 2 });
});

test("applyJsonEditorKey inserts, deletes and moves the cursor across lines", () => {
  const parsedKey = (key: string, mods: { ctrl?: boolean; cmd?: boolean } = {}) => ({
    key,
    ctrl: mods.ctrl ?? false,
    shift: false,
    cmd: mods.cmd ?? false,
  });

  assert.deepEqual(applyJsonEditorKey("ab", 1, parsedKey("x")), { content: "axb", cursorOffset: 2 });
  assert.deepEqual(applyJsonEditorKey("ab", 1, parsedKey("Backspace")), { content: "b", cursorOffset: 0 });
  assert.deepEqual(applyJsonEditorKey("ab", 0, parsedKey("Delete")), { content: "b", cursorOffset: 0 });
  assert.deepEqual(applyJsonEditorKey("ab", 1, parsedKey("Enter")), { content: "a\nb", cursorOffset: 2 });
  assert.deepEqual(applyJsonEditorKey("ab\ncd", 1, parsedKey("Down")), { content: "ab\ncd", cursorOffset: 4 });
  assert.deepEqual(applyJsonEditorKey("ab\ncd", 4, parsedKey("Up")), { content: "ab\ncd", cursorOffset: 1 });
  assert.deepEqual(applyJsonEditorKey("ab\ncd", 4, parsedKey("Home")), { content: "ab\ncd", cursorOffset: 3 });
  assert.deepEqual(applyJsonEditorKey("ab\ncd", 3, parsedKey("End")), { content: "ab\ncd", cursorOffset: 5 });

  // A Ctrl/Cmd combo, and a named key with no text-editing meaning here,
  // are left alone entirely -- `null`, not a no-op edit -- so the caller's
  // own shortcut handling still sees the raw key.
  assert.equal(applyJsonEditorKey("ab", 1, parsedKey("x", { ctrl: true })), null);
  assert.equal(applyJsonEditorKey("ab", 1, parsedKey("PageUp")), null);
  assert.equal(applyJsonEditorKey("", 0, parsedKey("Backspace")), null);
});

test("scrollToKeepLineVisible scrolls up immediately, but down only once the cursor passes the assumed window", () => {
  // Already inside the window: unchanged.
  assert.equal(scrollToKeepLineVisible(5, 10, 20), 5);
  assert.equal(scrollToKeepLineVisible(0, 0, 20), 0);

  // Above the window: scrolls up to exactly the cursor's own line.
  assert.equal(scrollToKeepLineVisible(10, 3, 20), 3);

  // At or past the window's own last row: scrolls down by just enough to
  // put the cursor on that last row, not further.
  assert.equal(scrollToKeepLineVisible(0, 20, 20), 1);
  assert.equal(scrollToKeepLineVisible(0, 25, 20), 6);
});

test("clampScrollTop never goes negative or past the buffer's own last line", () => {
  const content = "a\nb\nc"; // 3 lines, last index 2.
  assert.equal(clampScrollTop(-5, content), 0);
  assert.equal(clampScrollTop(0, content), 0);
  assert.equal(clampScrollTop(1, content), 1);
  assert.equal(clampScrollTop(99, content), 2);
  assert.equal(clampScrollTop(0, ""), 0);
});
