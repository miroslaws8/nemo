import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CHECK_RECORD_FORMAT } from "./skill-schema";
import {
  renderSkill,
  parseSkillSource,
  SKILL_TEMPLATE_PATH,
  skillsDirectory,
} from "./skills";

const template = fs.readFileSync(SKILL_TEMPLATE_PATH, "utf8");

function skillYaml(extra: string): string {
  return [
    "description: Looks at the home page.",
    "title: Home",
    "summary: Opens the home page.",
    "safety: read_only",
    "steps:",
    "  - Open the home page.",
    "report:",
    "  - What it saw.",
    "fail_if:",
    "  - The page is empty.",
    extra,
  ].join("\n");
}

const SCREENSHOTS = [
  "screenshots:",
  "  folder: home",
  "  files:",
  '    - "`01-home.png`: the top"',
].join("\n");

const CHECKS = [
  "checks:",
  "  - screenshot: 01-home.png",
  "    question: Is the headline whole?",
].join("\n");

test("a skill with checks renders a numbered Checks section with the record format", () => {
  const read = parseSkillSource(
    "qa-home",
    skillYaml(`${SCREENSHOTS}\n${CHECKS}`),
    template
  );
  assert.deepEqual(read.problems, []);
  assert.ok(read.skill !== null);
  const skillMd = renderSkill("qa-home", read.skill, template);
  assert.match(skillMd, /## Checks/);
  assert.match(skillMd, /^1\. On `01-home.png`: Is the headline whole\?$/m);
  assert.ok(skillMd.includes(CHECK_RECORD_FORMAT));
});

test("a skill without checks renders no Checks section", () => {
  const read = parseSkillSource("qa-home", skillYaml(SCREENSHOTS), template);
  assert.deepEqual(read.problems, []);
  assert.ok(read.skillMd !== null);
  assert.ok(!read.skillMd.includes("## Checks"));
});

test("a check naming a screenshot that is not listed is a problem at checks.0.screenshot", () => {
  const read = parseSkillSource(
    "qa-home",
    skillYaml(
      `${SCREENSHOTS}\nchecks:\n  - screenshot: 02-menu.png\n    question: Is the menu open?`
    ),
    template
  );
  assert.deepEqual(
    read.problems.map((found) => found.path),
    [["checks", 0, "screenshot"]]
  );
});

test("checks without screenshots are a problem at checks", () => {
  const read = parseSkillSource("qa-home", skillYaml(CHECKS), template);
  assert.deepEqual(
    read.problems.map((found) => found.path),
    [["checks"]]
  );
});

test("a check's screenshot matches a listed file name as a whole", () => {
  const read = parseSkillSource(
    "qa-home",
    skillYaml(
      `${SCREENSHOTS}\nchecks:\n  - screenshot: 1-home.png\n    question: Is the headline whole?`
    ),
    template
  );
  assert.deepEqual(
    read.problems.map((found) => found.path),
    [["checks", 0, "screenshot"]]
  );
});

test("creates_data without side_effects keeps its own message on the safety line", () => {
  const read = parseSkillSource(
    "qa-home",
    skillYaml("").replace("safety: read_only", "safety: creates_data"),
    template
  );
  assert.equal(read.problems.length, 1);
  assert.deepEqual(read.problems[0].path, ["side_effects"]);
  assert.match(read.problems[0].message, /^`side_effects` is missing: /);
  assert.equal(read.problems[0].line, 4);
});

test("check rendering of every repo skill equals its committed SKILL.md", () => {
  const folders = fs
    .readdirSync(skillsDirectory(), { withFileTypes: true })
    .filter((entry) => entry.isDirectory());
  assert.ok(folders.length > 0);
  for (const folder of folders) {
    const base = path.join(skillsDirectory(), folder.name);
    const read = parseSkillSource(
      folder.name,
      fs.readFileSync(path.join(base, "skill.yaml"), "utf8"),
      template
    );
    assert.ok(read.skill !== null, folder.name);
    assert.equal(
      renderSkill(folder.name, read.skill, template, "check"),
      fs.readFileSync(path.join(base, "SKILL.md"), "utf8"),
      folder.name
    );
  }
});

test("attached rendering has the attached block, no Start at, and still the steps, checks and report", () => {
  const read = parseSkillSource(
    "qa-home",
    skillYaml(`start_at: /home\n${SCREENSHOTS}\n${CHECKS}`),
    template
  );
  assert.deepEqual(read.problems, []);
  assert.ok(read.skill !== null);
  const checkMd = renderSkill("qa-home", read.skill, template);
  assert.match(checkMd, /^Start at `<base>\/home`\.$/m);
  assert.ok(!checkMd.includes("You are attached"));
  const attachedMd = renderSkill("qa-home", read.skill, template, "attached");
  assert.match(attachedMd, /\*\*You are attached to a test's browser\.\*\*/);
  assert.ok(attachedMd.includes("the test's session was lost"));
  assert.ok(!attachedMd.includes("Start at"));
  assert.match(attachedMd, /^1\. Open the home page\.$/m);
  assert.match(attachedMd, /## Checks/);
  assert.match(attachedMd, /^1\. On `01-home.png`/m);
  assert.match(attachedMd, /^## Report$/m);
});

test("attached rendering mentions no login or vault outside its own block", () => {
  for (const safety of ["read_only", "records_activity"]) {
    const read = parseSkillSource(
      "qa-home",
      skillYaml(`start_at: /home`).replace(
        "safety: read_only",
        safety === "read_only"
          ? "safety: read_only"
          : "safety: records_activity\nside_effects: it records a visit"
      ),
      template
    );
    assert.ok(read.skill !== null, safety);
    const attachedMd = renderSkill("qa-home", read.skill, template, "attached");
    const outside = attachedMd.replace(
      /\*\*You are attached to a test's browser\.\*\*[\s\S]*?session was lost`\.\n/,
      ""
    );
    assert.ok(outside.length < attachedMd.length, safety);
    assert.doesNotMatch(outside, /vault|log in|logging in/i, safety);
  }
});
