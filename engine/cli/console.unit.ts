import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { IProcessCommand } from "../types";
import { consoleCommand, installedConsole } from "./console";

// A project with a nemo-qa-console of `version` in its node_modules (none: no console).
function project(version: string | null): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-console-"));
  fs.writeFileSync(path.join(root, "nemo.config.yaml"), "environments: {}\n");
  if (version !== null) {
    const folder = path.join(root, "node_modules", "nemo-qa-console");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(folder, "package.json"),
      JSON.stringify({ name: "nemo-qa-console", version })
    );
  }
  return root;
}

// What `nemo console <argv>` starts in `root` with nemo-qa `version` (a fake spawner records it).
async function started(
  root: string,
  version: string,
  argv: string[]
): Promise<IProcessCommand> {
  const spawned: IProcessCommand[] = [];
  const spawner = async (command: IProcessCommand): Promise<number> => {
    spawned.push(command);
    return 0;
  };
  assert.equal(
    await spawner(
      consoleCommand(argv, root, installedConsole(root), version, {})
    ),
    0
  );
  const [command] = spawned;
  assert.ok(command !== undefined);
  return command;
}

test("uses the local console of the same version, else npx with the exact version", async () => {
  const same = project("0.1.0");
  const local = await started(same, "0.1.0", ["--check"]);
  assert.equal(local.program, process.execPath);
  assert.deepEqual(local.args, [
    path.join(
      fs.realpathSync(path.join(same, "node_modules", "nemo-qa-console")),
      "dist",
      "main.js"
    ),
    "--check",
  ]);
  assert.equal(local.cwd, same);
  assert.equal(local.env.QA_CONSOLE_PROJECT, same);

  const older = await started(project("0.0.9"), "0.1.0", ["--port", "7400"]);
  assert.match(older.program, /^npx(\.cmd)?$/);
  assert.deepEqual(older.args, [
    "-y",
    "nemo-qa-console@0.1.0",
    "--port",
    "7400",
  ]);

  const none = project(null);
  assert.equal(installedConsole(none), null);
  const fetched = await started(none, "0.1.0", []);
  assert.deepEqual(fetched.args, ["-y", "nemo-qa-console@0.1.0"]);
  assert.equal(fetched.env.QA_CONSOLE_PROJECT, none);
});
