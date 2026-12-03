import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { boot } from "./harness.ts";
import type { Harness } from "./harness.ts";
import { SHELL_SPLIT_ID, orientationToggleButtonId, responseSplitId } from "../src/layout.ts";
import { sendButtonId } from "../src/request_bar.ts";
import { STATUS_BAR_ID } from "../src/status_bar.ts";
import type { Collection, RequestNode } from "../src/model.ts";

const PING_TAB_ID = "tab:3";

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

/** A one-request fixture collection whose request points at `url`, opened at path `[0]` -- `tab:0`. */
function collectionFor(url: string): Collection {
  const request: RequestNode = {
    kind: "request",
    name: "local request",
    seq: 1,
    method: "GET",
    url,
    params: [],
    headers: [],
    body: { mode: "none" },
  };
  return { name: "status bar fixture", items: [request], environments: [{ name: "Local", variables: [] }] };
}

/** Two requests, opened at `[0]` (`tab:0`) and `[1]` (`tab:1`) -- for a test that sends from one tab, then switches to the other. */
function twoRequestCollection(): Collection {
  const requestA: RequestNode = {
    kind: "request",
    name: "request a",
    seq: 1,
    method: "POST",
    url: "{{missing}}/a",
    params: [],
    headers: [],
    body: { mode: "none" },
  };
  const requestB: RequestNode = {
    kind: "request",
    name: "request b",
    seq: 2,
    method: "GET",
    url: "https://example.test/b",
    params: [],
    headers: [],
    body: { mode: "none" },
  };
  return { name: "status bar fixture", items: [requestA, requestB], environments: [] };
}

/** Polls (re-rendering each time) until `predicate` is true -- a real socket settles off this call stack. */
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

// --- black-box: resizable splits remember their dragged ratio ---

test("dragging the sidebar | main split moves its divider and the new ratio survives a re-render", async () => {
  const h = await boot();
  try {
    const before = h.find({ id: SHELL_SPLIT_ID });
    assert.equal(before.role, "split");

    before.dragDivider(0.6);
    const after = h.find({ id: SHELL_SPLIT_ID });
    assert.ok(Math.abs((after.ratio ?? -1) - 0.6) < 0.001, `expected ~0.6, got ${after.ratio}`);

    // A later, unrelated render (opening a tab) doesn't reset it: the ratio
    // lives in the engine's own widget-state store, keyed by this stable id.
    h.clickText("ping");
    const ratioAfterOpen = h.find({ id: SHELL_SPLIT_ID }).ratio ?? -1;
    assert.ok(Math.abs(ratioAfterOpen - 0.6) < 0.001, `expected ~0.6, got ${ratioAfterOpen}`);
  } finally {
    h.close();
  }
});

test("dragging the request | response split moves its own divider, independent of the shell split", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    const splitId = responseSplitId(PING_TAB_ID);
    const before = h.find({ id: splitId });
    assert.equal(before.role, "split");

    before.dragDivider(0.75);
    const draggedRatio = h.find({ id: splitId }).ratio ?? -1;
    assert.ok(Math.abs(draggedRatio - 0.75) < 0.001, `expected ~0.75, got ${draggedRatio}`);
    // The shell split's own ratio, a different widget id, is untouched: it's
    // still at its own default (~0.25), not dragged along to ~0.75.
    const shellRatio = h.find({ id: SHELL_SPLIT_ID }).ratio ?? -1;
    assert.ok(Math.abs(shellRatio - 0.25) < 0.001, `expected shell split ~0.25, got ${shellRatio}`);
  } finally {
    h.close();
  }
});

// --- black-box: the request | response orientation toggle ---

