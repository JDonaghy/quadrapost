/**
 * Installs the package's dependencies when they are absent, so that
 * `npm run typecheck` and `npm test` also work in a checkout nobody has run
 * `npm ci` in yet. A checkout whose `node_modules` is already populated is
 * left alone, so the usual edit/test loop pays nothing for this.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

/**
 * Installed paths that must exist before `typecheck` and `test` can run: the
 * `tsc` binary plus one marker file per runtime dependency.
 */
export const REQUIRED_PATHS: readonly string[] = [
  "node_modules/typescript/bin/tsc",
  "node_modules/@quadraui/node/package.json",
  "node_modules/@usebruno/lang/package.json",
];

/** The entries of {@link REQUIRED_PATHS} that are not present under `root`. */
export function missingDependencies(root: string): string[] {
  return REQUIRED_PATHS.filter((relative) => !existsSync(join(root, relative)));
}

/** The package root, two levels up from this script. */
export function packageRoot(): string {
  return dirname(dirname(fileURLToPath(import.meta.url)));
}

/**
 * Runs `npm ci` in `root`, preferring the local npm cache so an offline
 * machine with a warm cache still installs. Returns the exit status.
 */
function install(root: string): number {
  // A nested npm must not inherit the outer run's `npm_config_*` settings.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("npm_")),
  );
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npm, ["ci", "--no-audit", "--no-fund", "--prefer-offline"], {
    cwd: root,
    env,
    stdio: "inherit",
  });
  if (result.error !== undefined) {
    console.error(`could not run \`${npm} ci\`: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

function main(): void {
  const root = packageRoot();
  const missing = missingDependencies(root);
  if (missing.length === 0) {
    return;
  }
  console.error(`quadrapost: installing dependencies (missing ${missing.join(", ")})`);
  const status = install(root);
  if (status !== 0) {
    process.exitCode = status;
    return;
  }
  const stillMissing = missingDependencies(root);
  if (stillMissing.length > 0) {
    console.error(`quadrapost: still missing after install: ${stillMissing.join(", ")}`);
    process.exitCode = 1;
  }
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && resolve(entryPoint) === fileURLToPath(import.meta.url)) {
  main();
}
