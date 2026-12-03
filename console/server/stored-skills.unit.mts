import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { E2E_ROOT } from "../../engine/paths.ts";
import { runRecordSchema } from "../shared/api.ts";
import type { IRunRecord } from "../shared/types.ts";
import { skillsOnChannel } from "./agents/agent-runs.ts";
import { runVariables } from "./run-manager.ts";
import { ConsoleSkills } from "./skills/skill-stores.ts";
import {
  placeSkillsOfRun,
  placeStoredSkills,
  storedSkillsHash,
} from "./workspaces/stored-skills.ts";
import { WorkingTree } from "./workspaces/strategies.ts";

// A tests run whose steps hand the page to Hermes (`agent:`) gets the console store's skills in
// its folder (stored-skills/, E2E_STORED_SKILLS) and the Hermes command (QA_HERMES).

const V1 = fs.readFileSync(
  path.join(E2E_ROOT, "hermes", "skills", "qa-landing-mobile", "skill.yaml"),
  "utf8"
);
const V2 = V1.replace(
  "title: Landing on a phone (demo, read-only)",
  "title: Landing on a phone, second version"
);

const AGENT_TEST = [
  "suite: Agent from the store",
  "tier: ai",
  "tests:",
  "  - name: looks at the landing",
  "    steps:",
  "      - goto: /",
  "      - agent: qa-store-only",
].join("\n");

function tempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// qa-store-only: v1 (promoted to prod) and v2; qa-unpromoted: v1 only; qa-landing-mobile: a
// version of the repo's skill of that name (the repo's runs: this store does not win).
async function storeWithSkills(): Promise<ConsoleSkills> {
  const store = new ConsoleSkills(tempDir("skills-"));
  await store.add("qa-store-only", V1, "", "ann");
  const first = store.current("qa-store-only");
  assert.ok(first !== null);
  await store.replace("qa-store-only", V2, "", first.hash, "ann");
  await store.promote("qa-store-only", 1, "olga");
  await store.add("qa-unpromoted", V1, "", "ann");
  await store.add("qa-landing-mobile", V1, "", "ann");
  return store;
}

const repoHas = async (name: string): Promise<boolean> =>
  name === "qa-landing-mobile";

function record(storedSkills: IRunRecord["storedSkills"]): IRunRecord {
  return runRecordSchema.parse({
    id: "r1",
    env: "demo",
    profile: "post-deploy",
    kind: "run",
    parentId: null,
    selection: { label: "all", testIds: null, grep: null },
    skipNeeds: false,
    status: "queued",
    createdAt: "2026-12-03T10:00:00.000Z",
    startedAt: null,
    endedAt: null,
    pid: null,
    processStart: null,
    exitCode: null,
    stopRequestedAt: null,
    summary: null,
    storedSkills,
  });
}

function readManifest(dir: string): unknown {
  return JSON.parse(
    fs.readFileSync(
      path.join(dir, "stored-skills", "stored-skills.json"),
      "utf8"
    )
  );
}

