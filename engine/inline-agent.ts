import { stringify } from "yaml";
import { z } from "zod";
import { SIDE_EFFECTS_NEEDED } from "./skill-schema";
import type { IFoundSkill, IInlineAgent, IInlineSafety } from "./types";

// The agent's part written inside a test (docs/guide.md → Agent steps): an `agent` step whose
// argument says what to do, what fails it and what to ask on screenshots, instead of naming a
// skill. The engine fills a skill.yaml from it with defaults, so Hermes reads the same SKILL.md
// a named skill gives it (renderSkill, "attached") and the step runs as a named one does.

/** The name the skill built from an inline step goes by (Hermes's query, its folder). */
export const INLINE_SKILL_NAME = "qa-inline-step";

/** What fails an inline step that says nothing of its own. */
export const DEFAULT_INLINE_FAIL_IF =
  "the page shows an error, 404 or 5xx, or something a user would see as broken: cut-off or overlapping text, a broken image, sideways scrolling";

// A skill's description is at most 1024 characters (skillFieldsSchema).
const MAX_DESCRIPTION = 1024;
// The warnings of one report that become `ai review` notes.
const MAX_WARNINGS = 10;
const SCREENSHOTS_FOLDER = "agent-step";

const textOrList = (what: string) =>
  z
    .union([z.string().trim().min(1), z.array(z.string().trim().min(1)).min(1)])
    .describe(what);

export const INLINE_SAFETIES = ["read_only", "records_activity"] as const;

function isInlineSafety(value: unknown): value is IInlineSafety {
  return INLINE_SAFETIES.some((safety) => safety === value);
}

// A string checked by a refinement, not an enum: inside the agent step's union an enum's mistake
// would only say "Invalid input"; the editors still get the enum (meta).
const safetySchema = z
  .string()
  .refine(isInlineSafety, {
    message:
      "an agent step takes read_only or records_activity (creates_data is refused: the test's cleanup could not find what the agent made)",
  })
  .meta({
    enum: [...INLINE_SAFETIES],
    description:
      "What the agent may change: read_only (nothing; the engine blocks its writes; the default) or records_activity (the test account's own progress; say what in side_effects).",
  });

/** What the agent does and what fails it (the author's agent look takes these). */
export const INLINE_AGENT_LOOK_FIELDS = {
  do: textOrList(
    "What the agent does and looks at, in order: a text or a list (the skill's steps)."
  ),
  fail_if: textOrList(
    `What is broken enough to fail the test: a text or a list. Default: ${DEFAULT_INLINE_FAIL_IF}. Anything else the agent finds is a warning (ai review), never a failure.`
  ).optional(),
  checks: z
    .array(z.string().trim().min(5))
    .min(1)
    .optional()
    .describe(
      "Yes/no questions the agent answers, each on a screenshot it takes for it (NN-check.png)."
    ),
};

/**
 * The fields of an `agent` step written in the test (all optional here: the step's schema says
 * which form it is, by `do` or `skill`, and inlineAgentIssues adds the rules across fields).
 */
export const INLINE_AGENT_FIELDS = {
  ...INLINE_AGENT_LOOK_FIELDS,
  do: INLINE_AGENT_LOOK_FIELDS.do.optional(),
  safety: safetySchema.optional(),
  side_effects: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("What exactly it records (records_activity)."),
};

/** Fields only an inline agent step takes (a named skill has its own). */
export const INLINE_ONLY_KEYS = [
  "fail_if",
  "checks",
  "safety",
  "side_effects",
] as const;

/** The rules across an inline step's fields. */
export function inlineAgentIssues(fields: {
  safety?: string;
  side_effects?: string;
}): { message: string; path: string[] }[] {
  return fields.safety === "records_activity" &&
    fields.side_effects === undefined
    ? [{ message: SIDE_EFFECTS_NEEDED, path: ["side_effects"] }]
    : [];
}

/** The inline agent of a parsed `agent` step's object form; null when it names a skill. */
export function inlineAgentOf(fields: {
  do?: string | string[];
  fail_if?: string | string[];
  checks?: string[];
  safety?: string;
  side_effects?: string;
  arguments?: string;
}): IInlineAgent | null {
  if (fields.do === undefined) {
    return null;
  }
  const safety = fields.safety ?? "read_only";
  if (!isInlineSafety(safety)) {
    throw new Error(
      `agent: safety ${safety} is not read_only or records_activity`
    );
  }
  return {
    do: fields.do,
    ...(fields.fail_if === undefined ? {} : { fail_if: fields.fail_if }),
    ...(fields.checks === undefined ? {} : { checks: fields.checks }),
    safety,
    ...(fields.side_effects === undefined
      ? {}
      : { side_effects: fields.side_effects }),
    ...(fields.arguments === undefined ? {} : { arguments: fields.arguments }),
  };
}

