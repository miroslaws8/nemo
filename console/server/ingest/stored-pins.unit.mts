import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { StoredPins } from "./stored-pins.ts";

const TESTS = [{ path: "staging/a.test.yaml", version: 2, yaml: "suite: a\n" }];

describe("stored tests pinned per CI run", () => {
  it("the first answer for a run key and environment is kept and given again", () => {
    const pins = new StoredPins(
      fs.mkdtempSync(path.join(os.tmpdir(), "pins-"))
    );
    assert.equal(pins.get("bitbucket-7", "staging"), null);
    pins.keep("bitbucket-7", "staging", TESTS);
    assert.deepEqual(pins.get("bitbucket-7", "staging"), TESTS);
    assert.equal(pins.get("bitbucket-7", "prod"), null);
  });

  it("pins older than 30 days are pruned", () => {
    const state = fs.mkdtempSync(path.join(os.tmpdir(), "pins-"));
    const pins = new StoredPins(state);
    pins.keep("bitbucket-1", "staging", TESTS);
    const old = new Date(Date.now() - 31 * 24 * 3600 * 1000);
    for (const file of fs.readdirSync(path.join(state, "ci-stored-tests"))) {
      fs.utimesSync(path.join(state, "ci-stored-tests", file), old, old);
    }
    pins.prune();
    assert.equal(pins.get("bitbucket-1", "staging"), null);
  });

  it("a key that is not a CI run key is refused", () => {
    const pins = new StoredPins(
      fs.mkdtempSync(path.join(os.tmpdir(), "pins-"))
    );
    assert.throws(() => pins.keep("../x", "staging", TESTS), /CI run key/);
  });
});