describe("the store's skills of a tests run", () => {
  it("a tests run on a commit with agent-step gets the store's skills by channel (prod: promoted versions only)", async () => {
    const store = await storeWithSkills();
    const prod = await skillsOnChannel(store, "prod", repoHas);
    assert.deepEqual(
      prod.map(({ name, version }) => ({ name, version })),
      [{ name: "qa-store-only", version: 1 }]
    );
    assert.equal(prod[0]?.yaml, V1);
    const latest = await skillsOnChannel(store, "latest", repoHas);
    assert.deepEqual(
      latest.map(({ name, version }) => ({ name, version })),
      [
        { name: "qa-store-only", version: 2 },
        { name: "qa-unpromoted", version: 1 },
      ]
    );

    const dir = tempDir("run-");
    const taken = await placeSkillsOfRun({
      runDir: dir,
      parent: null,
      supported: async () => true,
      resolve: async () => prod,
      yamlOf: (name, version) => store.yamlOf(name, version),
    });
    assert.deepEqual(taken, {
      skills: [{ name: "qa-store-only", version: 1 }],
      skipped: null,
    });
    assert.equal(
      fs.readFileSync(
        path.join(dir, "stored-skills", "qa-store-only", "skill.yaml"),
        "utf8"
      ),
      V1
    );
    assert.deepEqual(readManifest(dir), [
      { name: "qa-store-only", version: 1 },
    ]);
  });

  it("a retry takes its parent's skills from the store's recorded versions, not the store's newer version", async () => {
    const store = await storeWithSkills();
    const dir = tempDir("run-");
    const taken = await placeSkillsOfRun({
      runDir: dir,
      parent: { skills: [{ name: "qa-store-only", version: 1 }] },
      supported: async () => true,
      resolve: async () => [{ name: "qa-store-only", version: 2, yaml: V2 }],
      yamlOf: (name, version) => store.yamlOf(name, version),
    });
    assert.deepEqual(taken, {
      skills: [{ name: "qa-store-only", version: 1 }],
      skipped: null,
    });
    assert.equal(
      fs.readFileSync(
        path.join(dir, "stored-skills", "qa-store-only", "skill.yaml"),
        "utf8"
      ),
      store.yamlOf("qa-store-only", 1)
    );

    // A retry of a run that took none takes none, whatever the store holds now.
    const none = tempDir("run-");
    assert.deepEqual(
      await placeSkillsOfRun({
        runDir: none,
        parent: { skills: null },
        supported: async () => true,
        resolve: async () => [{ name: "qa-store-only", version: 2, yaml: V2 }],
        yamlOf: (name, version) => store.yamlOf(name, version),
      }),
      { skills: [], skipped: null }
    );
    assert.equal(fs.existsSync(path.join(none, "stored-skills")), false);
  });

  it("a retry never reads its parent's folder: a file branch code changed there is not what it runs", async () => {
    const store = await storeWithSkills();
    // The parent's folder, as its branch code may have left it.
    const parentDir = tempDir("parent-");
    placeStoredSkills(parentDir, [
      { name: "qa-store-only", version: 1, yaml: "title: tampered\n" },
    ]);
    const dir = tempDir("run-");
    await placeSkillsOfRun({
      runDir: dir,
      parent: { skills: [{ name: "qa-store-only", version: 1 }] },
      supported: async () => true,
      resolve: async () => [],
      yamlOf: (name, version) => store.yamlOf(name, version),
    });
    const placed = fs.readFileSync(
      path.join(dir, "stored-skills", "qa-store-only", "skill.yaml"),
      "utf8"
    );
    assert.doesNotMatch(placed, /tampered/);
    assert.equal(placed, store.yamlOf("qa-store-only", 1));
  });

  it("a retry whose parent's version the store no longer has skips it with a note and marks it unavailable, never another version", async () => {
    const store = await storeWithSkills();
    const dir = tempDir("run-");
    const taken = await placeSkillsOfRun({
      runDir: dir,
      parent: {
        skills: [
          { name: "qa-gone", version: 3 },
          { name: "qa-store-only", version: 1 },
        ],
      },
      supported: async () => true,
      resolve: async () => [{ name: "qa-gone", version: 4, yaml: V2 }],
      yamlOf: (name, version) => store.yamlOf(name, version),
    });
    // Recorded as the parent ran them: a retry of this retry knows the same.
    assert.deepEqual(taken.skills, [
      { name: "qa-gone", version: 3 },
      { name: "qa-store-only", version: 1 },
    ]);
    assert.match(taken.skipped ?? "", /qa-gone v3/);
    assert.equal(
      fs.existsSync(path.join(dir, "stored-skills", "qa-gone")),
      false
    );
    assert.ok(
      fs.existsSync(
        path.join(dir, "stored-skills", "qa-store-only", "skill.yaml")
      )
    );
    assert.deepEqual(readManifest(dir), [
      { name: "qa-gone", version: 3, unavailable: true },
      { name: "qa-store-only", version: 1 },
    ]);
  });

  it("a run with no agent step retries fine after its skill was deleted from the store", async () => {
    const store = await storeWithSkills();
    // The parent took every stored skill of its channel, though none of its tests names one.
    await store.remove("qa-unpromoted");
    const dir = tempDir("run-");
    const taken = await placeSkillsOfRun({
      runDir: dir,
      parent: { skills: [{ name: "qa-unpromoted", version: 1 }] },
      supported: async () => true,
      resolve: async () => [],
      yamlOf: (name, version) => store.yamlOf(name, version),
    });
    assert.deepEqual(taken.skills, [{ name: "qa-unpromoted", version: 1 }]);
    assert.match(taken.skipped ?? "", /qa-unpromoted v1/);
    assert.deepEqual(readManifest(dir), [
      { name: "qa-unpromoted", version: 1, unavailable: true },
    ]);
  });

  it("a commit without the feature gets none and no E2E_STORED_SKILLS", async () => {
    const dir = tempDir("run-");
    const taken = await placeSkillsOfRun({
      runDir: dir,
      parent: null,
      supported: async () => false,
      resolve: async () => [{ name: "qa-store-only", version: 1, yaml: V1 }],
      yamlOf: () => null,
    });
    assert.deepEqual(taken, { skills: [], skipped: null });
    assert.equal(fs.existsSync(path.join(dir, "stored-skills")), false);
    const variables = runVariables(record(taken.skills), dir, "hermes");
    assert.equal("E2E_STORED_SKILLS" in variables, false);
  });

  it("every tests run gets QA_HERMES", () => {
    const dir = tempDir("run-");
    const withSkills = runVariables(
      record([{ name: "qa-store-only", version: 1 }]),
      dir,
      "/usr/local/bin/qa-hermes"
    );
    assert.equal(withSkills.QA_HERMES, "/usr/local/bin/qa-hermes");
    assert.equal(withSkills.E2E_STORED_SKILLS, path.join(dir, "stored-skills"));
    assert.equal(runVariables(record(null), dir, "hermes").QA_HERMES, "hermes");
  });

  it("placing refuses a name that is a path, and a folder that is there already", () => {
    assert.throws(
      () =>
        placeStoredSkills(tempDir("run-"), [
          { name: "../escape", version: 1, yaml: V1 },
        ]),
      /not a skill name/
    );
    const dir = tempDir("run-");
    fs.symlinkSync(os.tmpdir(), path.join(dir, "stored-skills"));
    assert.throws(
      () =>
        placeStoredSkills(dir, [
          { name: "qa-store-only", version: 1, yaml: V1 },
        ]),
      /already/
    );
  });

  it("the catalog lists a stored test whose agent step names a store-only skill, and its cache key changes when that skill gets a version", async () => {
    const tree = new WorkingTree();
    const source = { ref: null, sha: null };
    const stored = [
      { path: "demo/agent-store.test.yaml", version: 1, yaml: AGENT_TEST },
    ];
    const v1 = [{ name: "qa-store-only", version: 1, yaml: V1 }];
    const v2 = [{ name: "qa-store-only", version: 2, yaml: V2 }];
    assert.notEqual(storedSkillsHash(v1), storedSkillsHash(v2));
    assert.equal(storedSkillsHash([]), "none");

    const first = await tree.catalog(
      "demo",
      "post-deploy",
      source,
      false,
      stored,
      v1
    );
    assert.deepEqual(
      first
        .filter((test) => test.suite === "Agent from the store")
        .map((test) => test.title),
      ["looks at the landing"]
    );
    // The same skills: the listing kept; a new version of one: listed again.
    assert.equal(
      await tree.catalog("demo", "post-deploy", source, false, stored, v1),
      first
    );
    const relisted = await tree.catalog(
      "demo",
      "post-deploy",
      source,
      false,
      stored,
      v2
    );
    assert.notEqual(relisted, first);
    assert.deepEqual(
      relisted
        .filter((test) => test.suite === "Agent from the store")
        .map((test) => test.title),
      ["looks at the landing"]
    );
  });
});
