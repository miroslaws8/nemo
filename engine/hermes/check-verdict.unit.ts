import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { CHECK_RECORD_FORMAT } from "../skill-schema.ts";
import {
  parseSkillSource,
  renderSkill,
  SKILL_TEMPLATE_PATH,
} from "../skills.ts";
import {
  checksOfSkill,
  checkVerdicts,
  recordedChecks,
} from "./check-verdict.mts";
import type { ISkillCheck } from "./check-verdict.mts";
import type { IStepAi } from "./stream.mts";

// The one verdict a command records (none, or the first of several).
function checkVerdict(command: string, checks: ISkillCheck[]): IStepAi | null {
  return checkVerdicts(command, checks)[0]?.ai ?? null;
}

const template = fs.readFileSync(SKILL_TEMPLATE_PATH, "utf8");

// A skill with two checks, as `pnpm skills` (and a stored skill's launch) writes its SKILL.md.
const SKILL_YAML = [
  "description: Looks at the home page and its menu.",
  "title: Home",
  "summary: Opens the home page.",
  "safety: read_only",
  "steps:",
  "  - Open the home page.",
  "  - Open the menu.",
  "screenshots:",
  "  folder: home",
  "  files:",
  '    - "`01-home.png`: the top"',
  '    - "`02-menu.png`: the open menu"',
  "checks:",
  "  - screenshot: 01-home.png",
  "    question: Is the headline whole?",
  "  - screenshot: 02-menu.png",
  "    question: Is the menu open, with every link large enough to tap?",
  "report:",
  "  - What it saw.",
  "fail_if:",
  "  - The page is empty.",
].join("\n");

function renderedSkill(): string {
  const read = parseSkillSource("qa-home", SKILL_YAML, template);
  assert.deepEqual(read.problems, []);
  assert.ok(read.skill !== null);
  return renderSkill("qa-home", read.skill, template);
}

const CHECKS = [
  { screenshot: "01-home.png", question: "Is the headline whole?" },
  { screenshot: "03-pricing.png", question: "Are all prices readable?" },
];

describe("checksOfSkill", () => {
  it("reads the numbered checks renderSkill writes, not the steps", () => {
    assert.deepEqual(checksOfSkill(renderedSkill()), [
      { screenshot: "01-home.png", question: "Is the headline whole?" },
      {
        screenshot: "02-menu.png",
        question: "Is the menu open, with every link large enough to tap?",
      },
    ]);
  });

  it("joins a question that goes on to the next, indented line", () => {
    const skillMd = [
      "## Checks",
      "Record each answer.",
      "",
      "1. On `01-home.png`: Is the headline",
      "   whole?",
      "",
      "A `no` is something wrong.",
      "   Not part of a check.",
      "",
      "## Report",
      "1. On `09-x.png`: not a check",
    ].join("\n");
    assert.deepEqual(checksOfSkill(skillMd), [
      { screenshot: "01-home.png", question: "Is the headline whole?" },
    ]);
  });

  it("finds none without a Checks section", () => {
    assert.deepEqual(checksOfSkill("## Steps\n1. On `01-home.png`: x"), []);
  });
});

describe("checkVerdict", () => {
  it("reads a double-quoted echo", () => {
    assert.deepEqual(
      checkVerdict('echo "VERDICT 1 · yes · 0.92 · All whole."', CHECKS),
      {
        question: "Is the headline whole?",
        image: "01-home.png",
        verdict: "pass",
        confidence: 0.92,
        reason: "All whole.",
      }
    );
  });

  it("reads escaped quotes inside a double-quoted echo", () => {
    const result = checkVerdict(
      String.raw`echo "VERDICT 1 · no · 0.8 · The \"Book a demo\" link is cut off"`,
      CHECKS
    );
    assert.equal(result?.verdict, "fail");
    assert.equal(result?.confidence, 0.8);
    assert.equal(result?.reason, 'The "Book a demo" link is cut off');
  });

  it("reads a single-quoted echo", () => {
    const result = checkVerdict("echo 'VERDICT 2 · no · 1 · cut off'", CHECKS);
    assert.equal(result?.verdict, "fail");
    assert.equal(result?.image, "03-pricing.png");
    assert.equal(result?.reason, "cut off");
  });

  it("reads an echo without quotes", () => {
    const result = checkVerdict(
      "echo VERDICT 1 · unsure · 0.4 · blurry",
      CHECKS
    );
    assert.equal(result?.verdict, "unsure");
    assert.equal(result?.confidence, 0.4);
    assert.equal(result?.reason, "blurry");
  });

  it("reads a percentage and keeps the reason's own dashes", () => {
    const result = checkVerdict(
      'echo "VERDICT 2 · no · 80% · price cut off - right edge"',
      CHECKS
    );
    assert.equal(result?.verdict, "fail");
    assert.equal(result?.confidence, 0.8);
    assert.equal(result?.reason, "price cut off - right edge");
  });

  it("reads pipes and lower case, and clamps a confidence past 1", () => {
    const result = checkVerdict('echo "verdict 1 | YES | 7 | fine"', CHECKS);
    assert.equal(result?.verdict, "pass");
    assert.equal(result?.confidence, 1);
    assert.equal(result?.reason, "fine");
  });

  it("keeps the whole rest as why when the confidence is missing", () => {
    const result = checkVerdict(
      'echo "VERDICT 1 · yes · looks fine - mostly"',
      CHECKS
    );
    assert.equal(result?.confidence, null);
    assert.equal(result?.reason, "looks fine - mostly");
  });

  it("reads a bare verdict", () => {
    const result = checkVerdict('echo "VERDICT 1 · no"', CHECKS);
    assert.equal(result?.verdict, "fail");
    assert.equal(result?.confidence, null);
    assert.equal(result?.reason, null);
  });

  it("records nothing for a number no check has", () => {
    assert.equal(checkVerdict('echo "VERDICT 3 · yes · 1 · ok"', CHECKS), null);
    assert.equal(checkVerdict('echo "VERDICT 0 · yes · 1 · ok"', CHECKS), null);
  });

  it("records nothing for a command that echoes no VERDICT line", () => {
    for (const command of [
      'printf "VERDICT 1 · yes · 1 · ok"',
      "cat notes.txt # VERDICT 1 · yes",
      'echo "VERDICT 1 · maybe · 0.5 · hm"',
      'echo "The verdict is yes"',
      'echo "VERDICT 1 · yes" | tee -a notes.txt',
      'echo "VERDICT 1 · yes" || echo "VERDICT 2 · no"',
    ]) {
      assert.deepEqual(checkVerdicts(command, CHECKS), [], command);
    }
  });

  it("names the checks a command records", () => {
    assert.deepEqual(recordedChecks('echo "VERDICT 2 · no"', CHECKS), [
      { number: 2, check: CHECKS[1] },
    ]);
    assert.deepEqual(recordedChecks("ls", CHECKS), []);
  });
});

