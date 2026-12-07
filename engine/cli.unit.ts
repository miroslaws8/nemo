import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { createCommands } from "./cli/commands";
import { playwrightCli, playwrightConfig } from "./cli/playwright";
import { runCli } from "./cli";
import { packagePath, projectRoot } from "./paths";
import type { ICliOptions, IProcessCommand } from "./types";

interface ICapture {
  out: string[];
  errors: string[];
  spawned: IProcessCommand[];
}

function options(project: string | null): ICliOptions & ICapture {
  const capture: ICapture = { out: [], errors: [], spawned: [] };
  return {
    ...capture,
    commands: createCommands(async (command) => {
      capture.spawned.push(command);
      return 0;
    }),
    findProject: () => project,
    print: (text) => capture.out.push(text),
    printError: (text) => capture.errors.push(text),
  };
}

test("unknown command exits 2 with the help", async () => {
  const cli = options(projectRoot());
  assert.equal(await runCli(["frobnicate"], cli), 2);
  assert.match(cli.errors.join("\n"), /Unknown command "frobnicate"/);
  assert.match(cli.errors.join("\n"), /Usage: nemo <command>/);
  assert.match(cli.errors.join("\n"), /\n {2}validate {2}/);
});

test("a project command outside a project prints the init hint and exits 1", async () => {
  const cli = options(null);
  assert.equal(await runCli(["validate"], cli), 1);
  assert.equal(cli.errors.length, 1);
  assert.match(
    cli.errors[0],
    /^no nemo\.config\.yaml here or above \(.*\): run `npx nemo init`$/
  );
  assert.equal(cli.spawned.length, 0);
});

test("test passes its arguments to Playwright after --config", async () => {
  const root = projectRoot();
  const cli = options(root);
  assert.equal(await runCli(["test", "--grep", "landing", "--headed"], cli), 0);
  assert.equal(cli.spawned.length, 1);
  const [spawned] = cli.spawned;
  assert.equal(spawned.program, process.execPath);
  assert.deepEqual(spawned.args.slice(1), [
    "test",
    "--config",
    playwrightConfig(),
    "--grep",
    "landing",
    "--headed",
  ]);
  assert.match(spawned.args[0], /@playwright[/\\]test[/\\]cli\.js$/);
  assert.equal(spawned.cwd, root);
  assert.equal(spawned.env.NEMO_ROOT, root);
  assert.ok(fs.existsSync(playwrightConfig()));
});

test("--version prints package.json's version", async () => {
  const cli = options(null);
  const { version } = z
    .object({ version: z.string() })
    .parse(JSON.parse(fs.readFileSync(packagePath("package.json"), "utf8")));
  assert.equal(await runCli(["--version"], cli), 0);
  assert.deepEqual(cli.out, [version]);
});

test("install-browsers installs the Chromium of nemo-qa's own Playwright, outside a project too", async () => {
  const cli = options(null);
  assert.equal(await runCli(["install-browsers", "--with-deps"], cli), 0);
  assert.equal(cli.spawned.length, 1);
  const [spawned] = cli.spawned;
  assert.equal(spawned.program, process.execPath);
  assert.deepEqual(spawned.args, [
    playwrightCli(),
    "install",
    "chromium",
    "--with-deps",
  ]);
});

test("report --dir opens the report in a folder, outside a project too; without it, a project's", async () => {
  const cli = options(null);
  assert.equal(
    await runCli(
      ["report", "--dir", "nemo-check-report/phone", "--port", "9400"],
      cli
    ),
    0
  );
  assert.equal(cli.spawned.length, 1);
  const [spawned] = cli.spawned;
  assert.deepEqual(spawned.args, [
    playwrightCli(),
    "show-report",
    path.resolve("nemo-check-report/phone"),
    "--port",
    "9400",
  ]);
  assert.equal(spawned.cwd, process.cwd());

  const outside = options(null);
  assert.equal(await runCli(["report"], outside), 1);
  assert.match(outside.errors.join("\n"), /run `npx nemo init`/);
});

test("check runs outside a project: a bad address exits 2 with its usage", async () => {
  const cli = options(null);
  const errors: string[] = [];
  const original = console.error;
  console.error = (text: string) => errors.push(text);
  try {
    assert.equal(await runCli(["check", "not a site"], cli), 2);
  } finally {
    console.error = original;
  }
  assert.match(errors.join("\n"), /Usage: nemo check <url>/);
  assert.equal(cli.spawned.length, 0);
});

test("agent runs outside a project: no task exits 2 with its usage", async () => {
  const cli = options(null);
  const errors: string[] = [];
  const original = console.error;
  console.error = (text: string) => errors.push(text);
  try {
    assert.equal(await runCli(["agent", "https://example.com"], cli), 2);
  } finally {
    console.error = original;
  }
  assert.match(errors.join("\n"), /what should the agent check\?/);
  assert.match(errors.join("\n"), /Usage: nemo agent <url>/);
  assert.equal(cli.spawned.length, 0);
});
