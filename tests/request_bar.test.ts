import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { boot } from "./harness.ts";
import type { Harness } from "./harness.ts";
import type { RenderCtx } from "@quadraui/node";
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
import type { EnvState } from "../src/env.ts";
import {
  envPickerButtonId,
  envPickerListId,
  envWarningId,
  highlightedUrl,
  isSendShortcut,
  methodFieldId,
  renderRequestBar,
  sendButtonId,
  urlFormId,
} from "../src/request_bar.ts";
import { TABS_STRIP_ID } from "../src/tabs.ts";
import type { OpenTab } from "../src/tabs.ts";
import type { Collection, Environment } from "../src/model.ts";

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

// --- pure logic: renderRequestBar's own fixed-item sizing on a pixel (non-TUI) backend ---
//
// The headless harness above only ever exercises the TUI backend, whose
// `RenderCtx.cellGrid()` is `true` and whose `measureText`/`charWidth` are
// always whole cell counts -- every width `renderRequestBar` computes from
// them lands on the same numbers the old TUI-tuned constants already did,
// by construction, so no test built on `boot()` alone can tell the two
// apart. These stub a `RenderCtx` shaped like a real pixel backend instead
// -- `cellGrid() === false`, text measured proportionally to its own
// content, never a clean multiple of a TUI cell -- and call
// `renderRequestBar` directly, reading the `SizeSpec` it actually wrote
// onto the method/Send/environment-picker nodes, no live backend needed.

/** A single-field `Form`/`Button`/`List` node's own `layout.size`, as `{Fixed: number}` or `{Weight: number}` (`nodes.js`'s own `sizeWire`) -- loosely typed, like `Node.layout` itself. */
type WireSize = { Fixed: number } | { Weight: number };

/** A `RenderCtx` stub shaped like a real pixel backend: `cellGrid()` is `false`, and `measureText` returns `text.length * charWidthPx` -- proportional to content, and (for most labels) never a whole multiple of `TUI_CELL_WIDTH_PX`, the shape a real font's own metrics take and a cell-grid stub's never would. */
function fakePixelCtx(charWidthPx: number, widths: Readonly<Record<string, number>> = {}): RenderCtx {
  return {
    measureText: (text: string) => [widths[text] ?? text.length * charWidthPx, charWidthPx * 2],
    charWidth: () => charWidthPx,
    cellGrid: () => false,
    scale: () => 1,
    lineHeight: () => charWidthPx * 2,
    themeToken: () => null,
    styleToken: () => null,
  } as RenderCtx;
}

/** A minimal `OpenTab` for calling `renderRequestBar` directly, bypassing `boot()`/the TUI harness entirely. */
function fakeTab(url: string, method = "GET"): OpenTab {
  return {
    id: "fake-tab",
    path: [0],
    request: { kind: "request", name: "fake", seq: 1, method, url, params: [], headers: [], body: { mode: "none" } },
    method,
    url,
  };
}

const NOOP_CALLBACKS = {
  onMethodChange: () => {},
  onUrlChange: () => {},
  onSend: () => {},
  onEnvironmentChange: () => {},
  onEnvironmentPickerOpenChange: () => {},
};

/** `renderRequestBar`'s own bar `Row`'s four children (method form, URL form, Send button, environment picker), read straight off the built `Node` tree -- `Column.children.items[0]` is the `Row`, `Row.children.items` its own four, in {@link renderRequestBar}'s own order. */
function barRowItems(tab: OpenTab, environments: readonly Environment[], envState: EnvState, ctx: RenderCtx): { layout: { size: WireSize } }[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- `Node.children` is a loosely-typed wire shape; see this section's own doc.
  const column = renderRequestBar(tab, environments, envState, ctx, NOOP_CALLBACKS) as any;
  return column.children.items[0].children.items;
}

