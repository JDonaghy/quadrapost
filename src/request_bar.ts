/**
 * The request bar: the method dropdown, URL input and Send button above
 * the active tab's own content, plus the environment picker at the top
 * right -- `tabs.ts`'s `renderTabs` calls `callbacks.renderContent(tab)`
 * for the active tab's own content area, and `src/app.ts` supplies
 * {@link renderRequestBar} as that callback, so this module owns the
 * method/URL/Send/environment UI without `tabs.ts` knowing anything about
 * it. `OpenTab.method`/`OpenTab.url` (both in `tabs.ts`) are this bar's own
 * edited state -- same "edits stay in memory, never written back to the
 * `.bru` file" rule `tabs.ts`'s own URL placeholder already followed, now
 * extended to the method.
 *
 * A `{{name}}` token in the URL is meant to be visibly highlighted --
 * defined in the active environment vs. not -- right inside the editable
 * field. `TextInputField`'s own `value` (like every other editable field
 * kind's) is a plain `string`, never a `StyledText`: `_FieldKindTextInput`
 * on the wire carries no span data at all, unlike `_FieldKindReadOnly`
 * (`value: StyledText`) or `_FieldKindDropdown` (`options: StyledText[]`),
 * and quadraui-node's app layer exposes no field kind, and no standalone
 * leaf either, for an *editable* single line with per-character styling.
 * So the edit field itself stays plain (this issue's honest fallback), and
 * {@link highlightedUrl}'s colouring instead paints a read-only preview
 * line right below it, built from `TextDisplay` -- a real quadraui widget
 * that genuinely supports `StyledText` spans, not a hand-drawn stand-in.
 * Reported upstream; see this issue's closing notes.
 *
 * Send fires on its own button, or on `Ctrl+Enter` while focus is
 * somewhere that doesn't bind a bare `Enter` to its own action --
 * `isSendShortcut` is read in `src/app.ts`'s `onEvent` escape hatch, the
 * same way `tabs.ts`'s own shortcuts are. `TextInputField`'s `Enter`-to-
 * submit and `Tree`'s `Enter`-to-activate both claim a bare `Enter`
 * outright and never look at its modifiers, so `Ctrl+Enter` while the URL
 * field itself holds focus never reaches this escape hatch at all -- it
 * commits the field like a plain `Enter` would. Reported upstream
 * alongside the span-highlighting gap above; the Send button is this
 * shortcut's only fully reliable trigger today.
 */
import { Button, Column, DropdownField, Form, Row, Select, TextDisplay, TextInputField } from "@quadraui/node/app";
import type { Node } from "@quadraui/node/app";
import type { Color, StyledSpan, StyledText } from "@quadraui/node/wire";
import { activeEnvironmentIndex, environmentChoices, isVariableDefined } from "./env.ts";
import type { EnvState } from "./env.ts";
import type { Environment } from "./model.ts";
import type { OpenTab, ParsedKeyPress } from "./tabs.ts";

/** The methods Bruno's own method dropdown offers, in that order. */
export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"] as const;

export function methodFormId(tabId: string): string {
  return `${tabId}:method-form`;
}

export function methodFieldId(tabId: string): string {
  return `${tabId}:method-field`;
}

export function urlFormId(tabId: string): string {
  return `${tabId}:url-form`;
}

export function urlFieldId(tabId: string): string {
  return `${tabId}:url-field`;
}

export function urlPreviewId(tabId: string): string {
  return `${tabId}:url-preview`;
}

export function sendButtonId(tabId: string): string {
  return `${tabId}:send`;
}

/**
 * The environment picker's own wire id, scoped by tab -- even though the
 * environment it sets is global app state (`EnvState`), every open tab's
 * own request bar is built into the wire tree regardless of which one is
 * active (`Tabs`/`Tab` holds every tab's content, not just the shown
 * one's), so a single shared id across them collides as a duplicate leaf.
 */
export function envSelectId(tabId: string): string {
  return `${tabId}:env-select`;
}

/** The colour a defined `{{var}}` token's span paints -- a calm, affirmative green, distinct from any method badge colour `sidebar.ts` uses. */
const DEFINED_VAR_COLOR: Color = { r: 86, g: 182, b: 139, a: 255 };
/** The colour an undefined `{{var}}` token's span paints, also underlined -- unmissable the way Bruno's own red squiggly-ish treatment is. */
const UNDEFINED_VAR_COLOR: Color = { r: 224, g: 108, b: 117, a: 255 };

const VARIABLE_TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;

