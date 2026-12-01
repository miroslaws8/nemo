import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { CHECK_RECORD_FORMAT } from "./skill-schema";
import { renderSkill, parseSkillSource, SKILL_TEMPLATE_PATH } from "./skills";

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
