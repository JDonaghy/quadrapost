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
 * field, the way Bruno colours it inline in its own single URL field.
 * `TextInputField`'s own `value` (like every other editable field kind's)
 * is a plain `string`, never a `StyledText`: `_FieldKindTextInput` on the
 * wire carries no span data at all, unlike `_FieldKindReadOnly` (`value:
 * StyledText`) or `_FieldKindDropdown` (`options: StyledText[]`), and
 * quadraui-node's app layer exposes no field kind, and no standalone leaf
 * either, for an *editable* single line with per-character styling. {@link
 * highlightedUrl} still builds that `StyledText` as pure logic (and stays
 * covered by its own unit tests below), ready to hand straight to
 * `TextInputField`'s `value` once that gap closes upstream -- but nothing
 * here renders it today: an extra read-only line under the field, built
 * from it, only duplicated the URL on screen (Bruno shows the field once),
 * so the edit field stays plain and {@link renderRequestBar}'s own warning
 * line (naming any unresolved `{{var}}` by name) is this bar's only
 * unresolved-variable feedback until an editable field can carry spans.
 *
 * Send fires on its own button, or on `Ctrl+Enter` while focus is
 * somewhere that doesn't bind a bare `Enter` to its own action --
 * `isSendShortcut` is read in `src/app.ts`'s `onEvent` escape hatch, the
 * same way `tabs.ts`'s own shortcuts are. `TextInputField`'s `Enter`-to-
 * submit and `Tree`'s `Enter`-to-activate both claim a bare `Enter`
 * outright and never look at its modifiers, so `Ctrl+Enter` while the URL
 * field itself holds focus never reaches this escape hatch at all -- it
 * commits the field like a plain `Enter` would. Reported upstream; the
 * Send button is this shortcut's only fully reliable trigger today.
 *
 * Escape leaves the URL field's text exactly as typed and gives up its
 * keyboard focus, Bruno's own behaviour: `urlFormId` names the `Form`
 * `TextInputField` wraps it in, and `src/app.ts`'s `onEvent` escape hatch
 * matches Escape against that id (the field's own key events, like the
 * sidebar filter's, carry no focus-scoped wrapper of their own) and calls
 * its own `blurFocus`.
 */
import { Button, Column, DropdownField, Form, List, Row, TextDisplay, TextInputField } from "@quadraui/node/app";
import type { Node } from "@quadraui/node/app";
import type { RenderCtx } from "@quadraui/node";
import type { Color, StyledSpan, StyledText } from "@quadraui/node/wire";
import {
  activeEnvironmentIndex,
  environmentChoices,
  isVariableDefined,
  unresolvedVariableNames,
  unresolvedVariablesMessage,
} from "./env.ts";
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

/** The request bar's own unresolved-`{{var}}` warning line, shown only while at least one token in the URL isn't defined in the active environment. */
export function envWarningId(tabId: string): string {
  return `${tabId}:env-warning`;
}

export function sendButtonId(tabId: string): string {
  return `${tabId}:send`;
}

/**
 * The environment picker's own wire ids, scoped by tab -- even though the
 * environment it sets is global app state (`EnvState`), every open tab's
 * own request bar is built into the wire tree regardless of which one is
 * active (`Tabs`/`Tab` holds every tab's content, not just the shown
 * one's), so a single shared id across them collides as a duplicate leaf.
 *
 * {@link envPickerButtonId} names the picker's button (showing the active
 * choice plus its own `▾`); {@link envPickerListId} names the real `List`
 * of every choice that drops down below it on click -- see {@link
 * renderEnvironmentPickerList}'s own doc for why it pushes the request
 * pane down rather than floating over it.
 */
export function envPickerButtonId(tabId: string): string {
  return `${tabId}:env-picker-button`;
}

export function envPickerListId(tabId: string): string {
  return `${tabId}:env-picker-list`;
}

/** The colour a defined `{{var}}` token's span paints -- a calm, affirmative green, distinct from any method badge colour `sidebar.ts` uses. */
const DEFINED_VAR_COLOR: Color = { r: 86, g: 182, b: 139, a: 255 };
/** The colour an undefined `{{var}}` token's span paints, also underlined -- unmissable the way Bruno's own red squiggly-ish treatment is. Also the warning line's own colour below the bar, for the same "can't miss it" reason highlighting alone (unavailable in the editable field itself -- see this module's own doc) isn't enough on its own. */
const UNDEFINED_VAR_COLOR: Color = { r: 224, g: 108, b: 117, a: 255 };

/** The same `{{name}}` token shape {@link import("./env.ts").variableNamesIn} matches, local to this module's own `matchAll` loop below (which also needs each match's `index`/`[0]`, not just the captured name). */
const VARIABLE_TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;

/**
 * One TUI cell's own portable-pixel width -- `SizeSpec`'s own doc
 * (`@quadraui/node/app`): "a TUI cell is 8 px wide and 16 px tall, so
 * `size: 32` is two rows of a `Column` on TUI". The only backend this
 * bar's own width math (below) ever has to convert for: every pixel
 * backend's `RenderCtx` already reports (and expects) real portable pixels
 * directly.
 */
const TUI_CELL_WIDTH_PX = 8;

/** One TUI cell's own portable-pixel height -- `SizeSpec`'s own doc: "a TUI cell is 8 px wide and 16 px tall". */
const TUI_CELL_HEIGHT_PX = 16;

/**
 * `ctx.measureText(text)`'s own `[width, _]` (`RenderCtx`'s own doc,
 * `@quadraui/node`'s top-level `index.d.ts`), turned into the portable
 * pixels `SizeSpec`'s numeric `size` expects. A no-op on every pixel
 * backend -- `ctx.cellGrid()` is `false` there, and its own native units
 * already are portable pixels -- `* TUI_CELL_WIDTH_PX` on the cell-grid
 * TUI backend, where the same measurement comes back in whole cells
 * instead.
 *
 * No further `/ ctx.scale()` conversion on top of that: `wire.d.ts`'s own
 * `Form::label_width`/`Form::min_control_width` doc -- the same portable
 * `SizeSpec`-shaped numeric pixel space this bar's own `size` writes into
 * -- names native units explicitly as "device pixels for GTK / macOS /
 * Win", not DIPs scaled back down to 1x. `measureText`'s own "native
 * units" are that backend's real text-layout measurement at that same
 * working resolution, so both ends of this assignment already agree on
 * Retina (`ctx.scale() > 1`): a 2x bigger glyph gets a 2x bigger `size`,
 * not a doubled mismatch.
 */
function measuredWidthPx(ctx: RenderCtx, text: string): number {
  const [width] = ctx.measureText(text, "chrome");
  return ctx.cellGrid() ? width * TUI_CELL_WIDTH_PX : width;
}

/** {@link measuredWidthPx}'s own conversion, applied to `ctx.charWidth()` instead of a measured string. */
function charWidthPx(ctx: RenderCtx): number {
  return ctx.cellGrid() ? ctx.charWidth() * TUI_CELL_WIDTH_PX : ctx.charWidth();
}

/**
 * Four of {@link charWidthPx}'s own real character widths -- generous chrome
 * room (border, inner padding, an inline chevron/caret) for a fixed-width
 * item sized from its own label text alone, below. A multiple of the live
 * backend's own font metrics, rather than a constant pixel guess tuned by
 * eye against one backend (the TUI's own bracket-and-space button chrome,
 * `"[ Send ]"`, is exactly `"Send".length + 4` cells wide -- confirmed
 * against a running harness -- so `4` reproduces that exactly there; a
 * native backend's own real chrome gets the same proportional room instead
 * of whatever that backend's chrome actually costs in real pixels, which
 * `RenderCtx` exposes no per-widget-kind way to read).
 */
const CHROME_ALLOWANCE_CHARS = 4;

/**
 * A fixed-width request-bar item's own width, in portable pixels, from its
 * own label text alone -- the method dropdown's widest choice, "Send", or
 * the environment picker's own widest choice (see {@link
 * envPickerWidthPx}) -- each backend's own real text measurement
 * plus {@link CHROME_ALLOWANCE_CHARS}' own chrome room, instead of a single
 * constant pixel guess that fit one backend's own chrome by coincidence
 * (see this module's own doc for the native/TUI gap that guess produced).
 *
 * Rounded up with `Math.ceil`: `measureText`/`charWidth` return whole cell
 * counts on TUI, but a real pixel backend's own font metrics are not
 * guaranteed integers (confirmed against a running harness with a
 * fractional stub `RenderCtx`), and every `SizeSpec` numeric `size`
 * (`nodes.js`'s own `sizeWire`) throws `TypeError: size must be a whole
 * number of pixels` on anything else -- a crash this bar's own fixed-width
 * items on native would have been one `measureText` call away from, not
 * just the clip/off-screen width mismatch the issue reports. Rounding up
 * rather than down keeps the chrome room this label's own width needs,
 * instead of shaving a fractional pixel off it.
 */
function fixedItemWidthPx(ctx: RenderCtx, label: string): number {
  return Math.ceil(measuredWidthPx(ctx, label) + CHROME_ALLOWANCE_CHARS * charWidthPx(ctx));
}

/**
 * The widest of `choices` by real measured width on `ctx`'s own backend,
 * not by `string.length` -- on a proportional native chrome font the
 * longest string need not be the widest one, and `.length` counts UTF-16
 * units rather than rendered width either way. Measuring every choice costs
 * nothing next to a frame already measuring one label's width per
 * fixed-width item.
 */
function widest(ctx: RenderCtx, choices: readonly string[]): string {
  let widestChoice = choices[0] ?? "";
  let widestWidth = widestChoice.length > 0 ? measuredWidthPx(ctx, widestChoice) : 0;
  for (const choice of choices.slice(1)) {
    const width = measuredWidthPx(ctx, choice);
    if (width > widestWidth) {
      widestChoice = choice;
      widestWidth = width;
    }
  }
  return widestChoice;
}

/**
 * One text row's own height, in portable pixels -- `ctx.lineHeight()`
 * turned into the units `SizeSpec`'s numeric `size` expects, the vertical
 * counterpart of {@link charWidthPx}: a TUI row is 16 portable pixels
 * (`SizeSpec`'s own doc), a pixel backend's own line height already is.
 */
function lineHeightPx(ctx: RenderCtx): number {
  return ctx.cellGrid() ? ctx.lineHeight() * TUI_CELL_HEIGHT_PX : ctx.lineHeight();
}

/**
 * The open environment picker's own height, in portable pixels: one row per
 * choice plus one row each for its top and bottom border, rounded up to a
 * whole pixel. Explicit rather than `"content"`: inside a `Tab`, a
 * `"content"`-sized `List` is measured shorter than its own items (a real
 * terminal painted only "No Environment", every real environment clipped
 * out of sight below it), and a `"content"`-sized `Column` holding a
 * fixed-size child under-measures that child the same way -- so only a
 * fixed height, in a stack that isn't itself `"content"`-sized, keeps every
 * choice on screen.
 */
export function envPickerListHeightPx(ctx: RenderCtx, choiceCount: number): number {
  return Math.ceil((choiceCount + 2) * lineHeightPx(ctx));
}

/** The method dropdown's own fixed width, in portable pixels -- {@link fixedItemWidthPx} applied to the widest (by measured width) of {@link HTTP_METHODS}. `size: "content"` measures a `DropdownField` with `labelPosition: "Hidden"` as zero-width (confirmed against a running harness), leaving it invisible in its `Row`; an explicit size is this bar's workaround. */
function methodFormWidth(ctx: RenderCtx): number {
  return fixedItemWidthPx(ctx, widest(ctx, HTTP_METHODS));
}

/**
 * `url` as a `StyledText`: plain text outside `{{name}}` tokens, each token
 * itself coloured by whether `name` is defined in the active environment
 * (`environments`/`activeEnvironmentName`, the same pair {@link
 * import("./env.ts").isVariableDefined} takes). Built as pure logic, ready
 * to hand straight to `TextInputField`'s own `value` once that field kind
 * can carry a `StyledText` -- see this module's own doc for why nothing
 * renders it today.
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
  onEnvironmentPickerOpenChange(open: boolean): void;
}

/**
 * The environment picker's own button, always in the bar -- the active
 * choice plus its own `▾`. Clicking it toggles {@link
 * renderEnvironmentPickerList}'s list of every choice open or closed.
 *
 * Sized explicitly from its own widest choice (via {@link fixedItemWidthPx}),
 * not `"content"`: its label changes with the active choice, so a
 * `"content"` width would make this bar's own total width (and so the URL
 * field's own free room) jump every time the choice changes.
 */
function renderEnvironmentButton(tab: OpenTab, environments: readonly Environment[], envState: EnvState, ctx: RenderCtx, callbacks: RequestBarCallbacks): Node {
  const choices = environmentChoices(environments);
  const activeIdx = activeEnvironmentIndex(environments, envState.activeName);
  return Button(`${choices[activeIdx]} ▾`, {
    id: envPickerButtonId(tab.id),
    onClick: () => callbacks.onEnvironmentPickerOpenChange(!envState.pickerOpen),
    size: envPickerWidthPx(ctx, choices),
  });
}

/** The picker's button and its open list share one width: {@link fixedItemWidthPx} of the widest choice plus its `▾`. */
function envPickerWidthPx(ctx: RenderCtx, choices: readonly string[]): number {
  return fixedItemWidthPx(ctx, `${widest(ctx, choices)} ▾`);
}

/**
 * The open picker -- `null` while it's closed: a real `List` of every
 * choice (`environmentChoices`), in a row of its own right-aligned under the
 * picker's own button (same width, both the last item of their own row),
 * the way Bruno's own environment dropdown drops down under its trigger.
 * `src/app.ts` stacks it straight into the tab's own `Column`, between
 * {@link renderRequestBar}'s `Column` and the request|response `Split`.
 *
 * A floating dropdown over whatever's below isn't buildable from this
 * layer: every overlay kind `showOverlay` offers that positions itself
 * against a point (`"context_menu"`, `"completions"`, `"rich_text_popup"`)
 * needs that point handed in by the caller, and `Button`'s own `onClick`
 * (unlike `Tree`/`List`/`Table`'s `onContextMenu(idx, position)`) carries no
 * position at all, nor does `RenderCtx` expose a widget's painted rect. So
 * the list pushes the request pane down while open instead of overlaying
 * it. A real floating dropdown is quadraui#3223.
 *
 * Not inside {@link renderRequestBar}'s own `"content"`-sized `Column`
 * (nor its `Row`): see {@link envPickerListHeightPx} for the measuring gap
 * that clipped every choice but the first there. This row's own height is
 * pinned instead, and it sits directly in the tab's `Column`, where a
 * fixed size is honoured as given.
 */
export function renderEnvironmentPickerList(
  tab: OpenTab,
  environments: readonly Environment[],
  envState: EnvState,
  ctx: RenderCtx,
  callbacks: RequestBarCallbacks,
): Node | null {
  if (!envState.pickerOpen) {
    return null;
  }
  const choices = environmentChoices(environments);
  const list = List(
    choices.map((choice) => ({ text: plainChoice(choice) })),
    {
      id: envPickerListId(tab.id),
      selected: activeEnvironmentIndex(environments, envState.activeName),
      bordered: true,
      hasFocus: true,
      onSelect: (selectedIdx) => callbacks.onEnvironmentChange(selectedIdx),
      onActivate: (selectedIdx) => callbacks.onEnvironmentChange(selectedIdx),
      size: envPickerWidthPx(ctx, choices),
    },
  );
  const spacer = TextDisplay([], { size: "1fr" });
  return Row([spacer, list], { size: envPickerListHeightPx(ctx, choices.length) });
}

/**
 * Builds the active tab's request bar: method dropdown, URL field and Send
 * button in one row, plus the environment picker at the row's right end --
 * `urlForm`'s own `1fr` size claims every column `methodForm`/`sendButton`/
 * `envPicker` (each sized explicitly in portable pixels, from `ctx`'s own
 * real text measurement -- see {@link fixedItemWidthPx}) leave free in that
 * row, the same way Bruno's own URL field stretches between its method
 * dropdown and Send button. Sizing those three from `ctx` rather than a
 * constant pixel guess keeps them -- and so `urlForm`'s own free width --
 * correct on whichever backend is actually painting this frame, not just
 * the one the guess happened to fit; `urlForm`'s own `1fr` share is always
 * the first (and only) one of the four to shrink once the row's own width
 * can't fit every item's own natural size. While any `{{var}}` token in the
 * URL is undefined in the active environment, a warning line names it
 * right below the row. `tabs.ts`'s `renderTabs` uses this (via
 * `src/app.ts`'s `renderContent` callback) as the active tab's own
 * content, sized to `"content"` and stacked directly above the
 * request|response `Split` (`src/layout.ts`'s own `renderMainSplit`) so it
 * spans that split's whole width rather than just its request-side half --
 * the same way Bruno's own `QueryUrl` sits above its request/response
 * panes, and the only way this row's own fixed-width method/Send/
 * environment chrome reliably leaves the URL field real room even at a
 * narrow terminal size.
 */
export function renderRequestBar(
  tab: OpenTab,
  environments: readonly Environment[],
  envState: EnvState,
  ctx: RenderCtx,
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
    { id: methodFormId(tab.id), size: methodFormWidth(ctx) },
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
    size: fixedItemWidthPx(ctx, "Send"),
  });

  const envPicker = renderEnvironmentButton(tab, environments, envState, ctx, callbacks);

  const bar = Row([methodForm, urlForm, sendButton, envPicker], { size: "content", gap: 8 });

  const children: Node[] = [bar];
  const warning = unresolvedVariablesMessage(unresolvedVariableNames(tab.url, environments, envState.activeName));
  if (warning !== null) {
    children.push(
      TextDisplay([{ spans: [{ text: warning, fg: UNDEFINED_VAR_COLOR, bold: true }] }], {
        id: envWarningId(tab.id),
        size: "content",
      }),
    );
  }

  // `src/app.ts`'s own `renderContent` stacks this bar directly above the
  // request|response `Split` (`src/layout.ts`'s own `renderMainSplit`), so
  // `renderRequestPane`'s sub-tabs -- the `Split`'s own request-side
  // content -- sit right under it. This bar's own natural height (one row,
  // plus the warning line when shown) keeps that `Split` free to take
  // every row below it, instead of the two splitting the pane's height
  // equally between them.
  return Column(children, { size: "content", padding: { x: 8, y: 4 }, gap: 4 });
}
