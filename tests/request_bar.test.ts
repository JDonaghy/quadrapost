import { test } from "node:test";
import assert from "node:assert/strict";
import { boot } from "./harness.ts";
import type { Harness } from "./harness.ts";
import {
  activeEnvironmentIndex,
  autoSelectedEnvironmentIndex,
  createEnvState,
  environmentChoices,
  isVariableDefined,
  setActiveEnvironmentByIndex,
  unresolvedVariableNames,
  unresolvedVariablesMessage,
  variableNamesIn,
} from "../src/env.ts";
import {
  envPickerButtonId,
  envPickerListId,
  envWarningId,
  highlightedUrl,
  isSendShortcut,
  methodFieldId,
  sendButtonId,
  urlFormId,
} from "../src/request_bar.ts";
import { TABS_STRIP_ID } from "../src/tabs.ts";
import type { Collection } from "../src/model.ts";

const PING_TAB_ID = "tab:3";

/** The current value of a single-field `Form` built by `TextInputField` -- a field has no widget of its own `find()` can locate (it isn't a layout-tree node), so this reads it off the `Form`'s own descriptor instead. */
function textFieldValue(h: Awaited<ReturnType<typeof boot>>, formId: string): string {
  return h.find({ id: formId }).descriptor.fields[0].kind.TextInput.value;
}

/** The fixture collection's own default `boot()` width (80 columns) truncates the environment picker's button label (`"No Environment ▾"`, the widest choice) before `Widget.click()`'s own exact-label hit test can find it -- wide enough here for that full label, and every row of its opened `List`, to stay on screen. */
function bootWide(options: Parameters<typeof boot>[0] = {}): ReturnType<typeof boot> {
  return boot({ width: 180, height: 24, ...options });
}

/** Opens `tabId`'s environment picker (its collapsed button) and clicks the row for `choiceLabel` -- the real click-driven path a user takes, not a raw `Form`/`DropdownChanged` dispatch. */
function pickEnvironment(h: Harness, tabId: string, choiceLabel: string): void {
  h.find({ id: envPickerButtonId(tabId) }).click();
  h.find({ id: envPickerListId(tabId) }).row({ text: choiceLabel }).click();
}

/** A one-request, one-environment fixture collection: `url` resolves once `environmentName`'s own single variable is picked. */
function collectionWithOneEnvironment(url: string, environmentName: string, variableName: string, variableValue: string): Collection {
  return {
    name: "fixture",
    items: [{ kind: "request", name: "local request", seq: 1, method: "GET", url, params: [], headers: [], body: { mode: "none" } }],
    environments: [{ name: environmentName, variables: [{ name: variableName, value: variableValue, enabled: true }] }],
  };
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

test("editing the URL field marks the tab dirty and updates its own value", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    assert.equal(textFieldValue(h, urlFormId(PING_TAB_ID)), "{{host}}/ping");

    h.find({ id: urlFormId(PING_TAB_ID) }).focus();
    h.type("/more");

    assert.equal(h.find({ id: TABS_STRIP_ID }).tabs[0]!.descriptor.is_dirty, true);
    assert.equal(textFieldValue(h, urlFormId(PING_TAB_ID)), "{{host}}/ping/more");
  } finally {
    h.close();
  }
});

test("Escape blurs the URL field: its text stays as typed, and the next keystroke is not inserted", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    h.find({ id: urlFormId(PING_TAB_ID) }).focus();
    h.type("/more");
    assert.equal(textFieldValue(h, urlFormId(PING_TAB_ID)), "{{host}}/ping/more");

    h.press("Escape");
    assert.equal(textFieldValue(h, urlFormId(PING_TAB_ID)), "{{host}}/ping/more");

    h.press("x");
    assert.equal(textFieldValue(h, urlFormId(PING_TAB_ID)), "{{host}}/ping/more");
  } finally {
    h.close();
  }
});

test("the URL renders exactly once, and in full once it fits the row's free width", async () => {
  const h = await boot({ width: 160, height: 45 });
  try {
    h.clickText("ping"); // url: {{host}}/ping -- fits comfortably once this fix frees the row's width for it

    assert.equal(h.locateAll("{{host}}/ping").length, 1);
  } finally {
    h.close();
  }
});

