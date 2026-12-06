import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { configPath, findProjectRoot, PACKAGE_ROOT } from "./paths";

// A temporary folder by its real path (/var is /private/var on macOS).
function temporaryFolder(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "nemo-paths-")));
}

function makeFolder(...parts: string[]): string {
  const folder = path.join(...parts);
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

test("finds nemo.config.yaml upward", () => {
  const root = temporaryFolder();
  fs.writeFileSync(path.join(root, "nemo.config.yaml"), "");
  const deeper = makeFolder(root, "tests", "smoke");
  assert.equal(findProjectRoot(deeper, {}), root);
  assert.equal(configPath(root), path.join(root, "nemo.config.yaml"));
});

test("falls back to e2e.config.yaml", () => {
  const root = temporaryFolder();
  fs.writeFileSync(path.join(root, "e2e.config.yaml"), "");
  assert.equal(findProjectRoot(makeFolder(root, "tests"), {}), root);
  assert.equal(configPath(root), path.join(root, "e2e.config.yaml"));
});

test("prefers nemo.config.yaml when both exist", () => {
  const root = temporaryFolder();
  fs.writeFileSync(path.join(root, "e2e.config.yaml"), "");
  fs.writeFileSync(path.join(root, "nemo.config.yaml"), "");
  assert.equal(configPath(root), path.join(root, "nemo.config.yaml"));
});

test("NEMO_ROOT wins", () => {
  const root = temporaryFolder();
  const here = makeFolder(root, "here");
  const there = makeFolder(root, "there");
  fs.writeFileSync(path.join(here, "nemo.config.yaml"), "");
  fs.writeFileSync(path.join(there, "nemo.config.yaml"), "");
  assert.equal(findProjectRoot(here, { NEMO_ROOT: there }), there);
  assert.equal(findProjectRoot(root, { NEMO_ROOT: "there" }), there);
});

test("resolves from a nested cwd", () => {
  const root = temporaryFolder();
  const project = makeFolder(root, "repo", "qa");
  fs.writeFileSync(path.join(project, "nemo.config.yaml"), "");
  const cwd = makeFolder(project, "tests", "smoke");
  assert.equal(findProjectRoot(cwd, {}), project);
});

test("returns null with no config up to the filesystem root", () => {
  const root = temporaryFolder();
  // The temporary folder's parents hold no config file (os.tmpdir() is outside any project).
  assert.equal(findProjectRoot(makeFolder(root, "a", "b"), {}), null);
});

test("the package root holds the package's package.json", () => {
  assert.ok(fs.existsSync(path.join(PACKAGE_ROOT, "package.json")));
  assert.ok(fs.existsSync(path.join(PACKAGE_ROOT, "scaffolds")));
});
