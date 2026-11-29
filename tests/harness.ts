import { harness } from "@quadraui/node/testing";
import type { Harness } from "@quadraui/node/testing";
import { createApp } from "../src/app.ts";

export type { Harness } from "@quadraui/node/testing";

export interface BootOptions {
  /** Headless grid width in cells. Defaults to a plain 80x24 terminal. */
  width?: number;
  /** Headless grid height in cells. */
  height?: number;
}

/**
 * Boots the quadrapost app shell headlessly at a fixed size and wraps it in
 * a `Harness`, ready for a test to send keys/mouse input and assert on the
 * rendered text. Call `.close()` on the result from the test's own teardown.
 */
export function boot(options: BootOptions = {}): Harness {
  const width = options.width ?? 80;
  const height = options.height ?? 24;
  const app = createApp({ width, height });
  return harness(app);
}
