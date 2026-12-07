import { z } from "zod";
import type { ICheckIssue } from "./types";

// What a skill.yaml holds (hermes/skills/<name>/skill.yaml): engine/skills.ts reads and writes
// skills with it, and the QA console's contract (console/shared/api.ts) shows them with it, so it
// imports zod only.

// The folder's name is the skill's (the agentskills.io format Hermes follows: at most 64
// characters): a prefix, then words, all lowercase and joined by single hyphens. nemo's own and a
// new skill's prefix is qa-; a team may keep its own (edplay-smoke), so its skills, agent_checks
// and stored versions keep their names. The prefix keeps them apart from Hermes's bundled skills.
export const SKILL_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;
export const SKILL_NAME_MAX = 64;
// A skill.yaml the console takes, in bytes.
export const SKILL_MAX_BYTES = 64 * 1024;

export const SKILL_SAFETIES = [
  "read_only",
  "records_activity",
  "creates_data",
] as const;

// How the template tells the agent to record its answer to a check, and what the console reads
// back from the command (engine/hermes/check-verdict.mts): the two agree through this text,
// and its example must parse there (check-verdict.unit.ts).
export const CHECK_RECORD_FORMAT =
  'Record each answer with one terminal command, exactly `echo "VERDICT <n> · yes|no|unsure · <confidence 0 to 1> · <one sentence why>"`: `<n>` is the check\'s number, `yes` only when it is clearly yes. For example: `echo "VERDICT 1 · yes · 0.9 · The headline and the link are whole."`';

export const SIDE_EFFECTS_NEEDED =
  "say what it records or creates (every safety but read_only needs it)";

const markdownList = (what: string) =>
  z.array(z.string().trim().min(1)).describe(what);

// The fields of a skill.yaml. skillFileSchema adds the rules across fields; parseSkillSource
// parses the fields and checks those rules apart, so a file with other mistakes still hears of them.
export const skillFieldsSchema = z.strictObject({
  description: z
    .string()
    .trim()
    .min(1)
    .max(1024)
    .describe(
      "What the skill checks and when to use it: Hermes's list of skills and the QA console's New run show it."
    ),
  title: z.string().trim().min(1).describe("The heading of its SKILL.md."),
  summary: z
    .string()
    .trim()
    .min(1)
    .describe("What it does, in a few sentences (Markdown)."),
  safety: z
    .enum(["read_only", "records_activity", "creates_data"])
    .describe(
      "What it changes in the app: read_only (nothing but logging in), records_activity (the test account's own progress or attempts), creates_data (records titled as the shared contract says)."
    ),
  ai_credits: z
    .boolean()
    .default(false)
    .describe("It spends AI credits on the environment."),
  side_effects: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "What exactly it records or creates (records_activity, creates_data), e.g. 'one learner attempt for the test account'."
    ),
  arguments: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "What it takes besides the environment, e.g. 'the asset type, a registry slug'."
    ),
  start_at: z
    .string()
    .regex(/^\//, "a path from the app's root, e.g. /dashboard")
    .optional()
    .describe(
      "The page it starts on, from the app's root: /dashboard/quizzes."
    ),
  rules: markdownList(
    "What to keep to all along: one rule each (Markdown)."
  ).default([]),
  sections: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1),
        text: z.string().trim().min(1),
      })
    )
    .default([])
    .describe(
      "More sections before the steps (Markdown), e.g. a one-time setup or the credentials a script needs."
    ),
  steps: markdownList(
    "What to do, in order (Markdown; a step may hold a list, a table or a code block)."
  ).min(1),
  screenshots: z
    .strictObject({
      folder: z
        .string()
        .regex(/^[a-z0-9][a-z0-9-]*$/, "a folder name, e.g. quiz")
        .describe("Its folder under ~/nemo-output/smoke-screens/<env>/."),
      files: markdownList(
        "The screenshots to save, each with when to take it."
      ).min(1),
    })
    .optional()
    .describe(
      "The screenshots the agent saves (none: a script of the skill saves them)."
    ),
  checks: z
    .array(
      z.strictObject({
        screenshot: z
          .string()
          .regex(/^[\w.-]+\.png$/, "a screenshot's file name, e.g. 01-home.png")
          .describe("The screenshot it asks about (one of screenshots.files)."),
        question: z
          .string()
          .trim()
          .min(5)
          .describe("The yes/no question, e.g. 'Is the headline whole?'."),
      })
    )
    .default([])
    .describe(
      "Yes/no questions an AI answers about one of the screenshots; the console shows each verdict on its step."
    ),
  report: markdownList("What the report gives after its RESULT line.").min(1),
  pass_if: markdownList(
    "When it passes (any of these). None: whenever no FAIL case holds."
  ).default([]),
  fail_if: markdownList("When it fails (any of these).").min(1),
  not_a_failure: markdownList(
    "What may look wrong but does not fail it."
  ).default([]),
});

