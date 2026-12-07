import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { versionProblems } from "./release.mts";

// What `pnpm release` reads back after writing: both manifests, the Dockerfile, the action's
// default nemo-qa and server.json at one version, the console's nemo-qa a link.

function actionYaml(version: string): string {
  return [
    "inputs:",
    "  version:",
    "    required: false",
    `    default: "${version}" # nemo-qa's version: pnpm release sets it`,
    "",
  ].join("\n");
}

function repository(files: {
  engine: string;
  console: string;
  dependency?: string;
  dockerfile: string;
  action?: string;
  server?: string;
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
  fs.mkdirSync(path.join(root, "check"));
  fs.writeFileSync(
    path.join(root, "check", "action.yml"),
    files.action ?? actionYaml(files.engine)
  );
  const server = files.server ?? files.engine;
  fs.writeFileSync(
    path.join(root, "server.json"),
    JSON.stringify({
      name: "io.github.someone/nemo",
      version: server,
      packages: [{ identifier: "nemo-qa", version: server }],
    })
  );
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

test("the action's default nemo-qa follows the release", () => {
  const root = repository({
    engine: "0.3.0",
    console: "0.3.0",
    dockerfile: "ARG NEMO_VERSION=0.3.0\n",
    action: actionYaml("0.2.0"),
  });
  assert.deepEqual(versionProblems(root, "0.3.0"), [
    `${path.join("check", "action.yml")}: 0.2.0, not 0.3.0`,
  ]);
  fs.writeFileSync(
    path.join(root, "check", "action.yml"),
    'inputs:\n  version:\n    default: "0.3.0"\n'
  );
  assert.deepEqual(versionProblems(root, "0.3.0"), [
    `${path.join(
      "check",
      "action.yml"
    )}: no \`default: "<version>" # nemo-qa's version: pnpm release sets it\` line`,
  ]);
});

test("server.json (the MCP Registry's entry) and its nemo-qa package follow the release", () => {
  const root = repository({
    engine: "0.4.0",
    console: "0.4.0",
    dockerfile: "ARG NEMO_VERSION=0.4.0\n",
    server: "0.3.0",
  });
  assert.deepEqual(versionProblems(root, "0.4.0"), [
    "server.json: 0.3.0, not 0.4.0",
    "server.json: nemo-qa package 0.3.0, not 0.4.0",
  ]);
  fs.rmSync(path.join(root, "server.json"));
  assert.deepEqual(versionProblems(root, "0.4.0"), [
    "server.json is missing (the MCP Registry's entry)",
  ]);
});
