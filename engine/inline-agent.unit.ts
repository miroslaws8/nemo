import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { z } from "zod";
import {
  DEFAULT_INLINE_FAIL_IF,
  INLINE_SKILL_NAME,
  inlineReviews,
  inlineSkill,
  inlineTitle,
  reportWarnings,
} from "./inline-agent";
import { parseSkillSource, renderSkill, SKILL_TEMPLATE_PATH } from "./skills";
import { agentSkillOf, agentStep, inlineAgentOfStep } from "./steps/agent";
import type { IInlineAgent } from "./types";

const TEMPLATE = fs.readFileSync(SKILL_TEMPLATE_PATH, "utf8");

function parsed(input: unknown): IInlineAgent {
  const agent = inlineAgentOfStep(input);
  assert.ok(agent !== null, JSON.stringify(input));
  return agent;
}

function skillOf(input: unknown, title = "the landing works on a phone") {
  const found = inlineSkill(parsed(input), title);
  const read = parseSkillSource(found.name, found.yaml, TEMPLATE);
  assert.deepEqual(read.problems, []);
  assert.ok(read.skill !== null);
  return { found, skill: read.skill };
}

test("an inline agent step with only `do` is a read_only skill with the defaults", () => {
  const { found, skill } = skillOf({ do: "Scroll the whole page" });
  assert.equal(found.name, INLINE_SKILL_NAME);
  assert.equal(found.origin, "inline");
  assert.equal(found.version, null);
  assert.equal(found.folder, null);
  assert.equal(skill.safety, "read_only");
  assert.deepEqual(skill.steps, ["Scroll the whole page"]);
  assert.deepEqual(skill.fail_if, [DEFAULT_INLINE_FAIL_IF]);
  assert.equal(skill.title, "the landing works on a phone");
  assert.match(skill.description, /the landing works on a phone/);
  assert.equal(skill.screenshots, undefined);
  assert.deepEqual(skill.checks, []);
  assert.ok(skill.report.some((line) => line.includes("WARNING:")));
});

test("`do` and `fail_if` lists map onto steps and fail_if in order", () => {
  const { skill } = skillOf({
    do: ["Scroll the whole page", "Open the menu, then Pricing"],
    fail_if: ["a page scrolls sideways", "a price is cut off"],
  });
  assert.deepEqual(skill.steps, [
    "Scroll the whole page",
    "Open the menu, then Pricing",
  ]);
  assert.deepEqual(skill.fail_if, [
    "a page scrolls sideways",
    "a price is cut off",
  ]);
});

test("each check gets a screenshot NN-check.png that the skill lists", () => {
  const { skill } = skillOf({
    do: "Open Pricing",
    checks: ["Is every price readable?", "Is the menu closed?"],
  });
  assert.deepEqual(
    skill.checks.map((check) => check.screenshot),
    ["01-check.png", "02-check.png"]
  );
  assert.deepEqual(
    skill.checks.map((check) => check.question),
    ["Is every price readable?", "Is the menu closed?"]
  );
  assert.equal(skill.screenshots?.files.length, 2);
  assert.match(skill.screenshots?.files[0] ?? "", /`01-check\.png`/);
});

test("records_activity carries its side effects; arguments describe what the step passes", () => {
  const { skill } = skillOf({
    do: "Answer the first question",
    safety: "records_activity",
    side_effects: "one attempt for the test account",
    arguments: "/quiz/1",
  });
  assert.equal(skill.safety, "records_activity");
  assert.equal(skill.side_effects, "one attempt for the test account");
  assert.match(skill.arguments ?? "", /\/quiz\/1/);
});

test("a long test name still makes a valid skill (description at most 1024)", () => {
  const { skill } = skillOf({ do: "Look" }, "x".repeat(3000));
  assert.ok(skill.description.length <= 1024);
});

