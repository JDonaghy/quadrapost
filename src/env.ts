/**
 * The active environment: which of `Collection.environments` (if any) a
 * `{{var}}` token in a request's URL resolves against. This module owns no
 * UI of its own -- `src/request_bar.ts`'s environment picker reads and
 * writes the `EnvState` slice `src/app.ts` holds, through the functions
 * here, the same "state lives in one place, modules read/write their own
 * slice" rule every other screen-region module follows.
 */
import type { Environment } from "./model.ts";

/** The picker's first choice -- no environment active, so every `{{var}}` token is unresolved. */
export const NO_ENVIRONMENT_LABEL = "No Environment";

/**
 * Which environment (by name) is active, or `null` for "No Environment",
 * plus whether `request_bar.ts`'s own picker is showing its list of
 * choices instead of its collapsed button.
 */
export interface EnvState {
  activeName: string | null;
  pickerOpen: boolean;
}

/** A fresh `EnvState`: "No Environment" active, picker closed, matching Bruno's own default. */
export function createEnvState(): EnvState {
  return { activeName: null, pickerOpen: false };
}

/** The environment picker's choices, in order: `NO_ENVIRONMENT_LABEL` first, then each loaded environment by name. */
export function environmentChoices(environments: readonly Environment[]): string[] {
  return [NO_ENVIRONMENT_LABEL, ...environments.map((environment) => environment.name)];
}

/** The index into `environmentChoices(environments)` that `activeName` resolves to -- `0` ("No Environment") for `null` or a name no longer present. */
export function activeEnvironmentIndex(environments: readonly Environment[], activeName: string | null): number {
  if (activeName === null) {
    return 0;
  }
  const index = environments.findIndex((environment) => environment.name === activeName);
  return index === -1 ? 0 : index + 1;
}

/**
 * Sets `state.activeName` from the picker's chosen index -- `0` (or
 * anything out of range) means "No Environment" -- and closes the picker,
 * the same way choosing a real Bruno environment dropdown's entry both
 * picks it and dismisses the list. The inverse of {@link
 * activeEnvironmentIndex}.
 */
export function setActiveEnvironmentByIndex(state: EnvState, environments: readonly Environment[], selectedIdx: number): void {
  state.activeName = selectedIdx > 0 && selectedIdx <= environments.length ? environments[selectedIdx - 1]!.name : null;
  state.pickerOpen = false;
}

/** The active `Environment`, or `null` for "No Environment" (or an `activeName` that no longer matches any loaded one). */
export function activeEnvironment(environments: readonly Environment[], activeName: string | null): Environment | null {
  if (activeName === null) {
    return null;
  }
  return environments.find((environment) => environment.name === activeName) ?? null;
}

/** Whether `name` is defined -- present and enabled -- in the active environment. Always `false` for "No Environment". */
export function isVariableDefined(environments: readonly Environment[], activeName: string | null, name: string): boolean {
  const environment = activeEnvironment(environments, activeName);
  if (environment === null) {
    return false;
  }
  return environment.variables.some((variable) => variable.name === name && variable.enabled);
}

/**
 * `environments`' own index to auto-select at startup -- `1` (the one
 * loaded environment) when `environments` holds exactly one, `0` ("No
 * Environment") otherwise. `src/app.ts` feeds this straight to {@link
 * setActiveEnvironmentByIndex} right after `createAppState`, so a
 * collection with a single environment starts with it already active
 * instead of the operator discovering a `{{var}}` token is unresolved only
 * after Send.
 */
export function autoSelectedEnvironmentIndex(environments: readonly Environment[]): number {
  return environments.length === 1 ? 1 : 0;
}

/** A `{{name}}` token in a URL -- the same shape `request_bar.ts`'s own highlighting matches. */
const VARIABLE_TOKEN = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Every distinct `{{name}}` token in `url`, in first-appearance order. */
export function variableNamesIn(url: string): string[] {
  const names: string[] = [];
  for (const match of url.matchAll(VARIABLE_TOKEN)) {
    const name = match[1]!;
    if (!names.includes(name)) {
      names.push(name);
    }
  }
  return names;
}

/**
 * The `{{name}}` tokens in `url` the active environment doesn't define, in
 * first-appearance order -- empty when every token resolves, including
 * when `url` has none at all.
 */
export function unresolvedVariableNames(url: string, environments: readonly Environment[], activeName: string | null): string[] {
  return variableNamesIn(url).filter((name) => !isVariableDefined(environments, activeName, name));
}

/**
 * The request bar's/response pane's own warning for `names` -- `null` when
 * empty (nothing to warn about). Bruno has no equivalent of its own; this
 * is quadrapost's honest "you'll get a URL-parse error, here's why"
 * surfaced before Send does the parsing, and shown instead of that parse
 * error when Send runs anyway.
 */
export function unresolvedVariablesMessage(names: readonly string[]): string | null {
  if (names.length === 0) {
    return null;
  }
  const subject = names.map((name) => `\`${name}\``).join(", ");
  const verb = names.length === 1 ? "is" : "are";
  return `${subject} ${verb} not defined: choose an environment`;
}