function listOf(value: string | string[]): string[] {
  return typeof value === "string" ? [value] : value;
}

function checkFile(index: number): string {
  return `${String(index + 1).padStart(2, "0")}-check.png`;
}

/** The skill an inline agent step runs, for the test named `testTitle`. */
export function inlineSkill(
  agent: IInlineAgent,
  testTitle: string
): IFoundSkill {
  const title = testTitle.trim() === "" ? "An agent step" : testTitle.trim();
  const checks = agent.checks ?? [];
  const fields = {
    description:
      `The agent's part of the test "${title}": it looks at the page the test reached and says what is broken.`.slice(
        0,
        MAX_DESCRIPTION
      ),
    title,
    summary:
      "Start on the page the test left. Do what the steps say, look at what a user would see, and report what is broken.",
    safety: agent.safety,
    ...(agent.side_effects === undefined
      ? {}
      : { side_effects: agent.side_effects }),
    ...(agent.arguments === undefined
      ? {}
      : { arguments: `what the test hands over: ${agent.arguments}` }),
    steps: listOf(agent.do),
    ...(checks.length === 0
      ? {}
      : {
          screenshots: {
            folder: SCREENSHOTS_FOLDER,
            files: checks.map(
              (question, index) =>
                `\`${checkFile(index)}\`: what answers check ${
                  index + 1
                } (${question})`
            ),
          },
          checks: checks.map((question, index) => ({
            screenshot: checkFile(index),
            question,
          })),
        }),
    report: [
      "what each step showed, and the final URL",
      'what looked broken (marked on its screenshot), or "nothing"',
      "anything else that looks wrong but is not a FAIL case: each on a line of its own starting `WARNING:`",
    ],
    fail_if:
      agent.fail_if === undefined
        ? [DEFAULT_INLINE_FAIL_IF]
        : listOf(agent.fail_if),
    not_a_failure: [
      "anything wrong that is not a FAIL case above: report it as a `WARNING:` line; it does not fail the test",
      "a cookie banner: close it and go on",
    ],
  };
  return {
    name: INLINE_SKILL_NAME,
    origin: "inline",
    version: null,
    yaml: stringify(fields, { lineWidth: 0 }),
    folder: null,
  };
}

const WARNING_LINE = /^[\s>*_-]*WARNING(?::[*_]*|[*_]+:)\s*(.+?)\s*$/;
const NOTHING = /^(none|nothing|n\/a|-)\.?$/i;

/** The `WARNING:` lines of an inline step's report: each once, at most ten. */
export function reportWarnings(report: string | null): string[] {
  if (report === null) {
    return [];
  }
  const warnings = report.split("\n").flatMap((line) => {
    const found = WARNING_LINE.exec(line)?.[1];
    return found === undefined || found === "" || NOTHING.test(found)
      ? []
      : [found];
  });
  return [...new Set(warnings)].slice(0, MAX_WARNINGS);
}

// How long the step's title quotes of its first `do`.
const TITLE_LENGTH = 60;

/** The step's title for an inline agent: its first thing to do, shortened. */
export function inlineTitle(agent: IInlineAgent): string {
  const first = listOf(agent.do)[0] ?? "";
  const line = first.replace(/\s+/g, " ").trim();
  return line.length > TITLE_LENGTH
    ? `${line.slice(0, TITLE_LENGTH - 1).trimEnd()}…`
    : line;
}

/**
 * The `ai review` notes an inline step that passed adds: each warning of its report, and each
 * check not answered yes (a warning too: only fail_if fails the test).
 */
export function inlineReviews(
  report: string | null,
  checks: { question: string; verdict: "pass" | "fail" | "unsure" | null }[]
): string[] {
  const answers: Record<"fail" | "unsure", string> = {
    fail: "no",
    unsure: "unsure",
  };
  return [
    ...reportWarnings(report).map((warning) => `agent warning: ${warning}`),
    ...checks.flatMap((check) =>
      check.verdict === "pass"
        ? []
        : [
            `agent check "${check.question}": ${
              check.verdict === null ? "no answer" : answers[check.verdict]
            }`,
          ]
    ),
  ];
}