test("the URL field stretches well past its old ~15-character cap, showing a longer URL in full", async () => {
  const h = await boot({ width: 160, height: 45 });
  try {
    h.clickText("echo");
    h.clickText("echo json"); // url: {{host}}/api/echo/json, 22 characters -- truncated at "{{host}}/api/ " before this fix

    // The request bar now spans this tab's whole content width (above the
    // request|response `Split`, not squeezed into its request-side half),
    // so even this longer URL fits in full, with real width left over
    // besides -- never a second, duplicate copy either way.
    assert.equal(h.locateAll("{{host}}/api/echo/json").length, 1);
  } finally {
    h.close();
  }
});

test("the URL field keeps a usable width even at 100x30, where the method/Send/environment chrome used to claim the whole row", async () => {
  const h = await boot({ width: 100, height: 30 });
  try {
    h.clickText("ping");

    // Before this fix, the request bar lived inside the request|response
    // split's own request-side half, so at 100x30 the method dropdown,
    // Send button and "No Environment ▾" picker's combined natural width
    // already claimed that whole (narrower) row, leaving the URL field no
    // free width at all. Now that the bar spans the tab's whole content
    // width instead, the URL shows in full even here, under the widest
    // environment choice (the default) -- and still never a duplicate copy.
    assert.equal(h.locateAll("{{host}}/ping").length, 1);

    pickEnvironment(h, PING_TAB_ID, "Local");
    assert.equal(h.locateAll("{{host}}/ping").length, 1);
  } finally {
    h.close();
  }
});

test("the Send button and the environment picker stay fully inside the pane at both a narrow and a wide width", async () => {
  // 55 is roughly this fixture's own floor for the sidebar to still show
  // "ping" at all (narrower, and `clickText` below can't find it); 180
  // matches `bootWide`'s own width. Neither end is this test's own point --
  // `methodFormWidth`/`fixedItemWidthPx` (`request_bar.ts`) size these two
  // (and the method dropdown between them) from `ctx`'s own real text
  // measurement now, not a constant guess tuned by eye against one
  // backend, so they paint at the same explicit width regardless of how
  // much room `urlForm`'s own `1fr` share has left.
  for (const width of [55, 180]) {
    const h = await boot({ width, height: 24 });
    try {
      h.clickText("ping");

      // `locateAll` only matches a label that painted on one contiguous
      // line, in full -- a `Send`/`No Environment ▾` clipped at the pane's
      // right edge wouldn't match at all, and its own reported centre
      // column (`Harness.locateAll`'s own doc: "the centre cell of every
      // place `text` painted") plus half its own length wouldn't fit before
      // `width` either way. The testing harness (`@quadraui/node/testing`)
      // exposes no lower-level widget rect of its own to assert on directly
      // (see `renderEnvironmentPicker`'s own doc), so this is this test's
      // own stand-in for "the rect lies fully inside the pane". `"[ Send
      // ]"` (the button's own bracket chrome, confirmed against a running
      // harness) is unique to the button -- plain `"Send"` also matches the
      // response pane's own placeholder text.
      const sendLabel = "[ Send ]";
      const [sendCol] = h.locateAll(sendLabel)[0]!;
      assert.ok(sendCol + sendLabel.length / 2 <= width, `Send painted centred at column ${sendCol}, past the ${width}-wide frame`);

      const envLabel = "No Environment ▾";
      const [envCol] = h.locateAll(envLabel)[0]!;
      assert.ok(envCol + envLabel.length / 2 <= width, `the environment picker painted centred at column ${envCol}, past the ${width}-wide frame`);
    } finally {
      h.close();
    }
  }
});

