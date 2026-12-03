import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { SKILL_FILES, TEST_FILES } from "./files.ts";
import { VersionedFolder } from "./versioned-folder.ts";

function folder(files = TEST_FILES): { store: VersionedFolder; root: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "versioned-"));
  return { store: new VersionedFolder(root, files), root };
}

const NESTED = "regression/quizzes/x.test.yaml";

describe("VersionedFolder", () => {
  it("versions a nested name", async () => {
    const { store } = folder();
    await store.writeVersion(NESTED, [], null, "suite: one\n", "ann");
    const first = store.entry(NESTED);
    assert.ok(first !== null);
    await store.writeVersion(
      NESTED,
      first.versions,
      null,
      "suite: two\n",
      "bob"
    );
    assert.deepEqual(store.names(), [NESTED]);
    assert.equal(store.entry(NESTED)?.version, 2);
    assert.match(store.yamlOf(NESTED, 1) ?? "", /suite: one/);
    assert.match(store.yamlOf(NESTED, 2) ?? "", /suite: two/);
  });

  it("promote names the version in meta.json", async () => {
    const { store } = folder();
    await store.writeVersion(NESTED, [], null, "suite: one\n", null);
    const now = store.entry(NESTED);
    assert.ok(now !== null);
    await store.writeMeta(NESTED, now.versions, {
      version: 1,
      by: "op",
      at: "t",
    });
    assert.equal(store.entry(NESTED)?.prod?.version, 1);
  });

  it("a version file without the meta.json naming it leaves the previous version current", async () => {
    const { store, root } = folder();
    await store.writeVersion(NESTED, [], null, "suite: one\n", null);
    fs.mkdirSync(path.join(root, NESTED, "v2"), { recursive: true });
    fs.writeFileSync(
      path.join(root, NESTED, "v2", "test.yaml"),
      "suite: half\n"
    );
    assert.equal(store.entry(NESTED)?.version, 1);
  });

  it("skills stay one level and keep their file name", async () => {
    const { store, root } = folder(SKILL_FILES);
    await store.writeVersion(
      "qa-landing",
      [],
      null,
      "name: qa-landing\n",
      null
    );
    assert.ok(fs.existsSync(path.join(root, "qa-landing", "v1", "skill.yaml")));
    assert.deepEqual(store.names(), ["qa-landing"]);
  });
});