test("on a pixel backend, the method dropdown, Send button and environment picker are sized from the backend's own measured text, not the TUI-tuned numbers", () => {
  const ctx = fakePixelCtx(11.3); // a fractional char width -- never a TUI cell count, and never a multiple of one either.
  const envState = createEnvState();
  const environments: readonly Environment[] = [{ name: "Local", variables: [] }];

  const [methodForm, urlForm, sendButton, envPicker] = barRowItems(fakeTab("http://x"), environments, envState, ctx);

  // "OPTIONS" (7 chars, the widest HTTP method) plus 4 chars of chrome room.
  assert.deepEqual(methodForm!.layout.size, { Fixed: Math.ceil((7 + 4) * 11.3) });
  // The URL field is still the row's only flexible share.
  assert.deepEqual(urlForm!.layout.size, { Weight: 1 });
  // "Send" (4 chars) plus 4 chars of chrome room.
  assert.deepEqual(sendButton!.layout.size, { Fixed: Math.ceil((4 + 4) * 11.3) });
  // "No Environment ▾" (16 chars, the widest of "No Environment"/"Local") plus 4 chars of chrome room.
  assert.deepEqual(envPicker!.layout.size, { Fixed: Math.ceil((16 + 4) * 11.3) });

  // None of these TUI-tuned old constants (88, 64, a "content" measurement)
  // survive unchanged on this backend -- proof this bar's own sizing is
  // actually reading `ctx`, not reproducing a guess tuned for one backend.
  assert.notDeepEqual(methodForm!.layout.size, { Fixed: 88 });
  assert.notDeepEqual(sendButton!.layout.size, { Fixed: 64 });
});

test("every fixed-width item's own size is a whole number of pixels, even when the backend's own measurements are fractional", () => {
  // `nodes.js`'s own `sizeWire` throws `TypeError: size must be a whole
  // number of pixels` on anything else -- confirmed against a running
  // harness with this exact stub before this fix's own `Math.ceil` -- the
  // crash a real proportional native font's metrics (never whole numbers)
  // would have hit on every one of this bar's own fixed-width items.
  const ctx = fakePixelCtx(11.3);
  const envState = createEnvState();
  const environments: readonly Environment[] = [{ name: "Local", variables: [] }, { name: "Prod", variables: [] }];

  assert.doesNotThrow(() => barRowItems(fakeTab("http://x"), environments, envState, ctx));

  const [methodForm, , sendButton, envPicker] = barRowItems(fakeTab("http://x"), environments, envState, ctx);
  for (const item of [methodForm, sendButton, envPicker]) {
    const size = item!.layout.size as { Fixed: number };
    assert.ok(Number.isInteger(size.Fixed), `expected a whole number of pixels, got ${size.Fixed}`);
  }
});

test("the environment picker is sized from each choice's own measured width, not its character count", () => {
  // "Prod ▾" is the shortest choice by character count, but this stub
  // measures it as the widest -- the shape a proportional font (where a
  // capital "P" or a wide glyph can outmeasure a longer run of narrow
  // ones) takes on a real native backend. `widest` must pick this one by
  // measured width, not `string.length`, for the picker to stay wide
  // enough for it.
  const ctx = fakePixelCtx(10, { "No Environment": 50, Local: 10, Prod: 200, "Prod ▾": 200 });
  const envState = createEnvState();
  const environments: readonly Environment[] = [{ name: "Local", variables: [] }, { name: "Prod", variables: [] }];

  const [, , , envPicker] = barRowItems(fakeTab("http://x"), environments, envState, ctx);

  assert.deepEqual(envPicker!.layout.size, { Fixed: Math.ceil(200 + 4 * 10) });
});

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

test("below a minimum width, the URL field is the only item that shrinks -- the method dropdown, Send and environment picker keep their own full label", async () => {
  const h = await boot({ width: 55, height: 24 });
  try {
    h.clickText("ping"); // url: {{host}}/ping

    // The three fixed-width items -- `methodForm`'s own `SizeSpec` number,
    // `sendButton`'s, `envPicker`'s -- still paint their own full label...
    assert.equal(h.locateAll("GET ▾").length, 1);
    assert.equal(h.locateAll("[ Send ]").length, 1);
    assert.equal(h.locateAll("No Environment ▾").length, 1);

    // ...while the URL field, the row's only `1fr` share, has been
    // squeezed down to where it can no longer show its own value at all --
    // proof something had to give at this width, and it was `urlForm`,
    // never one of the three fixed items.
    assert.equal(h.locateAll("{{host}}/ping").length, 0);
  } finally {
    h.close();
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

    // Opening the picker drops a real list of every choice down below the
    // button, which stays in the bar.
    h.find({ id: envPickerButtonId(PING_TAB_ID) }).click();
    const list = h.find({ id: envPickerListId(PING_TAB_ID) });
    assert.deepEqual(list.rowTexts, ["No Environment", "Local", "Prod"]);
    assert.equal(h.find({ id: envPickerButtonId(PING_TAB_ID) }).get("label"), "No Environment ▾");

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

/** Starts a local `http.createServer` on an OS-assigned port -- no network access, per CLAUDE.md's own testing rule. */
function startServer(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ baseUrl: string; close(): Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("expected a port"));
        return;
      }
      resolve({
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((closeResolve) => server.close(() => closeResolve())),
      });
    });
  });
}

