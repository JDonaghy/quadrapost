/**
 * The Body sub-tab: a mode selector, then whichever editor that mode needs
 * -- a multi-line `TextArea` for JSON/Text/XML, {@link renderKvTable} for
 * Form URL Encoded (the same key/value grid Params/Headers use), or a
 * plain notice for No Body. `request_pane.ts` owns which sub-tab is
 * showing; this module only builds the Body one's own content.
 *
 * Bruno highlights JSON syntax inside its body editor (CodeMirror,
 * underneath). The wire protocol has a matching widget --
 * `EditorEvent`/`MinimapEvent` exist in `wire.d.ts`'s own `UiEvent` union,
 * implying a real syntax-highlighting `Editor` primitive on the Rust side
 * -- but `@quadraui/node/app`'s `nodes.d.ts` builds no `Editor`/`Minimap`
 * node, and `@quadraui/node/testing` has no matching row/cell helpers
 * either, so there is nothing this layer can address even as the escape
 * hatch raw-wire-object passthrough `Renderable` otherwise allows (the
 * testing harness this project's own black-box tests depend on would have
 * no way to read it back). A plain `TextArea` -- genuinely multi-line and
 * editable, just not highlighted -- is this editor's honest fallback.
 * Reported upstream; see this issue's closing notes.
 */
import { Column, Select, Text, TextArea } from "@quadraui/node/app";
import type { Node } from "@quadraui/node/app";
import type { BodyMode, KeyValuePair, RequestBody } from "./model.ts";
import { renderKvTable } from "./kv_table.ts";

/** The modes this editor's own selector offers, in Bruno's own dropdown order. A request already set to a mode outside this list (`multipartForm`/`file`/`sparql`/`graphql` -- every one still loadable from a real `.bru` file) keeps that mode and its own content/fields rendered below; the selector just grows one extra entry for it so nothing is silently switched away. */
const BODY_MODE_CHOICES: ReadonlyArray<{ label: string; mode: BodyMode }> = [
  { label: "No Body", mode: "none" },
  { label: "JSON", mode: "json" },
  { label: "Text", mode: "text" },
  { label: "XML", mode: "xml" },
  { label: "Form URL Encoded", mode: "formUrlEncoded" },
];

/** The body modes whose content is free text, edited in the `TextArea`. */
const CONTENT_MODES: ReadonlySet<BodyMode> = new Set(["json", "text", "xml", "sparql", "graphql"]);
/** The body modes whose content is a key/value row list, edited with {@link renderKvTable}. */
const FIELDS_MODES: ReadonlySet<BodyMode> = new Set(["formUrlEncoded", "multipartForm", "file"]);

function modeLabel(mode: BodyMode): string {
  const known = BODY_MODE_CHOICES.find((choice) => choice.mode === mode);
  if (known !== undefined) {
    return known.label;
  }
  switch (mode) {
    case "multipartForm":
      return "Multipart Form";
    case "file":
      return "File";
    case "graphql":
      return "GraphQL Query";
    case "sparql":
      return "SPARQL Query";
    default:
      return mode;
  }
}

export function modeSelectId(idPrefix: string): string {
  return `${idPrefix}:body-mode`;
}

export function contentFieldId(idPrefix: string): string {
  return `${idPrefix}:body-content`;
}

export function bodyFieldsIdPrefix(idPrefix: string): string {
  return `${idPrefix}:body-fields`;
}

export const BODY_NONE_TEXT = "No body for this request.";

/**
 * `body` with its mode set to `mode`. Both `content` and `fields` keep
 * riding along regardless of which one `mode` actually reads, so flipping
 * JSON -> Form URL Encoded -> JSON, say, never loses what was typed in the
 * first mode just because the middle one never looked at it; whichever one
 * `mode` newly needs defaults to empty the first time it's touched.
 */
export function setBodyMode(body: RequestBody, mode: BodyMode): RequestBody {
  const content = body.content ?? (CONTENT_MODES.has(mode) ? "" : undefined);
  const fields = body.fields ?? (FIELDS_MODES.has(mode) ? [] : undefined);
  return { mode, content, fields };
}

export interface BodyEditorCallbacks {
  onModeChange(mode: BodyMode): void;
  onContentChange(content: string): void;
  onFieldsChange(fields: KeyValuePair[]): void;
}

/** Builds the Body sub-tab's own content: the mode selector, then that mode's editor. */
export function renderBodyEditor(body: RequestBody, idPrefix: string, callbacks: BodyEditorCallbacks): Node {
  const choices = BODY_MODE_CHOICES.some((choice) => choice.mode === body.mode)
    ? BODY_MODE_CHOICES
    : [...BODY_MODE_CHOICES, { label: modeLabel(body.mode), mode: body.mode }];
  const selectedIdx = Math.max(0, choices.findIndex((choice) => choice.mode === body.mode));

  const selector = Select(
    choices.map((choice) => choice.label),
    {
      id: modeSelectId(idPrefix),
      selectedIdx,
      size: "content",
      onChange: (idx) => {
        const chosen = choices[idx];
        if (chosen !== undefined) {
          callbacks.onModeChange(chosen.mode);
        }
      },
    },
  );

  let editor: Node;
  if (FIELDS_MODES.has(body.mode)) {
    editor = renderKvTable(body.fields ?? [], {
      idPrefix: bodyFieldsIdPrefix(idPrefix),
      onChange: callbacks.onFieldsChange,
    });
  } else if (CONTENT_MODES.has(body.mode)) {
    editor = TextArea(body.content ?? "", {
      id: contentFieldId(idPrefix),
      placeholder: body.mode === "json" ? "{}" : undefined,
      onChange: callbacks.onContentChange,
      size: "1fr",
    });
  } else {
    editor = Text(BODY_NONE_TEXT);
  }

  return Column([selector, editor]);
}
