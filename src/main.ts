import { NoNativeBackendError } from "@quadraui/node";
import { createApp } from "./app.ts";

/**
 * Plain `node src/main.ts` runs the app shell in the terminal; `--gui` runs
 * it as a native window instead. Neither call blocks -- `runTui`/`runNative`
 * drive a wake-driven loop and keep the process alive on their own until
 * the user quits.
 */
function main(): void {
  const gui = process.argv.includes("--gui");
  const app = createApp();
  try {
    if (gui) {
      app.runNative();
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

main();