test("the environment picker opens a list on click, and choosing an entry both selects it and clears the unresolved-variable warning", async () => {
  const h = await bootWide();
  try {
    h.clickText("ping"); // url: {{host}}/ping

    // "No Environment" (the default): {{host}} is undefined everywhere.
    assert.ok(h.contains("`host` is not defined: choose an environment"));
    assert.equal(h.find({ id: envPickerButtonId(PING_TAB_ID) }).get("label"), "No Environment ▾");
    assert.equal(h.exists({ id: envPickerListId(PING_TAB_ID) }), false);

    // Opening the picker replaces the button with a real list of every choice.
    h.find({ id: envPickerButtonId(PING_TAB_ID) }).click();
    const list = h.find({ id: envPickerListId(PING_TAB_ID) });
    assert.deepEqual(list.rowTexts, ["No Environment", "Local", "Prod"]);
    assert.equal(h.exists({ id: envPickerButtonId(PING_TAB_ID) }), false);

    // Choosing "Local" (which defines `host`) both selects it, closes the
    // list back to the button, and clears the warning.
    list.row({ text: "Local" }).click();

    assert.equal(h.find({ id: envPickerButtonId(PING_TAB_ID) }).get("label"), "Local ▾");
    assert.equal(h.exists({ id: envPickerListId(PING_TAB_ID) }), false);
    assert.equal(h.contains("not defined"), false);
  } finally {
    h.close();
  }
});

test("Enter on a picker row selects it too, not only a click", async () => {
  const h = await bootWide();
  try {
    h.clickText("ping");
    h.find({ id: envPickerButtonId(PING_TAB_ID) }).click();
    h.find({ id: envPickerListId(PING_TAB_ID) }).row({ text: "Local" }).activate();

    assert.equal(h.find({ id: envPickerButtonId(PING_TAB_ID) }).get("label"), "Local ▾");
  } finally {
    h.close();
  }
});

test("the request bar warns when a {{var}} token is unresolved, and the warning clears once the chosen environment defines it", async () => {
  const h = await bootWide();
  try {
    h.clickText("ping"); // url: {{host}}/ping, No Environment active by default

    assert.ok(h.contains("`host` is not defined: choose an environment"));

    pickEnvironment(h, PING_TAB_ID, "Local"); // defines `host`

    assert.equal(h.exists({ id: envWarningId(PING_TAB_ID) }), false);
    assert.equal(h.contains("not defined"), false);
  } finally {
    h.close();
  }
});

test("a collection with exactly one environment starts with it already selected", async () => {
  const collection = collectionWithOneEnvironment("{{host}}/ping", "Only", "host", "http://localhost");
  const h = await bootWide({ collection });
  try {
    h.clickText("local request");

    assert.equal(h.find({ id: envPickerButtonId("tab:0") }).get("label"), "Only ▾");
    assert.equal(h.contains("not defined"), false);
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
  assert.equal(isSendShortcut({ key: "Enter", ctrl: true, shift: false, cmd: false }), true);
  assert.equal(isSendShortcut({ key: "Enter", ctrl: false, shift: false, cmd: false }), false);
  assert.equal(isSendShortcut({ key: "w", ctrl: true, shift: false, cmd: false }), false);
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

test("autoSelectedEnvironmentIndex picks the sole environment, or No Environment for zero/many", () => {
  assert.equal(autoSelectedEnvironmentIndex([]), 0);
  assert.equal(autoSelectedEnvironmentIndex([{ name: "Only", variables: [] }]), 1);
  assert.equal(autoSelectedEnvironmentIndex([{ name: "Local", variables: [] }, { name: "Prod", variables: [] }]), 0);
});

test("variableNamesIn lists every distinct {{name}} token, in first-appearance order", () => {
  assert.deepEqual(variableNamesIn("{{host}}/{{path}}?id={{host}}"), ["host", "path"]);
  assert.deepEqual(variableNamesIn("https://example.test/plain"), []);
});

test("unresolvedVariableNames keeps only the tokens the active environment doesn't define", () => {
  const environments = [{ name: "Local", variables: [{ name: "host", value: "x", enabled: true }] }];
  assert.deepEqual(unresolvedVariableNames("{{host}}/{{missing}}", environments, "Local"), ["missing"]);
  assert.deepEqual(unresolvedVariableNames("{{host}}", environments, null), ["host"]);
  assert.deepEqual(unresolvedVariableNames("https://example.test/plain", environments, null), []);
});

test("unresolvedVariablesMessage names one token directly, and joins more than one", () => {
  assert.equal(unresolvedVariablesMessage([]), null);
  assert.equal(unresolvedVariablesMessage(["host"]), "`host` is not defined: choose an environment");
  assert.equal(unresolvedVariablesMessage(["host", "token"]), "`host`, `token` are not defined: choose an environment");
});
