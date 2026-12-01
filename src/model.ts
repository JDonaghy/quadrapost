/**
 * The typed shape of a Bruno collection, once `src/collection.ts` has loaded
 * it off disk. Nothing here is Bruno-on-disk shaped: it's the shape the rest
 * of quadrapost (sidebar, tabs, request/response panes) reads.
 */

/**
 * A single param or header row, each independently togglable in Bruno's UI.
 *
 * `description` is Bruno's own free-text note on a row, edited through the
 * Description column `kv_table.ts` paints alongside Name/Value. `@usebruno/
 * lang`'s `bruToJsonV2` already exposes it (a `@description(...)` annotation
 * on a `params`/`headers` row), so `src/collection.ts` loads it off disk when
 * present; quadrapost never writes to a `.bru` file, so an edit here lives
 * only in memory for the life of the open tab, same as every other edit this
 * module's own callers make.
 */
export interface KeyValuePair {
  name: string;
  value: string;
  enabled: boolean;
  description?: string;
}

/**
 * The body mode a request is set to, mirroring Bruno's `body:<mode>` block
 * names (`body:form-urlencoded` -> `formUrlEncoded`, `body:multipart-form` ->
 * `multipartForm`, the rest verbatim).
 */
export type BodyMode =
  | "none"
  | "json"
  | "text"
  | "xml"
  | "sparql"
  | "graphql"
  | "formUrlEncoded"
  | "multipartForm"
  | "file";

/** A request body: free text for the text-like modes, rows for the rest. */
export interface RequestBody {
  mode: BodyMode;
  /** Raw body text for `json`/`text`/`xml`/`sparql`, or the query text for `graphql`. Unset for every other mode. */
  content?: string;
  /** The rows for `formUrlEncoded`/`multipartForm`/`file`. Unset for every other mode. */
  fields?: KeyValuePair[];
}

/** A single HTTP request, parsed from one `.bru` file. */
export interface RequestNode {
  kind: "request";
  name: string;
  /** Position among sibling requests in the same folder; lower sorts first. */
  seq: number;
  method: string;
  url: string;
  params: KeyValuePair[];
  headers: KeyValuePair[];
  body: RequestBody;
}

/** A folder of requests and/or nested folders. */
export interface FolderNode {
  kind: "folder";
  name: string;
  items: CollectionItem[];
}

/** A `.bru` file that failed to parse. Carries the parser's message instead of throwing. */
export interface ErrorNode {
  kind: "error";
  name: string;
  message: string;
}

export type CollectionItem = RequestNode | FolderNode | ErrorNode;

/** One named environment: a set of variables, as defined under `environments/`. */
export interface Environment {
  name: string;
  variables: KeyValuePair[];
}

/** A whole loaded collection: its name, its request/folder tree, and its environments. */
export interface Collection {
  name: string;
  items: CollectionItem[];
  environments: Environment[];
}
