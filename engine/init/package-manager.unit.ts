import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { detectPackageManager, installHint } from "./package-manager";

// A project folder inside a repository of its own (.git), so no lockfile above it counts.
function folderWith(...files: string[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-pm-"));
  fs.mkdirSync(path.join(root, ".git"));
  for (const file of files) {
    fs.writeFileSync(path.join(root, file), "");
  }
  return root;
}

test("pnpm-lock.yaml → pnpm", () => {
  assert.equal(
    detectPackageManager(folderWith("pnpm-lock.yaml"), "npm/10.9.0"),
    "pnpm"
  );
});

test("yarn.lock → yarn", () => {
  assert.equal(
    detectPackageManager(folderWith("yarn.lock"), undefined),
    "yarn"
  );
});

test("a lockfile in the repository's root counts for a project in a sub-folder", () => {
  const root = folderWith("package-lock.json");
  const project = path.join(root, "qa");
  fs.mkdirSync(project);
  assert.equal(detectPackageManager(project, "pnpm/10.20.0 node/v24"), "npm");
});

test("user agent pnpm/10 → pnpm", () => {
  assert.equal(
    detectPackageManager(folderWith(), "pnpm/10.20.0 npm/? node/v24.2.0"),
    "pnpm"
  );
});

test("nothing → npm", () => {
  assert.equal(detectPackageManager(folderWith(), undefined), "npm");
});

test("the hint of --no-install adds nemo-qa and installs Chromium through nemo, with the project's manager", () => {
  assert.deepEqual(installHint("pnpm", "0.1.0"), [
    "pnpm add --save-dev nemo-qa@0.1.0",
    "pnpm exec nemo install-browsers",
  ]);
  assert.deepEqual(installHint("npm", "0.1.0"), [
    "npm install --save-dev nemo-qa@0.1.0",
    "npx nemo install-browsers",
  ]);
});
