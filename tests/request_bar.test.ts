import { test } from "node:test";
import assert from "node:assert/strict";
import { boot } from "./harness.ts";
import {
  activeEnvironmentIndex,
  createEnvState,
  environmentChoices,
  isVariableDefined,
  setActiveEnvironmentByIndex,
} from "../src/env.ts";
import {
  envSelectId,
  highlightedUrl,
  isSendShortcut,
  methodFieldId,
  sendButtonId,
  urlFormId,
  urlPreviewId,
} from "../src/request_bar.ts";
import { TABS_STRIP_ID } from "../src/tabs.ts";

const PING_TAB_ID = "tab:3";

function spans(h: Awaited<ReturnType<typeof boot>>, id: string): Array<Record<string, unknown>> {
  return h.find({ id }).descriptor.lines[0].spans;
}

/** Reconstructs a `TextDisplay`'s first line as plain text, by concatenating its spans directly -- `Widget.textOf` joins every readable piece with a space, which would put one between adjacent spans that have none in the real text. */
function previewText(h: Awaited<ReturnType<typeof boot>>, id: string): string {
  return spans(h, id)
    .map((span) => span.text as string)
    .join("");
}

/** The current value of a single-field `Form` built by `TextInputField` -- a field has no widget of its own `find()` can locate (it isn't a layout-tree node), so this reads it off the `Form`'s own descriptor instead. */
function textFieldValue(h: Awaited<ReturnType<typeof boot>>, formId: string): string {
  return h.find({ id: formId }).descriptor.fields[0].kind.TextInput.value;
}

// --- black-box: method dropdown, URL edits, environment switch, Send ---

test("changing the method dropdown updates the tab's badge and marks it dirty", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    assert.equal(h.find({ id: TABS_STRIP_ID }).tabs[0]!.title, "GET ping");
    assert.equal(h.find({ id: TABS_STRIP_ID }).tabs[0]!.descriptor.is_dirty, false);

    const fieldId = methodFieldId(PING_TAB_ID);
    h.dispatch({ Form: [fieldId, { DropdownChanged: { id: fieldId, selected_idx: 1 } }] }); // POST

    assert.equal(h.find({ id: TABS_STRIP_ID }).tabs[0]!.title, "POST ping");
    assert.equal(h.find({ id: TABS_STRIP_ID }).tabs[0]!.descriptor.is_dirty, true);
  } finally {
    h.close();
  }
});

test("editing the URL field marks the tab dirty and updates the highlighted preview", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    assert.equal(previewText(h, urlPreviewId(PING_TAB_ID)), "{{host}}/ping");

    h.find({ id: urlFormId(PING_TAB_ID) }).focus();
    h.type("/more");

    assert.equal(h.find({ id: TABS_STRIP_ID }).tabs[0]!.descriptor.is_dirty, true);
    assert.equal(textFieldValue(h, urlFormId(PING_TAB_ID)), "{{host}}/ping/more");
    assert.equal(previewText(h, urlPreviewId(PING_TAB_ID)), "{{host}}/ping/more");
  } finally {
    h.close();
  }
});

test("the environment switch changes a token's highlight between defined and undefined", async () => {
  const h = await boot();
  try {
    h.clickText("ping"); // url: {{host}}/ping

    // "No Environment" (the default): {{host}} is undefined everywhere.
    const undefinedSpan = spans(h, urlPreviewId(PING_TAB_ID))[0]!;
    assert.equal(undefinedSpan.text, "{{host}}");
    assert.equal(undefinedSpan.underline, true);
    assert.notEqual((undefinedSpan.fg as Record<string, number>).r, 86);

    // Switch to "Local" (index 1), which defines `host`.
    const envId = envSelectId(PING_TAB_ID);
    h.dispatch({ Form: [envId, { DropdownChanged: { id: envId, selected_idx: 1 } }] });

    const definedSpan = spans(h, urlPreviewId(PING_TAB_ID))[0]!;
    assert.equal(definedSpan.text, "{{host}}");
    assert.equal(definedSpan.underline, false);
    assert.deepEqual(definedSpan.fg, { r: 86, g: 182, b: 139, a: 255 });
  } finally {
    h.close();
  }
});

