import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

// `nemo-qa-console --check` (what `nemo console --check` and the package's smoke test run): the
// console starts in a project, answers its own /api/health once, loads the project's plugins as
// its own code does, and exits.

const SERVER = import.meta.dirname;
const PROJECT = path.resolve(
  SERVER,
  "..",
  "..",
  "engine",
  "__fixtures__",
  "project"
);

function check(project: string): { status: number | null; output: string } {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-console-check-"));
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    QA_CONSOLE_PROJECT: project,
    QA_CONSOLE_DATA_DIR: dataDir,
  };
  delete environment.QA_CONSOLE_PORT;
  delete environment.QA_CONSOLE_MODE;
  // The project is QA_CONSOLE_PROJECT alone (pnpm unit sets NEMO_ROOT to the fixture).
  delete environment.NEMO_ROOT;
  const result = spawnSync(
    process.execPath,
    ["-r", "@swc-node/register", "main.ts", "--check"],
    { cwd: SERVER, env: environment, encoding: "utf8", timeout: 60_000 }
  );
  fs.rmSync(dataDir, { recursive: true, force: true });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

test("--check exits 0 after health answers", () => {
  const result = check(PROJECT);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /answers \/api\/health: ready/);
});

test("--check outside a project names what is missing and exits 1", () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-no-project-"));
  const result = check(empty);
  assert.equal(result.status, 1, result.output);
  assert.match(
    result.output,
    /QA_CONSOLE_PROJECT=.*: no nemo\.config\.yaml there/
  );
});

test("--check loads the project's plugins and fails when they do not load", () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-check-plugins-"));
  fs.cpSync(PROJECT, project, { recursive: true });
  fs.writeFileSync(
    path.join(project, "nemo.plugins.js"),
    'throw new Error("no API URL");\n'
  );
  const result = check(project);
  fs.rmSync(project, { recursive: true, force: true });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /nemo\.plugins\.js: failed to load: no API URL/);
});
