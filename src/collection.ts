import type { Dirent } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { bruToEnvJsonV2, bruToJsonV2 } from "@usebruno/lang";
import type {
  BodyMode,
  Collection,
  CollectionItem,
  Environment,
  ErrorNode,
  FolderNode,
  KeyValuePair,
  RequestBody,
  RequestNode,
} from "./model.ts";

const BODY_MODES: readonly BodyMode[] = [
  "none",
  "json",
  "text",
  "xml",
  "sparql",
  "graphql",
  "formUrlEncoded",
  "multipartForm",
  "file",
];

/** Loads a Bruno collection directory into the typed {@link Collection} model. Never throws: a `.bru` parse failure becomes an {@link ErrorNode} instead. */
export async function loadCollection(rootDir: string): Promise<Collection> {
  const name = await loadCollectionName(rootDir);
  const environments = await loadEnvironments(join(rootDir, "environments"));
  const items = await loadItems(rootDir, { isRoot: true });
  return { name, items, environments };
}

/** The collection's display name, from `bruno.json`'s `name` field; falls back to the directory name if the file is missing or unreadable. */
async function loadCollectionName(rootDir: string): Promise<string> {
  try {
    const raw = await readFile(join(rootDir, "bruno.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed) && typeof parsed.name === "string" && parsed.name.length > 0) {
      return parsed.name;
    }
  } catch {
    // Falls through to the directory name below.
  }
  return basename(rootDir);
}

/**
 * The folders/requests/error-nodes directly and transitively inside `dirPath`.
 * At the collection root, `environments/` is skipped here -- it's loaded
 * separately by {@link loadEnvironments} -- as is `collection.bru`, which
 * holds collection-level settings rather than a request. `folder.bru`, a
 * folder's own settings file, is skipped at every level for the same reason.
 */
async function loadItems(dirPath: string, options: { isRoot: boolean }): Promise<CollectionItem[]> {
  const entries = await readdir(dirPath, { withFileTypes: true });
  const folders: FolderNode[] = [];
  const leaves: { seq: number; node: RequestNode | ErrorNode }[] = [];

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (options.isRoot && entry.name === "environments") {
        continue;
      }
      const items = await loadItems(join(dirPath, entry.name), { isRoot: false });
      folders.push({ kind: "folder", name: entry.name, items });
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith(".bru")) {
      continue;
    }
    if (entry.name === "collection.bru" || entry.name === "folder.bru") {
      continue;
    }
    const node = await loadRequestFile(join(dirPath, entry.name), entry.name);
    leaves.push({ seq: node.kind === "request" ? node.seq : Number.MAX_SAFE_INTEGER, node });
  }

  folders.sort((a, b) => a.name.localeCompare(b.name));
  // Requests sort by seq within their folder; error nodes (no seq to sort by) sort after them, by name.
  leaves.sort((a, b) => a.seq - b.seq || a.node.name.localeCompare(b.node.name));

  return [...folders, ...leaves.map((leaf) => leaf.node)];
}

/** Parses one request `.bru` file into a {@link RequestNode}, or an {@link ErrorNode} if it can't be read or parsed. */
async function loadRequestFile(filePath: string, fileName: string): Promise<RequestNode | ErrorNode> {
  const name = fileName.slice(0, -".bru".length);
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    return { kind: "error", name, message: toMessage(error) };
  }
  let parsed: unknown;
  try {
    parsed = bruToJsonV2(raw);
  } catch (error) {
    return { kind: "error", name, message: toMessage(error) };
  }
  return toRequestNode(parsed, name);
}

