import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCollection } from "../src/collection.ts";
import type { CollectionItem, ErrorNode, FolderNode, RequestNode } from "../src/model.ts";

const FIXTURE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "collection");

function folder(items: CollectionItem[], name: string): FolderNode {
  const item = items.find((candidate) => candidate.name === name);
  assert.ok(item, `expected an item named ${name}`);
  assert.equal(item.kind, "folder");
  return item as FolderNode;
}

function request(items: CollectionItem[], name: string): RequestNode {
  const item = items.find((candidate) => candidate.name === name);
  assert.ok(item, `expected an item named ${name}`);
  assert.equal(item.kind, "request");
  return item as RequestNode;
}

test("collection name comes from bruno.json", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  assert.equal(collection.name, "bruno-testbench");
});

test("the tree nests folders and skips environments/ and collection.bru", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  const names = collection.items.map((item) => `${item.kind}:${item.name}`);
  assert.deepEqual(names, ["folder:echo", "folder:local", "folder:multipart", "request:ping"]);

  const echo = folder(collection.items, "echo");
  assert.equal(echo.items[0]?.kind, "folder");
  assert.equal(echo.items[0]?.name, "multiline");

  const multiline = folder(echo.items, "multiline");
  assert.equal(multiline.items.length, 1);
  assert.equal(multiline.items[0]?.name, "echo binary");
});

test("requests within a folder sort by seq, ties broken by name", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  const echo = folder(collection.items, "echo");
  // First item is the nested "multiline" folder; the rest are requests, ascending by seq.
  const requestNames = echo.items.slice(1).map((item) => item.name);
  assert.deepEqual(requestNames, [
    "echo bom json", // seq 1, tied with "echo numbers" below it alphabetically
    "echo numbers", // seq 1
    "echo json", // seq 2
    "echo plaintext", // seq 3
    "echo xml parsed", // seq 4
    "echo xml raw", // seq 5
    "echo xml parsed(self closing tags)", // seq 6
    "echo multipart", // seq 8
    "echo form-url-encoded", // seq 9
    "echo multipart via scripting", // seq 10
    "test echo any", // seq 11
    "test echo-any json", // seq 12
    "echo headers", // seq 13
    "echo default request headers", // seq 14
  ]);

  const multipart = folder(collection.items, "multipart");
  assert.deepEqual(multipart.items.map((item) => item.name), [
    "content-types-mixed-interpolation", // seq 1, tied with "multipart-mixed-form-data-parse" below it alphabetically
    "multipart-mixed-form-data-parse", // seq 1
    "multipart-mixed-form-data-file", // seq 3
  ]);
});

test("a request's name, method, url and seq come from its meta/http blocks", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  const ping = request(collection.items, "ping");
  assert.equal(ping.seq, 1);
  assert.equal(ping.method, "GET");
  assert.equal(ping.url, "{{host}}/ping");
});

test("enabled and disabled params and headers both show up, with their enabled flag", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  const local = folder(collection.items, "local");
  const req = request(local.items, "params and headers");

  assert.deepEqual(req.params, [
    { name: "q", value: "bruno", enabled: true, description: "the search query" },
    { name: "limit", value: "10", enabled: false },
  ]);
  assert.deepEqual(req.headers, [
    { name: "Accept", value: "application/json", enabled: true, description: "expected response content type" },
    { name: "X-Debug", value: "1", enabled: false },
  ]);
});

test("a corrupted .bru file becomes an error node instead of throwing", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  const local = folder(collection.items, "local");
  const broken = local.items.find((item) => item.name === "broken");
  assert.ok(broken);
  assert.equal(broken.kind, "error");
  assert.ok((broken as ErrorNode).message.length > 0);
});

test("each body mode carries its content or fields", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  const echo = folder(collection.items, "echo");

  const json = request(echo.items, "echo json");
  assert.deepEqual(json.body, { mode: "json", content: '{\n  "hello": "bruno"\n}' });

  const text = request(echo.items, "echo plaintext");
  assert.deepEqual(text.body, { mode: "text", content: "hello" });

  const xml = request(echo.items, "echo xml raw");
  assert.deepEqual(xml.body, { mode: "xml", content: "<hello><world>bruno</world></hello>" });

  const none = request(echo.items, "echo default request headers");
  assert.deepEqual(none.body, { mode: "none" });

  const formUrlEncoded = request(echo.items, "echo form-url-encoded");
  assert.equal(formUrlEncoded.body.mode, "formUrlEncoded");
  assert.deepEqual(formUrlEncoded.body.fields?.map((field) => field.name), [
    "form-data-key",
    "form-data-stringified-object",
    "key_1",
    "key_2",
    "key_1",
    "key_2",
  ]);

  const multipartForm = request(echo.items, "echo multipart");
  assert.equal(multipartForm.body.mode, "multipartForm");
  assert.deepEqual(
    multipartForm.body.fields?.map((field) => field.name),
    ["foo", "multiline", "form-data-key", "form-data-stringified-object", "file"],
  );

  const multiline = folder(echo.items, "multiline");
  const file = request(multiline.items, "echo binary");
  assert.deepEqual(file.body, { mode: "file", fields: [{ name: "file", value: "bruno.png", enabled: true }] });
});

test("environments are loaded from environments/*.bru, sorted by file name", async () => {
  const collection = await loadCollection(FIXTURE_ROOT);
  assert.deepEqual(collection.environments.map((env) => env.name), ["Local", "Prod"]);

  const local = collection.environments[0];
  assert.ok(local);
  const host = local.variables.find((variable) => variable.name === "host");
  assert.deepEqual(host, { name: "host", value: "http://localhost:8080", enabled: true });
  // vars:secret entries have no value on disk, but still show up by name.
  const secret = local.variables.find((variable) => variable.name === "github_client_secret");
  assert.deepEqual(secret, { name: "github_client_secret", value: "", enabled: true });

  const prod = collection.environments[1];
  assert.ok(prod);
  const prodHost = prod.variables.find((variable) => variable.name === "host");
  assert.deepEqual(prodHost, { name: "host", value: "https://testbench-sanity.usebruno.com", enabled: true });
});
