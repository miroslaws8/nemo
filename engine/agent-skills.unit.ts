import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  agentSkillProblem,
  findAgentSkill,
  STORED_SKILLS_MANIFEST,
  unavailableSkill,
} from "./agent-skills";

function skillYaml(safety: string, summary = "Looks."): string {
  return [
    "description: Looks at the home page.",
    "title: Home",
    `summary: ${summary}`,
    `safety: ${safety}`,
    ...(safety === "read_only" ? [] : ["side_effects: it records a visit"]),
    "steps:",
    "  - Open the home page.",
    "report:",
    "  - What it saw.",
    "fail_if:",
    "  - The page is empty.",
  ].join("\n");
}

function storedFolder(
  skills: Record<string, string>,
  manifest: { name: string; version: number; unavailable?: boolean }[]
): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "stored-skills-"));
  for (const [name, yaml] of Object.entries(skills)) {
    fs.mkdirSync(path.join(folder, name));
    fs.writeFileSync(path.join(folder, name, "skill.yaml"), yaml);
  }
  fs.writeFileSync(
    path.join(folder, STORED_SKILLS_MANIFEST),
    JSON.stringify(manifest)
  );
  return folder;
}

function withStored<TResult>(
  folder: string | null,
  run: () => TResult
): TResult {
  const before = process.env.E2E_STORED_SKILLS;
  if (folder === null) {
    delete process.env.E2E_STORED_SKILLS;
  } else {
    process.env.E2E_STORED_SKILLS = folder;
  }
  try {
    return run();
  } finally {
    if (before === undefined) {
      delete process.env.E2E_STORED_SKILLS;
    } else {
      process.env.E2E_STORED_SKILLS = before;
    }
  }
}

test("a repo skill is found with its folder and no version", () => {
  const found = withStored(null, () => findAgentSkill("qa-landing-mobile"));
  assert.ok(found !== null);
  assert.equal(found.origin, "repo");
  assert.equal(found.version, null);
  assert.ok(found.folder !== null);
  assert.equal(agentSkillProblem("qa-landing-mobile", findAgentSkill), null);
});

test("a placed stored skill wins over the repo's, with its version from the manifest", () => {
  const folder = storedFolder(
    { "qa-landing-mobile": skillYaml("read_only", "From the store.") },
    [{ name: "qa-landing-mobile", version: 4 }]
  );
  const found = withStored(folder, () => findAgentSkill("qa-landing-mobile"));
  assert.ok(found !== null);
  assert.equal(found.origin, "store");
  assert.equal(found.version, 4);
  assert.equal(found.folder, null);
  assert.ok(found.yaml.includes("From the store."));
});

test("a placed skill marked unavailable (its version gone from the store) is never the repo's, and says so", () => {
  const folder = storedFolder({}, [
    { name: "qa-landing-mobile", version: 3, unavailable: true },
  ]);
  withStored(folder, () => {
    assert.equal(findAgentSkill("qa-landing-mobile"), null);
    assert.equal(
      unavailableSkill("qa-landing-mobile"),
      "qa-landing-mobile v3 is no longer in the store"
    );
    assert.equal(unavailableSkill("qa-other"), null);
  });
  withStored(null, () => {
    assert.equal(unavailableSkill("qa-landing-mobile"), null);
  });
});

test("an unknown name says where it looked", () => {
  withStored(null, () => {
    assert.equal(findAgentSkill("qa-nope"), null);
    assert.equal(
      agentSkillProblem("qa-nope", findAgentSkill),
      "no skill qa-nope in hermes/skills (or the console's store)"
    );
  });
});

test("a creates_data skill is refused with that message", () => {
  const folder = storedFolder({ "qa-make": skillYaml("creates_data") }, [
    { name: "qa-make", version: 1 },
  ]);
  withStored(folder, () => {
    assert.equal(
      agentSkillProblem("qa-make", findAgentSkill),
      "qa-make creates data (safety: creates_data): an agent step takes read_only or records_activity skills"
    );
  });
});

test("a records_activity skill is accepted", () => {
  const folder = storedFolder({ "qa-visit": skillYaml("records_activity") }, [
    { name: "qa-visit", version: 1 },
  ]);
  withStored(folder, () => {
    assert.equal(agentSkillProblem("qa-visit", findAgentSkill), null);
  });
});

test("a skill.yaml with problems names the first", () => {
  const folder = storedFolder({ "qa-bad": "description: x\ntitle: T\n" }, []);
  withStored(folder, () => {
    const found = findAgentSkill("qa-bad");
    assert.ok(found !== null);
    assert.equal(found.version, null);
    const message = agentSkillProblem("qa-bad", findAgentSkill);
    assert.ok(message !== null);
    assert.match(message, /^qa-bad is not a skill: .+/);
  });
});

test("a malformed manifest is an error that names the file", () => {
  const folder = storedFolder({ "qa-x": skillYaml("read_only") }, []);
  fs.writeFileSync(path.join(folder, STORED_SKILLS_MANIFEST), '{"a":1}');
  withStored(folder, () => {
    assert.throws(() => findAgentSkill("qa-x"), /stored-skills\.json/);
  });
});

test("a name that is not one folder is not found", () => {
  withStored(null, () => {
    for (const name of ["..", "a/b", "", "."]) {
      assert.equal(findAgentSkill(name), null, JSON.stringify(name));
    }
  });
});
