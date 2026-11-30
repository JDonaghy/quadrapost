import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { boot } from "./harness.ts";
import type { Harness } from "./harness.ts";
import { sendButtonId } from "../src/request_bar.ts";
import {
  cancelButtonId,
  errorTextId,
  responseBodyId,
  responseHeadersTableId,
  responseSubTabsId,
} from "../src/response_pane.ts";
import type { Collection, Environment, RequestNode } from "../src/model.ts";

const TAB_ID = "tab:0"; // the fixture collection below has exactly one root item, at path [0]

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

/** A one-request fixture collection whose request points at `url` -- `openRequest` below opens it as {@link TAB_ID}. */
function collectionFor(url: string, method = "GET"): Collection {
  const request: RequestNode = {
    kind: "request",
    name: "local request",
    seq: 1,
    method,
    url,
    params: [],
    headers: [],
    body: { mode: "none" },
  };
  return { name: "fixture", items: [request], environments: [] };
}

/**
 * {@link collectionFor}, plus a loaded (but, with "No Environment" the
 * default active choice, *not* selected) `environments` entry -- lets a
 * test prove a blocked Send genuinely never calls `sendRequest`, rather
 * than merely failing to resolve a host that was never reachable anyway:
 * if the unresolved-`{{var}}` guard in `src/app.ts`'s `handleSend` were
 * ever bypassed, this environment's own `host` would resolve to a real,
 * running server. A second, otherwise-unused environment keeps
 * `createApp`'s own "exactly one environment auto-selects it" startup
 * behaviour from picking `environment` for this test instead.
 */
function collectionWithUnselectedEnvironment(url: string, environment: Environment): Collection {
  return { ...collectionFor(url), environments: [environment, { name: "Unused", variables: [] }] };
}

/** `boot()`'s own default 80-col width truncates "local request" before its text is even on screen (the sidebar panel is a fixed 25% share) -- wide enough here for `clickText` to find it in full. */
function bootWide(collection: Collection): ReturnType<typeof boot> {
  return boot({ collection, width: 140, height: 30 });
}

function openRequest(h: Harness): void {
  h.clickText("local request");
}

/** Polls (re-rendering each time) until `predicate` is true -- the Send button's own fetch settles on a real socket, off this synchronous call stack, so a test can't just assert right after `.click()`. */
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

const SUB_TAB_INDEX = { body: 0, headers: 1, timeline: 2 } as const;

function openResponseSubTab(h: Harness, kind: keyof typeof SUB_TAB_INDEX): void {
  h.find({ id: responseSubTabsId(TAB_ID) }).tabs[SUB_TAB_INDEX[kind]]!.click();
}

/**
 * The Body sub-tab's own `TextDisplay`, reconstructed into plain text one
 * line at a time, each line's spans concatenated with no separator --
 * `Widget.text` (`@quadraui/node/testing`) instead joins every span (and
 * every line) with a space, which would put one between adjacent spans/
 * lines that have none in the real rendered text, the same gap
 * `request_bar.test.ts`'s own `previewText` works around for a single line.
 */
function bodyText(h: Harness): string {
  const lines = h.find({ id: responseBodyId(TAB_ID) }).descriptor.lines as Array<{ spans: Array<{ text: string }> }>;
  return lines.map((line) => line.spans.map((span) => span.text).join("")).join("\n");
}

// --- black-box: Send -> response pane, against a real local server ---

test("a 200 JSON response shows its status badge, elapsed time, size and a pretty-printed body", async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, count: 2 }));
  });
  const h = await bootWide(collectionFor(`${server.baseUrl}/ping`));
  try {
    openRequest(h);
    assert.equal(h.contains("Send a request"), true);

    h.find({ id: sendButtonId(TAB_ID) }).click();
    await waitFor(h, () => h.contains("200 OK"));

    assert.ok(h.contains("200 OK"));
    assert.match(h.screen(), /\d+ ms/);
    assert.match(h.screen(), /\d+(\.\d+)? B/);

    openResponseSubTab(h, "body");
    const text = bodyText(h);
    assert.ok(text.includes('"ok": true'));
    assert.ok(text.includes('"count": 2'));
  } finally {
    h.close();
    await server.close();
  }
});

test("a 404 response shows its own status badge rather than being treated as a failure", async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  });
  const h = await bootWide(collectionFor(`${server.baseUrl}/missing`));
  try {
    openRequest(h);
    h.find({ id: sendButtonId(TAB_ID) }).click();
    await waitFor(h, () => h.contains("404"));

    assert.ok(h.contains("404 Not Found"));
    openResponseSubTab(h, "body");
    assert.ok(bodyText(h).includes("not found"));
  } finally {
    h.close();
    await server.close();
  }
});

test("response headers are listed on the Headers sub-tab", async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/plain", "X-Test-Header": "hello-value" });
    res.end("ok");
  });
  const h = await bootWide(collectionFor(`${server.baseUrl}/ping`));
  try {
    openRequest(h);
    h.find({ id: sendButtonId(TAB_ID) }).click();
    await waitFor(h, () => h.contains("200 OK"));

    openResponseSubTab(h, "headers");
    const table = h.find({ id: responseHeadersTableId(TAB_ID) });
    assert.ok(table.rowTexts.some((text) => text.includes("x-test-header") && text.includes("hello-value")));
  } finally {
    h.close();
    await server.close();
  }
});

