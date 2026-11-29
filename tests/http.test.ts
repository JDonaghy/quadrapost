import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { interpolate, sendRequest } from "../src/http.ts";
import type { Environment, KeyValuePair, RequestBody } from "../src/model.ts";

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

function noHeaders(): KeyValuePair[] {
  return [];
}

function noBody(): RequestBody {
  return { mode: "none" };
}

// --- pure logic: interpolate ---

test("interpolate replaces a defined variable and leaves an undefined one untouched", () => {
  const environments: Environment[] = [{ name: "Local", variables: [{ name: "host", value: "http://localhost:8080", enabled: true }] }];
  assert.equal(interpolate("{{host}}/ping/{{missing}}", environments, "Local"), "http://localhost:8080/ping/{{missing}}");
  assert.equal(interpolate("{{host}}/ping", environments, null), "{{host}}/ping");
});

test("interpolate ignores a disabled variable of the same name", () => {
  const environments: Environment[] = [{ name: "Local", variables: [{ name: "host", value: "http://localhost:8080", enabled: false }] }];
  assert.equal(interpolate("{{host}}/ping", environments, "Local"), "{{host}}/ping");
});

// --- black-box: sendRequest against a real local server ---

test("sendRequest resolves a 200 JSON response with its status, headers, body and size", async () => {
  const server = await startServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  try {
    const sent = sendRequest({
      method: "GET",
      url: `${server.baseUrl}/ping`,
      headers: noHeaders(),
      body: noBody(),
      environments: [],
      activeEnvironmentName: null,
    });
    const result = await sent.result;
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.status, 200);
      assert.equal(result.statusText, "OK");
      assert.equal(result.bodyText, '{"ok":true}');
      assert.equal(result.sizeBytes, Buffer.byteLength('{"ok":true}'));
      assert.ok(result.headers.some((h) => h.name.toLowerCase() === "content-type" && h.value.includes("application/json")));
      assert.ok(result.elapsedMs >= 0);
    }
  } finally {
    await server.close();
  }
});

test("sendRequest resolves a 404 as a successful fetch, not a network error", async () => {
  const server = await startServer((req, res) => {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  });
  try {
    const sent = sendRequest({
      method: "GET",
      url: `${server.baseUrl}/missing`,
      headers: noHeaders(),
      body: noBody(),
      environments: [],
      activeEnvironmentName: null,
    });
    const result = await sent.result;
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.status, 404);
      assert.equal(result.bodyText, "not found");
    }
  } finally {
    await server.close();
  }
});

test("sendRequest reports a refused connection as an error result, never a throw", async () => {
  const server = await startServer((_req, res) => res.end());
  const deadUrl = server.baseUrl;
  await server.close(); // nothing listens on this port/address combination anymore

  const sent = sendRequest({
    method: "GET",
    url: `${deadUrl}/ping`,
    headers: noHeaders(),
    body: noBody(),
    environments: [],
    activeEnvironmentName: null,
  });
  const result = await sent.result;
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.cancelled, false);
    assert.match(result.message, /refused/i);
  }
});

test("abort() cancels an in-flight request with cancelled: true, not a thrown error", async () => {
  const server = await startServer((_req, res) => {
    setTimeout(() => res.end("too slow"), 2000);
  });
  try {
    const sent = sendRequest({
      method: "GET",
      url: `${server.baseUrl}/slow`,
      headers: noHeaders(),
      body: noBody(),
      environments: [],
      activeEnvironmentName: null,
    });
    sent.abort();
    const result = await sent.result;
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.cancelled, true);
    }
  } finally {
    await server.close();
  }
});

test("sendRequest skips a disabled header and interpolates an enabled one's value", async () => {
  const received: Record<string, string | undefined> = {};
  const server = await startServer((req, res) => {
    received.authorization = req.headers.authorization;
    received["x-debug"] = req.headers["x-debug"] as string | undefined;
    res.end("ok");
  });
  try {
    const environments: Environment[] = [{ name: "Local", variables: [{ name: "token", value: "secret-123", enabled: true }] }];
    const headers: KeyValuePair[] = [
      { name: "Authorization", value: "Bearer {{token}}", enabled: true },
      { name: "X-Debug", value: "1", enabled: false },
    ];
    const sent = sendRequest({
      method: "GET",
      url: `${server.baseUrl}/ping`,
      headers,
      body: noBody(),
      environments,
      activeEnvironmentName: "Local",
    });
    await sent.result;
    assert.equal(received.authorization, "Bearer secret-123");
    assert.equal(received["x-debug"], undefined);
  } finally {
    await server.close();
  }
});

test("sendRequest encodes a formUrlEncoded body and sets its own Content-Type", async () => {
  let bodyReceived = "";
  let contentTypeReceived = "";
  const server = await startServer((req, res) => {
    contentTypeReceived = req.headers["content-type"] ?? "";
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
    });
    req.on("end", () => {
      bodyReceived = data;
      res.end("ok");
    });
  });
  try {
    const body: RequestBody = { mode: "formUrlEncoded", fields: [{ name: "a", value: "1", enabled: true }, { name: "b", value: "2", enabled: false }] };
    const sent = sendRequest({
      method: "POST",
      url: `${server.baseUrl}/submit`,
      headers: noHeaders(),
      body,
      environments: [],
      activeEnvironmentName: null,
    });
    await sent.result;
    assert.equal(bodyReceived, "a=1");
    assert.equal(contentTypeReceived, "application/x-www-form-urlencoded");
  } finally {
    await server.close();
  }
});

test("sendRequest sends no body for GET even when the body mode isn't none", async () => {
  let gotBody = false;
  const server = await startServer((req, res) => {
    req.on("data", () => {
      gotBody = true;
    });
    req.on("end", () => res.end("ok"));
  });
  try {
    const sent = sendRequest({
      method: "GET",
      url: `${server.baseUrl}/ping`,
      headers: noHeaders(),
      body: { mode: "json", content: '{"a":1}' },
      environments: [],
      activeEnvironmentName: null,
    });
    await sent.result;
    assert.equal(gotBody, false);
  } finally {
    await server.close();
  }
});
