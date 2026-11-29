import { test } from "node:test";
import assert from "node:assert/strict";
import { boot } from "./harness.ts";

test("the empty app shell renders with a status bar", () => {
  const h = boot();
  try {
    assert.equal(h.contains("Collections"), true);
    assert.equal(h.contains("Select a request to get started."), true);
    const statusBar = h.find({ role: "status_bar" });
    assert.ok(statusBar.text.includes("quadrapost"));
  } finally {
    h.close();
  }
});
