import { App, Column, SidebarPanel, Split, StatusBar, Text } from "@quadraui/node/app";
import type { Renderable } from "@quadraui/node/app";

/** The status bar's one-row height in portable pixels (a TUI row is 16px tall). */
const STATUS_BAR_HEIGHT = 16;

const STATUS_TEXT_COLOR = { r: 255, g: 255, b: 255, a: 255 };
const STATUS_BG_COLOR = { r: 30, g: 30, b: 30, a: 255 };

/** The empty app shell: a sidebar placeholder, a main-area placeholder, and a status bar. */
function view(): Renderable {
  const sidebar = SidebarPanel(Text("Collections"), { id: "sidebar" });
  const main = Text("Select a request to get started.", { id: "main-placeholder" });
  const body = Split(sidebar, main, { id: "shell-split", ratio: 0.25 });
  const statusBar = StatusBar(
    [{ text: "quadrapost", fg: STATUS_TEXT_COLOR, bg: STATUS_BG_COLOR }],
    [],
    { id: "status-bar", size: STATUS_BAR_HEIGHT },
  );
  return Column([body, statusBar]);
}

export interface CreateAppOptions {
  /** Headless grid width in cells, for a fixed-size test run. Omit for a real `runTui`/`runNative` session, which sizes to the real terminal/window. */
  width?: number;
  /** Headless grid height in cells, for a fixed-size test run. Omit for a real `runTui`/`runNative` session. */
  height?: number;
}

/** Builds the quadrapost app shell, ready for `runTui()`/`runNative()` or a test harness. */
export function createApp(options: CreateAppOptions = {}): App {
  if (options.width !== undefined && options.height !== undefined) {
    return new App(options.width, options.height, { view });
  }
  return new App({ view });
}