describe("checkVerdicts: several in one command", () => {
  const summary = (command: string): [number, string | null, string | null][] =>
    checkVerdicts(command, CHECKS).map((recorded) => [
      recorded.number,
      recorded.ai.verdict,
      recorded.ai.reason,
    ]);

  it("reads echoes chained with &&", () => {
    assert.deepEqual(
      summary(
        'echo "VERDICT 1 · yes · 0.9 · whole" && echo "VERDICT 2 · no · 0.8 · cut off"'
      ),
      [
        [1, "pass", "whole"],
        [2, "fail", "cut off"],
      ]
    );
  });

  it("reads echoes chained with ;", () => {
    assert.deepEqual(
      summary(
        "echo 'VERDICT 1 · yes · 1 · ok'; echo VERDICT 2 · unsure · 0.5 · blurry"
      ),
      [
        [1, "pass", "ok"],
        [2, "unsure", "blurry"],
      ]
    );
  });

  it("reads one echo a line", () => {
    assert.deepEqual(
      summary(
        [
          'echo "VERDICT 1 · yes · 0.9 · whole"',
          'echo "VERDICT 2 · no · 0.7 · cut"',
        ].join("\n")
      ),
      [
        [1, "pass", "whole"],
        [2, "fail", "cut"],
      ]
    );
  });

  it("reads echoes chained across a line continued with a backslash", () => {
    assert.deepEqual(
      summary(
        'echo "VERDICT 1 · yes · 0.9 · whole" && \\\necho "VERDICT 2 · no · 0.7 · cut"'
      ),
      [
        [1, "pass", "whole"],
        [2, "fail", "cut"],
      ]
    );
  });

  it("keeps a ; or && inside the quotes as part of why", () => {
    assert.deepEqual(
      summary(
        'echo "VERDICT 1 · no · 0.8 · cut off; right edge && footer" && echo "VERDICT 2 · yes"'
      ),
      [
        [1, "fail", "cut off; right edge && footer"],
        [2, "pass", null],
      ]
    );
  });

  it("returns a repeated check number each time, in order", () => {
    assert.deepEqual(
      summary(
        'echo "VERDICT 1 · no · 0.6 · hm" && echo "VERDICT 1 · yes · 0.9 · fine"'
      ),
      [
        [1, "fail", "hm"],
        [1, "pass", "fine"],
      ]
    );
  });

  it("reads the VERDICT echoes among other commands", () => {
    assert.deepEqual(
      summary(
        'mkdir -p ~/nemo-output && echo "VERDICT 1 · yes · 0.9 · whole" && ls ~/nemo-output'
      ),
      [[1, "pass", "whole"]]
    );
  });
});

describe("the template and the parser agree", () => {
  it("the rendered instruction's example command parses", () => {
    const skillMd = renderedSkill();
    assert.ok(skillMd.includes(CHECK_RECORD_FORMAT));
    const example = /`(echo "VERDICT 1 [^`]*)`/.exec(skillMd)?.[1];
    assert.ok(example !== undefined, "an example command in the SKILL.md");
    const result = checkVerdict(example, checksOfSkill(skillMd));
    assert.equal(result?.verdict, "pass");
    assert.equal(result?.image, "01-home.png");
    assert.equal(result?.question, "Is the headline whole?");
    assert.equal(typeof result?.confidence, "number");
    assert.ok(result?.reason);
  });
});
