import { test } from "node:test";
import assert from "node:assert/strict";
import { boot } from "./harness.ts";

test("the app shell renders the sidebar and a status bar", async () => {
  const h = await boot();
  try {
    assert.equal(h.contains("ping"), true);
    assert.equal(h.contains("Select a request to get started."), true);
    const statusBar = h.find({ role: "status_bar" });
    assert.ok(statusBar.text.includes("quadrapost"));
  } finally {
    h.close();
  }
});

test("Ctrl+Q quits", async () => {
  const h = await boot();
  try {
    assert.equal(h.step(), true);
    h.press("q", { ctrl: true });
    assert.equal(h.step(), false);
  } finally {
    h.close();
  }
});

test("Cmd+Q quits (the --gui/macOS shortcut, wire's meta mapped to cmd)", async () => {
  const h = await boot();
  try {
    assert.equal(h.step(), true);
    h.press("q", { meta: true });
    assert.equal(h.step(), false);
  } finally {
    h.close();
  }
});

test("Ctrl+C quits", async () => {
  const h = await boot();
  try {
    assert.equal(h.step(), true);
    h.press("c", { ctrl: true });
    assert.equal(h.step(), false);
  } finally {
    h.close();
  }
});

test("a plain q does not quit", async () => {
  const h = await boot();
  try {
    h.press("q");
    assert.equal(h.step(), true);
  } finally {
    h.close();
  }
});

test("Escape with nothing focused does not quit", async () => {
  const h = await boot();
  try {
    h.press("Escape");
    assert.equal(h.step(), true);
  } finally {
    h.close();
  }
});
