import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { HttpError } from "../http-error.ts";
import type { IBucket } from "../types.ts";
import { BucketMirror } from "./bucket-mirror.ts";
import { SKILL_FILES, TEST_FILES } from "./files.ts";

/** An S3 bucket in memory, with IfNoneMatch: a second writer of a new key is refused. */
function memoryBucket(): IBucket & { objects: Map<string, string> } {
  const objects = new Map<string, string>();
  let etag = 0;
  const etags = new Map<string, string>();
  return {
    objects,
    async list(prefix) {
      return [...objects.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => ({ key, etag: etags.get(key) ?? "" }));
    },
    async read(key) {
      return objects.get(key) ?? "";
    },
    async write(key, text, onlyIfNew, ifMatch) {
      if (onlyIfNew && objects.has(key)) {
        throw new HttpError(
          409,
          "Another console wrote this version first: open it again"
        );
      }
      if (ifMatch !== undefined && etags.get(key) !== ifMatch) {
        throw new HttpError(
          409,
          "Another console changed it first: open it again"
        );
      }
      objects.set(key, text);
      etag += 1;
      etags.set(key, `e${etag}`);
    },
    async remove(key) {
      objects.delete(key);
    },
  };
}

function mirror(
  bucket: IBucket,
  folder: string,
  files = TEST_FILES
): BucketMirror {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mirror-"));
  return new BucketMirror(
    bucket,
    folder,
    path.join(root, files.mirrorDir),
    files
  );
}

const NESTED = "regression/quizzes/x.test.yaml";

describe("BucketMirror", () => {
  it("a nested name is published and synced back", async () => {
    const bucket = memoryBucket();
    const one = mirror(bucket, "team/tests/");
    await one.publish(NESTED, [], null, "suite: one\n", "ann");
    assert.ok(bucket.objects.has(`team/tests/${NESTED}/v1/test.yaml`));
    const other = mirror(bucket, "team/tests/");
    await other.sync();
    assert.equal(other.local.entry(NESTED)?.version, 1);
  });

  it("two consoles writing the same new version: the second is refused, nothing is lost", async () => {
    const bucket = memoryBucket();
    const one = mirror(bucket, "team/tests/");
    const two = mirror(bucket, "team/tests/");
    await one.publish(NESTED, [], null, "suite: one\n", "ann");
    await assert.rejects(
      two.publish(NESTED, [], null, "suite: two\n", "bob"),
      /Another console wrote this version first/
    );
    await two.sync();
    assert.match(two.local.yamlOf(NESTED, 1) ?? "", /suite: one/);
  });

  it("skills keep their layout", async () => {
    const bucket = memoryBucket();
    const skills = mirror(bucket, "team/skills/", SKILL_FILES);
    await skills.publish("qa-landing", [], null, "name: qa-landing\n", null);
    assert.ok(bucket.objects.has("team/skills/qa-landing/v1/skill.yaml"));
    assert.ok(bucket.objects.has("team/skills/qa-landing/meta.json"));
  });
});

describe("meta.json races", () => {
  it("a promote and a new version on two consoles: the later one is refused, no version is lost", async () => {
    const bucket = memoryBucket();
    const one = mirror(bucket, "team/tests/");
    const two = mirror(bucket, "team/tests/");
    await one.publish(NESTED, [], null, "suite: one\n", "ann");
    await two.sync();
    const seenByTwo = two.local.entry(NESTED);
    assert.ok(seenByTwo !== null);
    // One adds v2; two, still on what it saw, promotes v1.
    const seenByOne = one.local.entry(NESTED);
    assert.ok(seenByOne !== null);
    await one.publish(
      NESTED,
      seenByOne.versions,
      seenByOne.prod,
      "suite: two\n",
      "ann"
    );
    await assert.rejects(
      two.writeMeta(NESTED, seenByTwo.versions, {
        version: 1,
        by: "op",
        at: "t",
      }),
      /changed it first/
    );
    await two.sync();
    assert.equal(two.local.entry(NESTED)?.version, 2);
  });
});
