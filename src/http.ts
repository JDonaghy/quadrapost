/**
 * Performs one request with Node's own `fetch` -- interpolating `{{var}}`
 * tokens against the active environment, skipping every disabled param/
 * header (a disabled param never reaches here at all: `tab.url`'s own query
 * string is already enabled-rows-only, kept in sync by `request_pane.ts`'s
 * `urlWithParams`), and building the body from `RequestBody.mode`.
 *
 * `sendRequest` never blocks: it kicks the `fetch` off and returns
 * immediately with a `Promise` the caller awaits on its own time, plus an
 * `abort()` to cancel it mid-flight -- the same shape `src/app.ts`'s
 * `handleSend` needs to keep the UI responsive while a request is in
 * flight (see that module's own doc for how it wakes a live session once
 * the promise settles). This module renders nothing and knows nothing
 * about `AppState`/`RequestPaneTabState` -- it only turns one
 * {@link HttpRequestInput} into one {@link HttpResult}.
 */
import type { Environment, KeyValuePair, RequestBody } from "./model.ts";

const TEMPLATE_TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;

/**
 * `text` with every `{{name}}` token replaced by `name`'s own value in the
 * active environment (`environments`/`activeName`, the same pair
 * `src/env.ts`'s `isVariableDefined` takes) -- a token naming an undefined
 * variable, or `activeName: null`, is left exactly as written, the same
 * "honestly unresolved" choice `src/request_bar.ts`'s own highlighting
 * already makes for it.
 */
export function interpolate(text: string, environments: readonly Environment[], activeName: string | null): string {
  if (activeName === null) {
    return text;
  }
  const environment = environments.find((candidate) => candidate.name === activeName);
  if (environment === undefined) {
    return text;
  }
  return text.replace(TEMPLATE_TOKEN, (match, name: string) => {
    const variable = environment.variables.find((candidate) => candidate.name === name && candidate.enabled);
    return variable === undefined ? match : variable.value;
  });
}

/** The body modes whose content is free text, sent as-is (after interpolation). */
const CONTENT_MODES: ReadonlySet<string> = new Set(["json", "text", "xml", "sparql", "graphql"]);
/** The body modes whose content is a key/value row list, sent form-encoded. */
const FIELDS_MODES: ReadonlySet<string> = new Set(["formUrlEncoded", "multipartForm", "file"]);

/** Methods `fetch` refuses a body on -- sending one throws `TypeError: Request with GET/HEAD method cannot have body`. */
const BODYLESS_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

export interface HttpRequestInput {
  method: string;
  /** Already interpolated-free (raw, as typed/synced from Params) -- this module interpolates it itself. */
  url: string;
  headers: readonly KeyValuePair[];
  body: RequestBody;
  environments: readonly Environment[];
  activeEnvironmentName: string | null;
}

export interface HttpResponseHeader {
  name: string;
  value: string;
}

export interface HttpSuccessResult {
  ok: true;
  status: number;
  statusText: string;
  headers: HttpResponseHeader[];
  bodyText: string;
  elapsedMs: number;
  sizeBytes: number;
}

export interface HttpErrorResult {
  ok: false;
  /** `true` for `abort()`'s own `AbortError` -- a cancelled request, not a network failure. */
  cancelled: boolean;
  message: string;
  elapsedMs: number;
}

export type HttpResult = HttpSuccessResult | HttpErrorResult;

export interface SentRequest {
  result: Promise<HttpResult>;
  /** Aborts the in-flight request -- its `result` then resolves to a `cancelled: true` {@link HttpErrorResult}, never rejects. */
  abort(): void;
}

function contentTypeFor(mode: RequestBody["mode"]): string | undefined {
  switch (mode) {
    case "json":
    case "graphql":
      return "application/json";
    case "xml":
      return "application/xml";
    case "text":
    case "sparql":
      return "text/plain";
    case "formUrlEncoded":
      return "application/x-www-form-urlencoded";
    default:
      return undefined;
  }
}

