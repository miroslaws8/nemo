import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { ICommandResult } from "../types.ts";
import type { IProgramOptions } from "./commands.ts";
import { DepsCache, foldersUp, lockfileOf } from "./deps-cache.ts";

const COMMIT = "main (abc1234)";

// A 409 answer (HttpError: the module may be another copy than the test's, so by its shape).
function isRefusal(error: unknown): error is Error & { status: number } {
  return error instanceof Error && "status" in error && error.status === 409;
}

// A commit's files, as GitRepo.show reads them: null for a file it does not have.
function commit(
  files: Record<string, string>
): (file: string) => Promise<string | null> {
  return async (file) => files[file] ?? null;
}

interface IRan {
  program: string;
  args: string[];
  cwd: string;
  files: string[];
}

// A package manager that records what it was asked and installs an empty node_modules.
function fakeManager(): {
  ran: IRan[];
  run: (
    program: string,
    args: string[],
    options: IProgramOptions
  ) => Promise<ICommandResult>;
} {
  const ran: IRan[] = [];
  return {
    ran,
    run: async (program, args, options) => {
      ran.push({
        program,
        args,
        cwd: options.cwd,
        files: fs.readdirSync(options.cwd).sort(),
      });
      fs.mkdirSync(path.join(options.cwd, "node_modules"));
      return { code: 0, stdout: "", stderr: "" };
    },
  };
}

describe("a commit's packages", () => {
  it("an npm lock installs with npm ci", async () => {
    const lockfile = await lockfileOf(
      commit({
        "package.json": "{}",
        "package-lock.json": '{"lockfileVersion":3}',
      }),
      "",
      COMMIT
    );
    assert.equal(lockfile.manager, "npm");
    assert.equal(lockfile.file, "package-lock.json");

    const data = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-deps-"));
    const manager = fakeManager();
    const deps = new DepsCache(
      path.join(data, "deps"),
      {
        pnpmStore: path.join(data, "pnpm-store"),
        npmCache: path.join(data, "npm-cache"),
      },
      manager.run
    );
    const key = deps.keyOf(lockfile);
    assert.match(key, /^npm-[0-9a-f]{20}-node\d+$/);
    const modules = await deps.acquire(
      key,
      "{}",
      lockfile,
      new AbortController().signal
    );
    assert.equal(path.basename(modules), "node_modules");
    assert.ok(fs.existsSync(modules));
    const [install] = manager.ran;
    assert.ok(install !== undefined);
    assert.equal(install.program, "npm");
    assert.deepEqual(install.args.slice(0, 2), ["ci", "--ignore-scripts"]);
    assert.ok(install.args.includes(`--cache=${path.join(data, "npm-cache")}`));
    assert.deepEqual(install.files, ["package-lock.json", "package.json"]);

    // The same lockfile is installed once; pnpm's of the same text is another set.
    await deps.acquire(key, "{}", lockfile, new AbortController().signal);
    assert.equal(manager.ran.length, 1);
    assert.notEqual(deps.keyOf({ manager: "pnpm", text: lockfile.text }), key);
  });

  it("the lockfile of a sub-folder project is found at the repository root", async () => {
    assert.deepEqual(foldersUp("apps/qa"), ["apps/qa", "apps", ""]);
    assert.deepEqual(foldersUp(""), [""]);
    const lockfile = await lockfileOf(
      commit({
        "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
        "package.json": "{}",
        "apps/qa/nemo.config.yaml": "environments: {}\n",
      }),
      "apps/qa",
      COMMIT
    );
    assert.deepEqual(
      {
        manager: lockfile.manager,
        folder: lockfile.folder,
        file: lockfile.file,
      },
      { manager: "pnpm", folder: "", file: "pnpm-lock.yaml" }
    );
    // The project's own lockfile, nearer, wins.
    const own = await lockfileOf(
      commit({ "pnpm-lock.yaml": "a", "apps/qa/package-lock.json": "b" }),
      "apps/qa",
      COMMIT
    );
    assert.equal(own.file, "apps/qa/package-lock.json");
  });

  it("a yarn lock is refused", async () => {
    await assert.rejects(
      lockfileOf(
        commit({ "qa/yarn.lock": "# yarn\n", "qa/package.json": "{}" }),
        "qa",
        COMMIT
      ),
      (error: unknown) =>
        isRefusal(error) &&
        error.status === 409 &&
        error.message ===
          "main (abc1234): the console installs pnpm-lock.yaml or package-lock.json; found qa/yarn.lock"
    );
    await assert.rejects(
      lockfileOf(commit({}), "", COMMIT),
      /main \(abc1234\): the console installs pnpm-lock\.yaml or package-lock\.json; found none/
    );
  });
});
