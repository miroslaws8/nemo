import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ownModulesFolder, shareOwnNemo } from "./own-nemo.ts";

// A project with no node_modules of its own (one baked into an image FROM the console's): its
// nemo.plugins.ts imports "nemo-qa", which resolves to the console's own.

const REPO = path.resolve(import.meta.dirname, "..", "..");
const BUILT = fs.existsSync(path.join(REPO, "dist", "engine", "plugins.js"));

function bareProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-bare-project-"));
  fs.writeFileSync(path.join(root, "nemo.config.yaml"), "environments: {}\n");
  fs.writeFileSync(
    path.join(root, "nemo.plugins.ts"),
    'import { definePlugins } from "nemo-qa";\nexport default definePlugins({ steps: [] });\n'
  );
  return root;
}

function run(script: string, ...args: string[]): string {
  const result = spawnSync(process.execPath, ["-e", script, ...args], {
    env: process.env,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test("a project without node_modules imports the console's own nemo-qa", () => {
  const project = bareProject();
  const ownFolder = ownModulesFolder();
  assert.ok(ownFolder !== null, "the console resolves nemo-qa");
  const own = fs.realpathSync(path.join(ownFolder, "nemo-qa"));
  const fromProject = createRequire(path.join(project, "nemo.plugins.ts"));
  assert.throws(() => fromProject.resolve("nemo-qa/package.json"));

  shareOwnNemo();
  shareOwnNemo();
  assert.equal(
    (process.env.NODE_PATH ?? "")
      .split(path.delimiter)
      .filter((entry) => entry === ownFolder).length,
    1
  );
  // In this process, and in a child that gets the console's environment (a cleanup, a recording).
  assert.equal(
    fs.realpathSync(path.dirname(fromProject.resolve("nemo-qa/package.json"))),
    own
  );
  const resolved = run(
    "console.log(require('node:module').createRequire(process.argv[1]).resolve('nemo-qa/package.json'))",
    path.join(project, "nemo.plugins.ts")
  );
  assert.equal(fs.realpathSync(path.dirname(resolved)), own);
});

test(
  "the console's own code loads such a project's plugin file",
  { skip: BUILT ? false : "needs the package's build (pnpm build)" },
  () => {
    const project = bareProject();
    shareOwnNemo();
    const loaded = run(
      "console.log(require(process.argv[1]).loadPlugins(process.argv[2]).file)",
      path.join(REPO, "dist", "engine", "plugins.js"),
      project
    );
    assert.equal(loaded, "nemo.plugins.ts");
  }
);
