import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { versionProblems } from "./release.mts";

// What `pnpm release` reads back after writing: both manifests and the Dockerfile at one version,
// the console's nemo-qa a link.

function repository(files: {
  engine: string;
  console: string;
  dependency?: string;
  dockerfile: string;
}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-release-"));
  fs.mkdirSync(path.join(root, "console", "server"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "nemo-qa", version: files.engine })
  );
  fs.writeFileSync(
    path.join(root, "console", "server", "package.json"),
    JSON.stringify({
      name: "nemo-qa-console",
      version: files.console,
      dependencies: { "nemo-qa": files.dependency ?? "link:../.." },
    })
  );
  fs.writeFileSync(path.join(root, "Dockerfile"), files.dockerfile);
  return root;
}

test("one version everywhere: no problem", () => {
  const root = repository({
    engine: "0.2.0",
    console: "0.2.0",
    dockerfile: "FROM node\nARG NEMO_VERSION=0.2.0\n",
  });
  assert.deepEqual(versionProblems(root, "0.2.0"), []);
});

test("a file at another version is named with the version it has", () => {
  const root = repository({
    engine: "0.2.0",
    console: "0.1.0",
    dockerfile: "ARG NEMO_VERSION=0.1.9\n",
  });
  assert.deepEqual(versionProblems(root, "0.2.0"), [
    `${path.join("console", "server", "package.json")}: 0.1.0, not 0.2.0`,
    "Dockerfile: 0.1.9, not 0.2.0",
  ]);
});

test("a Dockerfile without NEMO_VERSION and a console that pins nemo-qa are problems", () => {
  const root = repository({
    engine: "0.2.0",
    console: "0.2.0",
    dependency: "0.2.0",
    dockerfile: "FROM node\n",
  });
  assert.deepEqual(versionProblems(root, "0.2.0"), [
    `${path.join(
      "console",
      "server",
      "package.json"
    )}: nemo-qa is "0.2.0", keep "link:../.." (pnpm pack:packages writes the exact version)`,
    "Dockerfile: no `ARG NEMO_VERSION=<version>` line",
  ]);
});
