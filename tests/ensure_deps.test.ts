import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { REQUIRED_PATHS, missingDependencies, packageRoot } from "../scripts/ensure_deps.ts";

test("an uninstalled checkout reports every required dependency as missing", () => {
  const root = mkdtempSync(join(tmpdir(), "quadrapost-deps-"));
  try {
    assert.deepEqual(missingDependencies(root), [...REQUIRED_PATHS]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a checkout with every required path present reports nothing missing", () => {
  const root = mkdtempSync(join(tmpdir(), "quadrapost-deps-"));
  try {
    for (const relative of REQUIRED_PATHS) {
      const target = join(root, relative);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, "");
    }
    assert.deepEqual(missingDependencies(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the running checkout has its dependencies installed", () => {
  assert.deepEqual(missingDependencies(packageRoot()), []);
});