function buildBody(body: RequestBody, interp: (text: string) => string): string | FormData | undefined {
  if (CONTENT_MODES.has(body.mode)) {
    return interp(body.content ?? "");
  }
  if (body.mode === "formUrlEncoded") {
    const params = new URLSearchParams();
    for (const field of body.fields ?? []) {
      if (field.enabled) {
        params.append(interp(field.name), interp(field.value));
      }
    }
    return params.toString();
  }
  if (body.mode === "multipartForm") {
    // No file-path field exists on `RequestBody`/`KeyValuePair` to read an
    // actual file's bytes from (`src/model.ts`'s own `RequestBody.fields`
    // is a plain key/value row, same as a form-url-encoded row) -- a text
    // field is this mode's honest approximation of what Bruno can attach.
    const form = new FormData();
    for (const field of body.fields ?? []) {
      if (field.enabled) {
        form.append(interp(field.name), interp(field.value));
      }
    }
    return form;
  }
  // "none"/"file": no body this module can honestly build.
  return undefined;
}

/** A thrown `fetch` failure's own one-line description -- a refused connection, an unresolved host, or whatever Node's own `Error.message` says when neither matches. */
function describeNetworkError(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as { cause?: unknown }).cause;
    if (typeof cause === "object" && cause !== null && "code" in cause) {
      const code = (cause as { code?: unknown }).code;
      if (code === "ECONNREFUSED") {
        return "Connection refused.";
      }
      if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
        return "Could not resolve host.";
      }
      if (code === "ETIMEDOUT") {
        return "Request timed out.";
      }
    }
    return err.message;
  }
  return String(err);
}

/**
 * Starts `input`'s request and returns immediately -- see this module's own
 * doc for the shape and ordering guarantees `src/app.ts`'s `handleSend`
 * relies on. `result` always resolves (never rejects): a thrown `fetch`
 * failure (refused, DNS, timeout, or `abort()`) is caught and turned into
 * an {@link HttpErrorResult} instead.
 */
export function sendRequest(input: HttpRequestInput): SentRequest {
  const interp = (text: string) => interpolate(text, input.environments, input.activeEnvironmentName);
  const controller = new AbortController();
  const url = interp(input.url);
  const method = input.method.toUpperCase();

  const headerEntries: [string, string][] = [];
  for (const header of input.headers) {
    if (header.enabled) {
      headerEntries.push([interp(header.name), interp(header.value)]);
    }
  }

  const bodylessMethod = BODYLESS_METHODS.has(method) || input.body.mode === "none";
  const body = bodylessMethod ? undefined : buildBody(input.body, interp);
  const contentType = contentTypeFor(input.body.mode);
  if (body !== undefined && contentType !== undefined && !headerEntries.some(([name]) => name.toLowerCase() === "content-type")) {
    headerEntries.push(["Content-Type", contentType]);
  }

  const startedAt = Date.now();
  const result: Promise<HttpResult> = fetch(url, { method, headers: headerEntries, body, signal: controller.signal })
    .then(async (response) => {
      const bodyText = await response.text();
      const headers: HttpResponseHeader[] = [];
      response.headers.forEach((value, name) => {
        headers.push({ name, value });
      });
      return {
        ok: true,
        status: response.status,
        statusText: response.statusText,
        headers,
        bodyText,
        elapsedMs: Date.now() - startedAt,
        sizeBytes: Buffer.byteLength(bodyText, "utf8"),
      } satisfies HttpSuccessResult;
    })
    .catch((err: unknown) => {
      const cancelled = err instanceof Error && err.name === "AbortError";
      return {
        ok: false,
        cancelled,
        message: cancelled ? "Request cancelled." : describeNetworkError(err),
        elapsedMs: Date.now() - startedAt,
      } satisfies HttpErrorResult;
    });

  return { result, abort: () => controller.abort() };
}
