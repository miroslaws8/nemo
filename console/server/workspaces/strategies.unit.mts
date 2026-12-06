import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { protocolOf } from "./strategies.ts";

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
