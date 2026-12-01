/**
 * A ${…} in an issue template's text, its name in group 1 (no "$", "{", "}" or line break in it,
 * so a stray "${" ends at the next one). The server fills them in and the Trackers page marks the
 * unknown ones by this one pattern. Global: use it with matchAll or replace only.
 */
export const PLACEHOLDER_PATTERN = /\$\{([^${}\n]+)\}/g;

/** The ${…} names an issue template may use (server/trackers/issue-template.ts fills them in). */
export const PLACEHOLDERS = [
  "env",
  "branch",
  "commit",
  "run.id",
  "run.url",
  "started_by",
  "created_by",
  "title",
  "problem",
  "test.title",
  "test.suite",
  "test.file",
  "test.line",
  "step.title",
  "failure.cause",
  "failure.message",
  "failure.locator",
  "failure.tests",
  "failure.count",
  "agent.skill",
  "agent.check",
  "agent.verdict",
  "agent.model",
] as const;

export type IPlaceholder = (typeof PLACEHOLDERS)[number];

/** One line of help for each, shown beside the template editor. */
export const PLACEHOLDER_HELP: Record<IPlaceholder, string> = {
  env: "The environment the run tested (staging, prod).",
  branch: "The branch the run tested; empty when it ran the working tree.",
  commit:
    "The first 7 characters of the commit the run tested; empty without one.",
  "run.id": "The run's id in the console.",
  "run.url": "A link to the run in the console; empty on a local console.",
  started_by: "Who started the run; empty where nobody signs in.",
  created_by: "Who files the issue; empty where nobody signs in.",
  title: "The proposed title: the failed test's, or the agent check's.",
  problem: "The first line of the error, or the agent's verdict reason.",
  "test.title":
    "The failed test's title (the first of a group); empty for an agent look.",
  "test.suite": "The failed test's suite; empty for an agent look.",
  "test.file": "The failed test's YAML file; empty for an agent look.",
  "test.line": "The line in that file where it failed; empty when unknown.",
  "step.title": "The step that failed; empty when none did.",
  "failure.cause":
    "The first line of the error as the first failed test had it.",
  "failure.message": "The full first error message of the first failed test.",
  "failure.locator": "The element the error names; empty when it names none.",
  "failure.tests": "One line per test that failed this way: - title (file).",
  "failure.count": "How many tests failed this way.",
  "agent.skill": "The skill an agent check ran; empty for a test failure.",
  "agent.check":
    "The question of the agent's failed check; empty for a test failure.",
  "agent.verdict": "The reason the agent gave for the failed check.",
  "agent.model": "The model an agent check ran with; empty for a test failure.",
};