test("a ~2 MB body renders in full with a scrollbar, pretty-printed and highlighted line by line", async () => {
  // `TextDisplayOptions` (`@quadraui/node/app`) exposes `showScrollbar` but
  // no `hasFocus`/`autoScroll` override, and `@quadraui/node/testing`'s own
  // `EVENT_SCOPES` has no `text_display` entry -- confirmed against a
  // running harness, neither a focus-scoped key nor a real mouse-wheel
  // `Scroll` dispatch moves this pane's own rendered window off the tail
  // it defaults to. So this asserts what the scrollbar itself genuinely
  // proves (`show_scrollbar: true`, a real capability, not a stand-in) and
  // that the full ~2 MB body survived pretty-printing/highlighting intact,
  // rather than a scroll interaction this layer can't drive or observe.
  // Reported upstream; see this issue's closing notes.
  // A single long string field, not a deep object tree: this keeps the
  // pretty-printed body to a handful of lines (one of them ~2 MB long)
  // instead of hundreds of thousands, so highlighting/rendering it stays
  // fast -- the fixture's own size is what this issue's acceptance cares
  // about, not how many lines it happens to pretty-print into.
  const payload = JSON.stringify({ blob: "x".repeat(2.2 * 1024 * 1024) });
  assert.ok(Buffer.byteLength(payload) > 2 * 1024 * 1024, "fixture body should be at least 2 MB");

  const server = await startServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(payload);
  });
  const h = await bootWide(collectionFor(`${server.baseUrl}/big`));
  try {
    openRequest(h);
    h.find({ id: sendButtonId(TAB_ID) }).click();
    await waitFor(h, () => h.contains("200 OK"), 10000);

    // "Body" is already the default active sub-tab -- no click needed, and
    // every full render of this ~2 MB body is costly enough (confirmed
    // against a running harness) that this test avoids triggering a second
    // one just to switch to a tab that's already showing.
    const bodyWidget = h.find({ id: responseBodyId(TAB_ID) });
    assert.equal(bodyWidget.get("show_scrollbar"), true);

    const text = bodyText(h);
    assert.ok(text.startsWith("{"), "pretty-printed body should still be the same JSON object");
    assert.ok(text.includes('"blob": "' + "x".repeat(100)));
    assert.equal(text.trimEnd().endsWith("}"), true);
    assert.ok(Buffer.byteLength(text) > 2 * 1024 * 1024, "the full body should have rendered, not a truncated preview");
  } finally {
    h.close();
    await server.close();
  }
});

test("Send with an unresolved {{var}} shows the warning in the response pane and makes no HTTP call", async () => {
  let requestCount = 0;
  const server = await startServer((_req, res) => {
    requestCount += 1;
    res.end("ok");
  });
  // `host` resolves to this very server under "Local" -- but "Local" is
  // never selected (the default "No Environment" stays active), so a
  // correct guard blocks Send before `host` would have resolved to
  // something real and reachable.
  const collection = collectionWithUnselectedEnvironment("{{host}}/ping", {
    name: "Local",
    variables: [{ name: "host", value: server.baseUrl, enabled: true }],
  });
  const h = await bootWide(collection);
  try {
    openRequest(h);
    assert.equal(h.contains("Send a request"), true);

    h.find({ id: sendButtonId(TAB_ID) }).click();

    assert.ok(h.contains("`host` is not defined: choose an environment"));
    assert.equal(h.find({ id: errorTextId(TAB_ID) }).text, "`host` is not defined: choose an environment");

    // Nothing async was started, but give an accidental one a moment to
    // land before trusting a zero count.
    await new Promise((resolve) => setTimeout(resolve, 50));
    h.refresh();
    assert.equal(requestCount, 0);
  } finally {
    h.close();
    await server.close();
  }
});

test("a refused connection shows an error state instead of crashing", async () => {
  const server = await startServer((_req, res) => res.end());
  const deadUrl = server.baseUrl;
  await server.close(); // nothing listens here anymore

  const h = await bootWide(collectionFor(`${deadUrl}/ping`));
  try {
    openRequest(h);
    h.find({ id: sendButtonId(TAB_ID) }).click();
    await waitFor(h, () => h.contains("Error"));

    assert.ok(h.contains("Error"));
    assert.match(h.screen(), /refused/i);
  } finally {
    h.close();
  }
});

test("Cancel aborts an in-flight request, leaving the pane in a cancelled state", async () => {
  const server = await startServer((_req, res) => {
    setTimeout(() => res.end("too slow"), 2000);
  });
  const h = await bootWide(collectionFor(`${server.baseUrl}/slow`));
  try {
    openRequest(h);
    h.find({ id: sendButtonId(TAB_ID) }).click();
    await waitFor(h, () => h.exists({ id: cancelButtonId(TAB_ID) }));

    h.find({ id: cancelButtonId(TAB_ID) }).click();
    await waitFor(h, () => h.contains("Cancelled"));

    assert.ok(h.contains("Cancelled"));
  } finally {
    h.close();
    await server.close();
  }
});