test("the orientation toggle switches the request | response split between side-by-side and stacked", async () => {
  const h = await boot();
  try {
    h.clickText("ping");
    const splitId = responseSplitId(PING_TAB_ID);
    assert.equal(h.find({ id: splitId }).get("orientation"), "horizontal");
    assert.ok(h.contains("Layout: Stacked"));

    h.find({ id: orientationToggleButtonId(PING_TAB_ID) }).click();
    assert.equal(h.find({ id: splitId }).get("orientation"), "vertical");
    assert.ok(h.contains("Layout: Side by side"));

    // The toggle is one shared preference: a second open tab picks it up too.
    h.clickText("multipart");
    h.find({ id: "sidebar:tree" }).row({ text: "multipart-mixed-form-data-file" }).click();
    const otherSplit = h
      .findAll({ role: "split", includeHidden: true })
      .find((widget) => widget.id !== null && widget.id !== splitId && widget.id.endsWith(":response-split"));
    assert.ok(otherSplit !== undefined, "expected a second tab's own response split");
    assert.equal(otherSplit?.get("orientation"), "vertical");

    h.find({ id: orientationToggleButtonId(PING_TAB_ID), includeHidden: true }).click();
    assert.equal(h.find({ id: splitId, includeHidden: true }).get("orientation"), "horizontal");
  } finally {
    h.close();
  }
});

test("the layout toggle is no wider than its own label -- a click past it doesn't flip the orientation", async () => {
  const h = await boot({ width: 100, height: 30 });
  try {
    h.clickText("ping");
    const splitId = responseSplitId(PING_TAB_ID);
    const toggleRow = h.screenLines().findIndex((line) => line.includes("[ Layout: Stacked ]"));
    assert.notEqual(toggleRow, -1, "expected the toggle's own row to paint \"[ Layout: Stacked ]\"");
    const labelStart = h.screenLines()[toggleRow]!.indexOf("[ Layout: Stacked ]");
    const labelEnd = labelStart + "[ Layout: Stacked ]".length - 1;

    // Clicking a few columns past the label's own closing bracket, still on
    // its row, must not hit the toggle at all -- if it did, the toggle's
    // own clickable (and, on a real backend, painted) region would still
    // reach past its label, the "full-width banner" this issue reported.
    h.clickAt(labelEnd + 5, toggleRow);
    assert.equal(h.find({ id: splitId }).get("orientation"), "horizontal", "a click past the label's own closing bracket flipped the orientation");

    // Clicking inside the label itself still works.
    h.clickAt(labelStart + 2, toggleRow);
    assert.equal(h.find({ id: splitId }).get("orientation"), "vertical", "a click on the label itself didn't flip the orientation");
  } finally {
    h.close();
  }
});

// --- black-box: the request pane sits directly under the request bar ---

/** The screen row (`y`) `text` first painted on, or throws -- `Harness.locateAll`'s own return shape (`[x, y]` pairs, in reading order) makes `[0][1]` this row. */
function firstRow(h: Harness, text: string): number {
  const matches = h.locateAll(text);
  if (matches.length === 0) {
    throw new Error(`"${text}" never painted; screen:\n${h.screen()}`);
  }
  return matches[0]![1];
}

for (const [width, height] of [
  [160, 45],
  [100, 30],
] as const) {
  test(`the sub-tab strip sits directly under the request bar, not rows below it, at ${width}x${height}`, async () => {
    const h = await boot({ width, height });
    try {
      h.clickText("ping");
      const barRow = firstRow(h, "GET ▾");
      const subTabRow = firstRow(h, "Params");
      // One row for the bar itself and one for the unresolved-`{{var}}`
      // warning line below it (shown here: `ping`'s own `{{host}}` is
      // undefined under "No Environment"), plus the request bar's 4px gap
      // and bottom padding, which a terminal rounds up to a full row each.
      // Nothing like the ~18 blank rows this strip used to sit under.
      const gap = subTabRow - barRow;
      assert.ok(
        gap >= 2 && gap <= 4,
        `expected the sub-tab strip 2-4 rows below the request bar (bar, warning line, spacing), got a gap of ${gap} rows`,
      );
    } finally {
      h.close();
    }
  });
}

// --- black-box: the status bar ---