/** Polls (re-rendering each time) until `predicate` is true -- Send's own fetch settles on a real socket, off this synchronous call stack. */
async function waitFor(h: Harness, predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  for (;;) {
    h.refresh();
    if (predicate()) {
      return;
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(`timed out waiting for condition; last screen:\n${h.screen()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A one-request fixture collection over `environments` -- its request opens as `tab:0`. */
function collectionWithEnvironments(url: string, environments: Environment[]): Collection {
  return {
    name: "fixture",
    items: [{ kind: "request", name: "local request", seq: 1, method: "GET", url, params: [], headers: [], body: { mode: "none" } }],
    environments,
  };
}

/** The status bar's own line -- the one carrying its `Env:` segment. */
function statusLine(h: Harness): string {
  return h.screenLines().find((line) => line.includes("Env: ")) ?? "";
}

test("choosing the second of two environments applies it: bar, status bar, warning and Send all follow", async () => {
  const received: string[] = [];
  const server = await startServer((req, res) => {
    received.push(req.url ?? "");
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("pong");
  });
  const collection = collectionWithEnvironments("{{host}}/{{path}}", [
    { name: "First", variables: [{ name: "host", value: "http://first.invalid", enabled: true }] },
    {
      name: "Second",
      variables: [
        { name: "host", value: server.baseUrl, enabled: true },
        { name: "path", value: "ping", enabled: true },
      ],
    },
  ]);
  const h = await bootWide({ collection, height: 30 });
  try {
    h.clickText("local request");
    assert.ok(h.contains("`host`, `path` are not defined: choose an environment"));
    assert.ok(statusLine(h).includes("Env: No Environment"));

    // Open the picker and click the second environment where it painted --
    // a real hit-tested click, not a synthetic row event.
    h.find({ id: envPickerButtonId("tab:0") }).click();
    h.clickText("Second");

    assert.equal(h.exists({ id: envPickerListId("tab:0") }), false);
    assert.equal(h.find({ id: envPickerButtonId("tab:0") }).get("label"), "Second ▾");
    assert.ok(statusLine(h).includes("Env: Second"), statusLine(h));
    assert.equal(h.contains("not defined"), false);

    h.find({ id: sendButtonId("tab:0") }).click();
    await waitFor(h, () => h.contains("200 OK"));
    assert.deepEqual(received, ["/ping"]);
    assert.equal(h.contains("not defined"), false);

    // Re-opening the picker still lists, and paints, every choice.
    h.find({ id: envPickerButtonId("tab:0") }).click();
    assert.deepEqual(h.find({ id: envPickerListId("tab:0") }).rowTexts, ["No Environment", "First", "Second"]);
    for (const choice of ["No Environment", "First", "Second"]) {
      assert.ok(h.locateAll(choice).length > 0, `${choice} is not on screen:\n${h.screen()}`);
    }
  } finally {
    h.close();
    await server.close();
  }
});

test("the open picker paints every environment, not just the first rows, and the last one is clickable", async () => {
  const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"];
  const collection = collectionWithEnvironments("{{host}}/ping", names.map((name) => ({ name, variables: [{ name: "host", value: `http://${name}.test`, enabled: true }] })));
  const h = await bootWide({ collection, height: 30 });
  try {
    h.clickText("local request");
    h.find({ id: envPickerButtonId("tab:0") }).click();
    for (const choice of ["No Environment", ...names]) {
      assert.ok(h.locateAll(choice).length > 0, `${choice} is not on screen:\n${h.screen()}`);
    }

    h.clickText("Foxtrot");

    assert.equal(h.find({ id: envPickerButtonId("tab:0") }).get("label"), "Foxtrot ▾");
    assert.ok(statusLine(h).includes("Env: Foxtrot"), statusLine(h));
  } finally {
    h.close();
  }
});

test("clicking the picker's button again closes its list without changing the environment", async () => {
  const h = await bootWide();
  try {
    h.clickText("ping");
    h.find({ id: envPickerButtonId(PING_TAB_ID) }).click();
    assert.ok(h.exists({ id: envPickerListId(PING_TAB_ID) }));

    h.find({ id: envPickerButtonId(PING_TAB_ID) }).click();

    assert.equal(h.exists({ id: envPickerListId(PING_TAB_ID) }), false);
    assert.equal(h.find({ id: envPickerButtonId(PING_TAB_ID) }).get("label"), "No Environment ▾");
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