test("clicking Send fires the request bar's onSend, surfaced on the status bar", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    assert.equal(h.contains("Sent GET"), false);

    h.find({ id: sendButtonId(PING_TAB_ID) }).click();

    assert.ok(h.contains("Sent GET {{host}}/ping"));
  } finally {
    h.close();
  }
});

test("Ctrl+Enter also fires Send, once focus is off a widget that claims a bare Enter for itself", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    h.find({ id: TABS_STRIP_ID }).focus();
    h.press("Enter", { ctrl: true });

    assert.ok(h.contains("Sent GET {{host}}/ping"));
  } finally {
    h.close();
  }
});

// --- pure logic: highlightedUrl, isSendShortcut, env.ts's state helpers ---

test("highlightedUrl colours each {{var}} token by whether the active environment defines it, leaving plain text alone", () => {
  const environments = [{ name: "Local", variables: [{ name: "host", value: "http://localhost", enabled: true }] }];

  const text = highlightedUrl("{{host}}/a/{{missing}}", environments, "Local");
  assert.equal(text.spans.length, 3);
  assert.equal(text.spans[0]!.text, "{{host}}");
  assert.equal(text.spans[0]!.underline, false);
  assert.equal(text.spans[1]!.text, "/a/");
  assert.equal(text.spans[1]!.fg, undefined);
  assert.equal(text.spans[2]!.text, "{{missing}}");
  assert.equal(text.spans[2]!.underline, true);

  const plain = highlightedUrl("https://example.test/path", environments, "Local");
  assert.deepEqual(plain.spans, [{ text: "https://example.test/path" }]);
});

test("highlightedUrl treats every token as undefined under No Environment", () => {
  const environments = [{ name: "Local", variables: [{ name: "host", value: "http://localhost", enabled: true }] }];
  const text = highlightedUrl("{{host}}/ping", environments, null);
  assert.equal(text.spans[0]!.underline, true);
});

test("isSendShortcut matches only Ctrl+Enter", () => {
  assert.equal(isSendShortcut({ key: "Enter", ctrl: true, shift: false }), true);
  assert.equal(isSendShortcut({ key: "Enter", ctrl: false, shift: false }), false);
  assert.equal(isSendShortcut({ key: "w", ctrl: true, shift: false }), false);
  assert.equal(isSendShortcut(null), false);
});

test("environmentChoices lists No Environment first, then each loaded environment by name", () => {
  const environments = [{ name: "Local", variables: [] }, { name: "Prod", variables: [] }];
  assert.deepEqual(environmentChoices(environments), ["No Environment", "Local", "Prod"]);
});

test("activeEnvironmentIndex/setActiveEnvironmentByIndex round-trip through the picker's own index", () => {
  const environments = [{ name: "Local", variables: [] }, { name: "Prod", variables: [] }];
  const state = createEnvState();
  assert.equal(activeEnvironmentIndex(environments, state.activeName), 0);

  setActiveEnvironmentByIndex(state, environments, 2);
  assert.equal(state.activeName, "Prod");
  assert.equal(activeEnvironmentIndex(environments, state.activeName), 2);

  setActiveEnvironmentByIndex(state, environments, 0);
  assert.equal(state.activeName, null);
});

test("isVariableDefined is true only for an enabled variable in the active environment", () => {
  const environments = [
    { name: "Local", variables: [{ name: "host", value: "x", enabled: true }, { name: "off", value: "y", enabled: false }] },
  ];
  assert.equal(isVariableDefined(environments, "Local", "host"), true);
  assert.equal(isVariableDefined(environments, "Local", "off"), false);
  assert.equal(isVariableDefined(environments, "Local", "missing"), false);
  assert.equal(isVariableDefined(environments, null, "host"), false);
});
