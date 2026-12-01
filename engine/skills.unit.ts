import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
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

test("a skill with checks renders a Checks section with the verdict format", () => {
  const read = parseSkillSource(
    "qa-home",
    skillYaml(`${SCREENSHOTS}\n${CHECKS}`),
    template
  );
  assert.deepEqual(read.problems, []);
  assert.ok(read.skill !== null);
  const skillMd = renderSkill("qa-home", read.skill, template);
  assert.match(skillMd, /## Checks/);
  assert.match(skillMd, /On `01-home.png`: Is the headline whole\?/);
  assert.match(skillMd, /VERDICT: yes/);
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
