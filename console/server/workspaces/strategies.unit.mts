import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { spawnSync } from "node:child_process";
import { nemoRootOf } from "../../../engine/installs.ts";
import type { IRunners } from "../types.ts";
import { GitSnapshots, installedNemo, protocolOf } from "./strategies.ts";

// A 409 answer (HttpError: the module may be another copy than the test's, so by its shape).
function isRefusal(error: unknown): error is Error & { status: number } {
  return error instanceof Error && "status" in error && error.status === 409;
}

// The node_modules a commit's lockfile installed: with a nemo-qa speaking `version`, or none.
function installed(version: number | null): string {
  const modules = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "nemo-modules-")),
    "node_modules"
  );
  fs.mkdirSync(modules);
  if (version !== null) {
    const engine = path.join(modules, "nemo-qa", "engine");
    fs.mkdirSync(engine, { recursive: true });
    fs.writeFileSync(
      path.join(modules, "nemo-qa", "package.json"),
      '{"name":"nemo-qa","version":"0.1.0"}'
    );
    fs.writeFileSync(
      path.join(engine, "console-protocol.json"),
      JSON.stringify({ version, features: ["stored-tests"] })
    );
  }
  return modules;
}

describe("a commit's protocol", () => {
  it("is read from the nemo-qa its packages installed", () => {
    assert.deepEqual(protocolOf(installed(7), "main (abc1234)"), {
      version: 7,
      features: ["stored-tests"],
    });
  });

  it("a commit without nemo-qa is refused with its ref", () => {
    assert.throws(
      () => protocolOf(installed(null), "develop (abc1234)"),
      (error: unknown) =>
        isRefusal(error) &&
        error.status === 409 &&
        error.message === "develop (abc1234) does not depend on nemo-qa"
    );
  });
});

describe("a snapshot's nemo-qa", () => {
  it("is the one its packages installed (whose protocol was read), not one checked in under the project", () => {
    const modules = installed(7);
    // The commit's files: a project that checked in a node_modules of its own, and the packages'
    // node_modules linked at the lockfile's folder (the repository's root), as makeSnapshot does.
    const snapshot = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-snapshot-"));
    const project = path.join(snapshot, "qa");
    const checkedIn = path.join(project, "node_modules", "nemo-qa");
    fs.mkdirSync(checkedIn, { recursive: true });
    fs.writeFileSync(
      path.join(checkedIn, "package.json"),
      '{"name":"nemo-qa","version":"9.9.9"}'
    );
    fs.symlinkSync(modules, path.join(snapshot, "node_modules"), "dir");
    // Resolved from the project, as runs once were: the checked-in copy, past the protocol check.
    assert.equal(nemoRootOf(project), fs.realpathSync(checkedIn));

    assert.equal(
      installedNemo(modules, "main (abc1234)"),
      fs.realpathSync(path.join(modules, "nemo-qa"))
    );
  });

  it("a commit whose packages have no nemo-qa is refused with its ref", () => {
    assert.throws(
      () => installedNemo(installed(null), "develop (abc1234)"),
      (error: unknown) =>
        isRefusal(error) &&
        error.message === "develop (abc1234) does not depend on nemo-qa"
    );
  });
});

const NO_RUNNERS: IRunners = {
  setUp: () => [],
  node: () => {
    throw new Error("no runner in this test");
  },
  command: () => {
    throw new Error("no runner in this test");
  },
  variables: () => ({}),
  authDir: () => null,
  share: () => undefined,
  kill: () => undefined,
};

function git(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

describe("what a commit's engine supports", () => {
  const folders: string[] = [];
  after(() => {
    for (const folder of folders) {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it("a commit whose packages cannot be installed says why, not that its engine lacks the feature", async () => {
    // A test project whose only lockfile is yarn's: the console installs pnpm's or npm's.
    const repository = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-repo-"));
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-data-"));
    folders.push(repository, dataDir);
    fs.writeFileSync(path.join(repository, "package.json"), "{}\n");
    fs.writeFileSync(path.join(repository, "yarn.lock"), "\n");
    git(repository, ["init", "--quiet", "--initial-branch=main"]);
    git(repository, ["add", "package.json", "yarn.lock"]);
    git(repository, [
      "-c",
      "user.name=nemo",
      "-c",
      "user.email=nemo@example.com",
      "commit",
      "--quiet",
      "-m",
      "a project",
    ]);
    const sha = git(repository, ["rev-parse", "HEAD"]);
    // The console's clone of it, as its first fetch leaves it.
    fs.mkdirSync(path.join(dataDir, "git"));
    git(dataDir, [
      "clone",
      "--quiet",
      "--bare",
      repository,
      path.join("git", "nemo.git"),
    ]);
    const workspace = new GitSnapshots(
      { dataDir },
      { url: repository, token: null, projectPath: "" },
      NO_RUNNERS
    );

    await assert.rejects(
      workspace.supports({ ref: "main", sha }, "agent-step"),
      (error: unknown) =>
        error instanceof Error &&
        error.message ===
          `main (${sha.slice(
            0,
            7
          )}): the console installs pnpm-lock.yaml or package-lock.json; found yarn.lock`
    );
  });
});