test("the rendered SKILL.md (attached) holds the steps and the default FAIL case", () => {
  const { found, skill } = skillOf({ do: "Scroll the whole page" });
  const markdown = renderSkill(found.name, skill, TEMPLATE, "attached");
  assert.match(markdown, /Scroll the whole page/);
  assert.match(markdown, /sideways/);
  assert.match(markdown, /WARNING:/);
});

test("an inline step refuses creates_data, records_activity without side_effects, an empty do and unknown fields", () => {
  const problems = (input: unknown): string => {
    const result = agentStep.schema.safeParse(input);
    assert.equal(result.success, false);
    return result.success ? "" : z.prettifyError(result.error);
  };
  assert.match(
    problems({ do: "Look", safety: "creates_data" }),
    /read_only or records_activity/
  );
  assert.match(
    problems({ do: "Look", safety: "records_activity" }),
    /side_effects/
  );
  assert.match(problems({ do: [] }), /do/);
  assert.match(problems({ do: "" }), /do/);
  assert.match(problems({ fail_if: "x" }), /do/);
  assert.match(problems({ do: "Look", fail_iff: "x" }), /fail_iff/);
  assert.match(problems({ do: "Look", checks: ["ok?"] }), /checks/);
  assert.match(
    problems({ do: "Look", skill: "qa-landing-mobile" }),
    /one of them/
  );
  assert.match(
    problems({ skill: "qa-landing-mobile", fail_if: "x" }),
    /fail_if is for an agent step written in the test/
  );
});

test("the named forms still parse, and say which skill they name", () => {
  assert.equal(agentSkillOf("qa-landing-mobile"), "qa-landing-mobile");
  assert.equal(
    agentSkillOf({ skill: "qa-landing-mobile", arguments: "/pricing" }),
    "qa-landing-mobile"
  );
  assert.equal(inlineAgentOfStep("qa-landing-mobile"), null);
  assert.equal(agentSkillOf({ do: "Look" }), null);
  assert.equal(
    agentStep.describe({ do: "Scroll the whole page" }),
    "agent: Scroll the whole page"
  );
  assert.equal(
    agentStep.describe({ skill: "qa-landing-mobile", arguments: "/pricing" }),
    "agent: qa-landing-mobile /pricing"
  );
});

test("an inline step's title quotes its first thing to do, shortened", () => {
  assert.equal(
    inlineTitle(parsed({ do: ["Open the menu", "Then Pricing"] })),
    "Open the menu"
  );
  assert.ok(inlineTitle(parsed({ do: "x".repeat(200) })).length <= 60);
});

test("an inline step that passed reviews its warnings and each check not answered yes", () => {
  assert.deepEqual(
    inlineReviews("RESULT: PASS\nWARNING: the footer overlaps", [
      { question: "Is every price readable?", verdict: "pass" },
      { question: "Is the menu closed?", verdict: "fail" },
      { question: "Is the logo sharp?", verdict: "unsure" },
      { question: "Is the FAQ open?", verdict: null },
    ]),
    [
      "agent warning: the footer overlaps",
      'agent check "Is the menu closed?": no',
      'agent check "Is the logo sharp?": unsure',
      'agent check "Is the FAQ open?": no answer',
    ]
  );
});

test("WARNING: lines of a report are its warnings, each once, at most ten", () => {
  assert.deepEqual(
    reportWarnings(
      [
        "RESULT: PASS",
        "- WARNING: the footer overlaps the cookie banner",
        "WARNING: a picture loads slowly",
        "* **WARNING:** the footer overlaps the cookie banner",
        "Nothing else.",
      ].join("\n")
    ),
    ["the footer overlaps the cookie banner", "a picture loads slowly"]
  );
  assert.deepEqual(reportWarnings(null), []);
  assert.deepEqual(reportWarnings("WARNING: none"), []);
  const many = Array.from({ length: 15 }, (_, index) => `WARNING: w${index}`);
  assert.equal(reportWarnings(many.join("\n")).length, 10);
});