/**
 * The method dropdown's own fixed width, in portable pixels -- wide enough
 * for "OPTIONS", the longest choice. `size: "content"` measures a
 * `DropdownField` with `labelPosition: "Hidden"` as zero-width (confirmed
 * against a running harness), leaving it invisible in its `Row`; an
 * explicit size is this bar's workaround.
 */
const METHOD_FORM_WIDTH = 88;

/**
 * `url` as a `StyledText`: plain text outside `{{name}}` tokens, each token
 * itself coloured by whether `name` is defined in the active environment
 * (`environments`/`activeEnvironmentName`, the same pair {@link
 * import("./env.ts").isVariableDefined} takes). Used for the read-only
 * highlighted preview line below the plain, editable URL field -- see this
 * module's own doc for why the highlighting can't live in that field
 * itself.
 */
export function highlightedUrl(url: string, environments: readonly Environment[], activeEnvironmentName: string | null): StyledText {
  const spans: StyledSpan[] = [];
  let lastIndex = 0;
  for (const match of url.matchAll(VARIABLE_TOKEN)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      spans.push({ text: url.slice(lastIndex, start) });
    }
    const defined = isVariableDefined(environments, activeEnvironmentName, match[1]!);
    spans.push({
      text: match[0],
      fg: defined ? DEFINED_VAR_COLOR : UNDEFINED_VAR_COLOR,
      bold: true,
      underline: !defined,
    });
    lastIndex = start + match[0].length;
  }
  if (lastIndex < url.length) {
    spans.push({ text: url.slice(lastIndex) });
  }
  if (spans.length === 0) {
    spans.push({ text: "" });
  }
  return { spans };
}

function plainChoice(text: string): StyledText {
  return { spans: [{ text }] };
}

/** `Ctrl+Enter` -- see this module's own doc for when it does (and, for the URL field itself, doesn't) actually reach `src/app.ts`'s `onEvent`. */
export function isSendShortcut(parsed: ParsedKeyPress | null): boolean {
  return parsed !== null && parsed.ctrl && (parsed.key === "Enter" || parsed.key === "Return");
}

export interface RequestBarCallbacks {
  onMethodChange(tabId: string, method: string): void;
  onUrlChange(tabId: string, url: string): void;
  onSend(tabId: string): void;
  onEnvironmentChange(selectedIdx: number): void;
}

/**
 * Builds the active tab's request bar: method dropdown, URL field (with
 * its highlighted preview line) and Send button in one row, plus the
 * environment picker at the row's right end. `tabs.ts`'s `renderTabs` uses
 * this (via `src/app.ts`'s `renderContent` callback) as the active tab's
 * own content; a later issue adds the request/response panes below it.
 */
export function renderRequestBar(
  tab: OpenTab,
  environments: readonly Environment[],
  envState: EnvState,
  callbacks: RequestBarCallbacks,
): Node {
  const methodIndex = Math.max(0, HTTP_METHODS.indexOf(tab.method as (typeof HTTP_METHODS)[number]));
  const methodForm = Form(
    [
      DropdownField("Method", HTTP_METHODS.map(plainChoice), methodIndex, {
        id: methodFieldId(tab.id),
        labelPosition: "Hidden",
        onChange: (selectedIdx) => callbacks.onMethodChange(tab.id, HTTP_METHODS[selectedIdx] ?? tab.method),
      }),
    ],
    { id: methodFormId(tab.id), size: METHOD_FORM_WIDTH },
  );

  const urlForm = Form(
    [
      TextInputField("URL", tab.url, {
        id: urlFieldId(tab.id),
        labelPosition: "Hidden",
        placeholder: "https://...",
        onChange: (value) => callbacks.onUrlChange(tab.id, value),
      }),
    ],
    { id: urlFormId(tab.id), size: "1fr" },
  );

  const sendButton = Button("Send", {
    id: sendButtonId(tab.id),
    onClick: () => callbacks.onSend(tab.id),
  });

  const envSelect = Select(environmentChoices(environments), {
    id: envSelectId(tab.id),
    selectedIdx: activeEnvironmentIndex(environments, envState.activeName),
    onChange: (selectedIdx) => callbacks.onEnvironmentChange(selectedIdx),
  });

  const bar = Row([methodForm, urlForm, sendButton, envSelect], { size: "content" });
  const preview = TextDisplay([{ spans: highlightedUrl(tab.url, environments, envState.activeName).spans }], {
    id: urlPreviewId(tab.id),
    size: "content",
  });

  return Column([bar, preview]);
}
