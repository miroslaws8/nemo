import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { writeProject } from "../init/project";
import { playwrightVersion } from "../package-info";
import type { ICliOptions, IProcessCommand } from "../types";
import { createCiCommands, runCi } from "./ci";

interface ICapture {
  errors: string[];
  spawned: IProcessCommand[];
}

function options(project: string | null): ICliOptions & ICapture {
  const capture: ICapture = { errors: [], spawned: [] };
  return {
    ...capture,
    commands: createCiCommands(async (command) => {
      capture.spawned.push(command);
      return 0;
    }),
    findProject: () => project,
    print: () => undefined,
    printError: (text) => capture.errors.push(text),
  };
}

function emptyFolder(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "nemo-ci-"));
}

test("unknown ci subcommand exits 2", async () => {
  const ci = options(null);
  assert.equal(await runCi(["nope"], ci), 2);
  assert.match(ci.errors.join("\n"), /Unknown ci command "nope"/);
  assert.match(ci.errors.join("\n"), /Usage: nemo ci <command>/);
  assert.match(ci.errors.join("\n"), /\n {2}install-hermes {2}/);
  assert.equal(ci.spawned.length, 0);
});

test("a ci command that needs the project exits 1 outside one", async () => {
  const ci = options(null);
  assert.equal(await runCi(["run"], ci), 1);
  assert.match(ci.errors[0] ?? "", /run `npx nemo init`$/);
});

test("ingest runs outside a project, with its arguments, in the cwd", async () => {
  const saved = process.env.NEMO_ROOT;
  delete process.env.NEMO_ROOT;
  try {
    const ci = options(null);
    assert.equal(await runCi(["ingest", "agents", "--after-deploy"], ci), 0);
    const [spawned] = ci.spawned;
    assert.ok(spawned !== undefined);
    assert.match(spawned.args.at(-3) ?? "", /ingest\.m[tj]s$/);
    assert.deepEqual(spawned.args.slice(-2), ["agents", "--after-deploy"]);
    assert.equal(spawned.cwd, process.cwd());
  } finally {
    if (saved !== undefined) {
      process.env.NEMO_ROOT = saved;
    }
  }
});

test("init --ci github writes .github/workflows/nemo.yml", () => {
  const root = emptyFolder();
  const result = writeProject(root, {
    example: false,
    ci: "github",
    packageManager: "pnpm",
    environment: null,
  });
  const file = path.join(".github", "workflows", "nemo.yml");
  assert.ok(result.written.includes(file));
  assert.ok(
    result.written.includes(
      path.join(".github", "workflows", "nemo-validate.yml")
    )
  );
  const text = fs.readFileSync(path.join(root, file), "utf8");
  assert.doesNotMatch(text, /__[A-Z_]+__/);
  assert.match(text, /run: pnpm exec nemo ci run$/m);
  assert.ok(
    text.includes(`mcr.microsoft.com/playwright:v${playwrightVersion()}-noble`)
  );
  assert.ok(typeof parse(text) === "object");
});

test("init --ci bitbucket writes bitbucket-pipelines.yml with npm", () => {
  const root = emptyFolder();
  const result = writeProject(root, {
    example: false,
    ci: "bitbucket",
    packageManager: "npm",
    environment: null,
  });
  assert.ok(result.written.includes("bitbucket-pipelines.yml"));
  const text = fs.readFileSync(
    path.join(root, "bitbucket-pipelines.yml"),
    "utf8"
  );
  assert.doesNotMatch(text, /__[A-Z_]+__/);
  assert.match(text, /- npm ci$/m);
  assert.match(text, /- npx nemo ci validate$/m);
  assert.ok(typeof parse(text) === "object");
});
