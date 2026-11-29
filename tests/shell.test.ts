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