function toRequestNode(parsed: unknown, fallbackName: string): RequestNode {
  const root = isRecord(parsed) ? parsed : {};
  const meta = isRecord(root.meta) ? root.meta : {};
  const http = isRecord(root.http) ? root.http : {};

  const name = typeof meta.name === "string" && meta.name.length > 0 ? meta.name : fallbackName;
  const seq = toSeq(meta.seq);
  const method = typeof http.method === "string" && http.method.length > 0 ? http.method.toUpperCase() : "GET";
  const url = typeof http.url === "string" ? http.url : "";
  const params = toKeyValueList(root.params);
  const headers = toKeyValueList(root.headers);
  const body = toRequestBody(http.body, root.body);

  return { kind: "request", name, seq, method, url, params, headers, body };
}

function toSeq(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === "string") {
    const value = Number(raw);
    if (Number.isFinite(value)) {
      return value;
    }
  }
  return 1;
}

function toBodyMode(raw: unknown): BodyMode {
  return typeof raw === "string" && (BODY_MODES as readonly string[]).includes(raw) ? (raw as BodyMode) : "none";
}

/** Builds a {@link RequestBody} from the parsed `http.body` mode name and the matching `body:<mode>` dictionary. */
function toRequestBody(modeRaw: unknown, bodyField: unknown): RequestBody {
  const mode = toBodyMode(modeRaw);
  const bodyRecord = isRecord(bodyField) ? bodyField : {};

  switch (mode) {
    case "json":
      return { mode, content: asString(bodyRecord.json) };
    case "text":
      return { mode, content: asString(bodyRecord.text) };
    case "xml":
      return { mode, content: asString(bodyRecord.xml) };
    case "sparql":
      return { mode, content: asString(bodyRecord.sparql) };
    case "graphql": {
      const graphql = isRecord(bodyRecord.graphql) ? bodyRecord.graphql : {};
      return { mode, content: asString(graphql.query) };
    }
    case "formUrlEncoded":
      return { mode, fields: toKeyValueList(bodyRecord.formUrlEncoded) };
    case "multipartForm":
      return { mode, fields: toKeyValueList(bodyRecord.multipartForm) };
    case "file":
      return { mode, fields: toFileFields(bodyRecord.file) };
    default:
      return { mode: "none" };
  }
}

/** Maps a parsed `params`/`headers`/form-body row list, dropping any row the parser left nameless. */
function toKeyValueList(raw: unknown): KeyValuePair[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: KeyValuePair[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== "string" || item.name.length === 0) {
      continue;
    }
    const pair: KeyValuePair = { name: item.name, value: stringifyValue(item.value), enabled: item.enabled !== false };
    if (typeof item.description === "string" && item.description.length > 0) {
      pair.description = item.description;
    }
    result.push(pair);
  }
  return result;
}

/**
 * Maps a parsed `body:file` row list. Unlike every other row kind, the
 * parser drops `name`/`value`/`enabled` from a file row and replaces them
 * with `filePath`/`selected`, so it needs its own mapping rather than
 * {@link toKeyValueList}.
 */
function toFileFields(raw: unknown): KeyValuePair[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: KeyValuePair[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.filePath !== "string" || item.filePath.length === 0) {
      continue;
    }
    result.push({ name: "file", value: item.filePath, enabled: item.selected !== false });
  }
  return result;
}

/** The environments defined under `environments/*.bru`, sorted by file name. A corrupted environment file is skipped rather than failing the whole collection load. */
async function loadEnvironments(environmentsDir: string): Promise<Environment[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(environmentsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files = entries
    .filter((entry): boolean => entry.isFile() && entry.name.endsWith(".bru"))
    .sort((a, b) => a.name.localeCompare(b.name));

  const environments: Environment[] = [];
  for (const file of files) {
    const name = file.name.slice(0, -".bru".length);
    try {
      const raw = await readFile(join(environmentsDir, file.name), "utf8");
      const parsed: unknown = bruToEnvJsonV2(raw);
      const variables = isRecord(parsed) ? toKeyValueList(parsed.variables) : [];
      environments.push({ name, variables });
    } catch {
      // A corrupted environment file has no error-node slot in the model (that's for the request
      // tree); skipping it just leaves that one environment out of the list.
    }
  }
  return environments;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function stringifyValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
