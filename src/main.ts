import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NoNativeBackendError } from "@quadraui/node";
import { createApp } from "./app.ts";
import { loadCollection } from "./collection.ts";

/** This package's own root, one level up from `src/`. */
const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** The bundled fixture collection, shown when no directory is given on the command line. */
const DEFAULT_COLLECTION_DIR = join(PACKAGE_ROOT, "tests/fixtures/collection");

/**
 * Plain `node src/main.ts [dir]` runs the app shell in the terminal; `--gui`
 * runs it as a native window instead. `dir` is the Bruno collection to
 * load, defaulting to the bundled fixture collection. Neither run call
 * blocks -- `runTui`/`runNative` drive a wake-driven loop and keep the
 * process alive on their own until the user quits.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const gui = args.includes("--gui");
  const dirArg = args.find((arg) => !arg.startsWith("--"));
  const collectionDir = resolve(dirArg ?? DEFAULT_COLLECTION_DIR);

  const collection = await loadCollection(collectionDir);
  const app = createApp({ collection });
  try {
    if (gui) {
      app.runNative(`quadrapost — ${collection.name}`);
    } else {
      app.runTui();
    }
  } catch (error) {
    if (error instanceof NoNativeBackendError) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

main().catch((error: unknown) => {
  console.error(`quadrapost: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