for (const [width, height] of [
  [160, 45],
  [100, 30],
] as const) {
  test(`the status bar leaves a gap before the app name, not "...quadrapost", at ${width}x${height}`, async () => {
    const h = await boot({ width, height });
    try {
      h.clickText("ping");
      h.find({ id: sendButtonId(PING_TAB_ID) }).click();

      assert.ok(h.contains(" quadrapost"), `expected a gap before "quadrapost"; screen:\n${h.screen()}`);
      assert.equal(h.contains("Errorquadrapost"), false);
    } finally {
      h.close();
    }
  });
}

test("the status bar shows the collection name and the active environment", async () => {
  const h = await boot();
  try {
    const bar = h.find({ id: STATUS_BAR_ID });
    assert.ok(bar.textOf("left_segments").includes("bruno-testbench"));
    assert.ok(bar.textOf("left_segments").includes("No Environment"));
  } finally {
    h.close();
  }
});

test("the status bar shows the last request's settled timing", async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  const h = await boot({ collection: collectionFor(`${server.baseUrl}/ping`), width: 140, height: 30 });
  try {
    assert.equal(h.contains("Sent GET"), false);

    h.clickText("local request");
    h.find({ id: sendButtonId("tab:0") }).click();
    assert.ok(h.find({ id: STATUS_BAR_ID }).textOf("right_segments").includes("Sending"));

    await waitFor(h, () => h.find({ id: STATUS_BAR_ID }).textOf("right_segments").includes("200 OK"));
    const rightText = h.find({ id: STATUS_BAR_ID }).textOf("right_segments");
    assert.ok(rightText.includes(`Sent GET ${server.baseUrl}/ping`));
    assert.match(rightText, /\d+ ms/);
  } finally {
    h.close();
    await server.close();
  }
});

test("closing the tab a settled request was sent from doesn't leave the status bar stuck on \"Sending…\"", async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  const h = await boot({ collection: collectionFor(`${server.baseUrl}/ping`), width: 140, height: 30 });
  try {
    h.clickText("local request");
    h.find({ id: sendButtonId("tab:0") }).click();
    await waitFor(h, () => h.find({ id: STATUS_BAR_ID }).textOf("right_segments").includes("200 OK"));

    // Close the tab the settled request was sent from -- its own
    // `TabResponseState` is dropped, but the status bar's "last request"
    // summary must survive that, not fall back to a stale "Sending…".
    h.press("w", { ctrl: true });

    const rightText = h.find({ id: STATUS_BAR_ID }).textOf("right_segments");
    assert.ok(rightText.includes("200 OK"), `expected settled status to survive the tab closing, got: ${rightText}`);
    assert.ok(!rightText.includes("Sending"), `status bar stuck on "Sending…" after closing the tab, got: ${rightText}`);
  } finally {
    h.close();
    await server.close();
  }
});

test("switching to a different tab hides the previous tab's last-send status, not just the request it belongs to", async () => {
  const h = await boot({ collection: twoRequestCollection(), width: 140, height: 30 });
  try {
    // "request a"'s `{{missing}}` is never defined (no environment at
    // all), so `handleSend` settles it synchronously into "Error" -- no
    // server, no `waitFor`, needed to see its final status.
    h.clickText("request a");
    h.find({ id: sendButtonId("tab:0") }).click();
    assert.ok(h.find({ id: STATUS_BAR_ID }).textOf("right_segments").includes("Error"));

    // Switching to "request b" -- a tab that never sent anything -- must
    // hide "request a"'s stale status, not show its "Error" next to a
    // request nobody just sent.
    h.clickText("request b");
    const rightText = h.find({ id: STATUS_BAR_ID }).textOf("right_segments");
    assert.equal(rightText.includes("Sent"), false, `expected no last-send status on an untouched tab, got: ${rightText}`);

    // Switching back shows it again -- it belongs to "request a", not
    // gone for good.
    h.clickText("request a");
    assert.ok(h.find({ id: STATUS_BAR_ID }).textOf("right_segments").includes("Error"));
  } finally {
    h.close();
  }
});
