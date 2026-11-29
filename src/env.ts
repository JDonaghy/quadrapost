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

/** Which environment (by name) is active, or `null` for "No Environment". */
export interface EnvState {
  activeName: string | null;
}

/** A fresh `EnvState`: "No Environment" active, matching Bruno's own default. */
export function createEnvState(): EnvState {
  return { activeName: null };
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

/** Sets `state.activeName` from the picker's chosen index -- `0` (or anything out of range) means "No Environment". The inverse of {@link activeEnvironmentIndex}. */
export function setActiveEnvironmentByIndex(state: EnvState, environments: readonly Environment[], selectedIdx: number): void {
  state.activeName = selectedIdx > 0 && selectedIdx <= environments.length ? environments[selectedIdx - 1]!.name : null;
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