/** Whether a screenshots.files entry names the file as a whole word (`01-home.png`: the top). */
function namesFile(entry: string, file: string): boolean {
  const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[\\s\`/])${escaped}($|[\\s\`:])`).test(entry);
}

/** What is wrong with a skill's checks: each asks about a screenshot the skill lists. */
export function checkIssues(skill: {
  checks: { screenshot: string }[];
  screenshots?: { files: string[] };
}): ICheckIssue[] {
  if (skill.checks.length === 0) {
    return [];
  }
  if (skill.screenshots === undefined) {
    return [
      {
        message: "`checks` ask about screenshots: add `screenshots` too",
        path: ["checks"],
      },
    ];
  }
  const files = skill.screenshots.files;
  return skill.checks.flatMap((check, index) =>
    files.some((entry) => namesFile(entry, check.screenshot))
      ? []
      : [
          {
            message: `${check.screenshot} is not one of the screenshots: name it in \`screenshots.files\``,
            path: ["checks", index, "screenshot"],
          },
        ]
  );
}

// The rules across fields: for `pnpm validate` and the editor's schema. parseSkillSource parses the
// fields apart and applies checkIssues itself (the side_effects rule has its own message there).
export const skillFileSchema = skillFieldsSchema.superRefine(
  (skill, context) => {
    if (skill.safety !== "read_only" && skill.side_effects === undefined) {
      context.addIssue({
        code: "custom",
        message: SIDE_EFFECTS_NEEDED,
        path: ["side_effects"],
      });
    }
    for (const issue of checkIssues(skill)) {
      context.addIssue({ code: "custom", ...issue });
    }
  }
);

// A place a skill template leaves for the author's words: [[what it checks]]. YAML may fold a long
// text inside one, so it may span lines.
export const TEMPLATE_PLACEHOLDER = /\[\[[^\]]+?\]\]/;

/** A skill template (hermes/skill-templates/<id>.yaml): what the console offers to start from. */
export const skillTemplateFileSchema = z.strictObject({
  label: z
    .string()
    .trim()
    .min(1)
    .describe(
      "What the template is for, as the console offers it: 'Check a page, changing nothing'."
    ),
  about: z
    .string()
    .trim()
    .min(1)
    .describe("A sentence or two on when to start from it."),
  skill: skillFieldsSchema.describe(
    "The skill it starts as: a skill.yaml's fields, with [[…]] where the author's words go."
  ),
});

/** Why a name cannot be a skill's, or null when it can. */
export function skillNameProblem(name: string): string | null {
  if (name.length > SKILL_NAME_MAX) {
    return `The name is too long: at most ${SKILL_NAME_MAX} characters`;
  }
  return SKILL_NAME_PATTERN.test(name)
    ? null
    : "The name is a prefix (qa-, or your team's own) and words, in lowercase letters, digits and single hyphens, e.g. qa-landing-mobile";
}
