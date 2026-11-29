import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { harness } from "@quadraui/node/testing";
import type { Harness } from "@quadraui/node/testing";
import { createApp } from "../src/app.ts";
import { loadCollection } from "../src/collection.ts";
import type { Collection } from "../src/model.ts";

export type { Harness } from "@quadraui/node/testing";

/** The bundled fixture collection, loaded by `boot()` whenever a test doesn't supply its own. */
const FIXTURE_COLLECTION_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures/collection");

export interface BootOptions {
  /** Headless grid width in cells. Defaults to a plain 80x24 terminal. */
  width?: number;
  /** Headless grid height in cells. */
  height?: number;
  /** The collection to show; defaults to the bundled fixture collection. */
  collection?: Collection;
}

/**
 * Boots the quadrapost app shell headlessly at a fixed size and wraps it in
 * a `Harness`, ready for a test to send keys/mouse input and assert on the
 * rendered text. Call `.close()` on the result from the test's own teardown.
 */
export async function boot(options: BootOptions = {}): Promise<Harness> {
  const width = options.width ?? 80;
  const height = options.height ?? 24;
  const collection = options.collection ?? (await loadCollection(FIXTURE_COLLECTION_DIR));
  const app = createApp({ width, height, collection });
  return harness(app);
}
