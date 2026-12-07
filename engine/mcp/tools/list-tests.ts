import { z } from "zod";
import { messageOf } from "../../hermes/text.mts";
import type { IMcpTestList } from "../../types";
import { defineMcpTool } from "../define-tool";
import { testListSchema } from "../project";
import { errorResult, projectFor, projectSchema, toolResult } from "../results";

// nemo_list_tests: the project's suites and tests with their tiers and tags, its environments and
// profiles, so a coding agent can pick nemo_test's grep, env and profile.

const input = z.strictObject({ project: projectSchema });

/** The listing in words. */
export function testListText(list: IMcpTestList): string {
  const environments = list.environments.map(
    (environment) =>
      `${environment.name} (${environment.baseUrl}${
        environment.guarded ? ", guarded: needs allow_prod" : ""
      })`
  );
  const profiles = list.profiles.map(
    (profile) => `${profile.name} (${profile.tiers.join(", ")})`
  );
  const lines = [
    `Project: ${list.project}`,
    `Environments: ${environments.join(", ")}; default ${
      list.defaultEnvironment
    }`,
    `Profiles: ${profiles.join(", ")}; default ${list.defaultProfile}`,
    "",
  ];
  for (const suite of list.suites) {
    const tags = suite.tags.map((tag) => `@${tag}`).join(" ");
    const only =
      suite.environments === null
        ? ""
        : ` (only on ${suite.environments.join(", ")})`;
    lines.push(
      `${suite.file} — ${suite.suite} [tier ${suite.tier}]${
        tags === "" ? "" : ` ${tags}`
      }${only}`,
      ...suite.tests.map(
        (test) => `  - ${test.title}${test.skip ? " (skipped)" : ""}`
      )
    );
  }
  if (list.problems.length > 0) {
    lines.push(
      "",
      "Did not load:",
      ...list.problems.map((text) => `✗ ${text}`)
    );
  }
  return lines.join("\n");
}

export const listTestsTool = defineMcpTool({
  name: "nemo_list_tests",
  title: "List the project's tests",
  description: [
    "Lists the nemo project's test suites and tests (tests/**/*.test.yaml) with their tier and tags, and its environments and run profiles.",
    "Use it before nemo_test, to pick a grep (a test's title or @tag), an env and a profile.",
    "Costs: nothing (reads files; no browser). Returns: the listing as text and as JSON.",
  ].join("\n"),
  input,
  output: testListSchema,
  heavy: false,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  run: async (args, context) => {
    const project = projectFor(args.project, context.deps);
    if ("error" in project) {
      return errorResult(project.error);
    }
    try {
      const list = await context.deps.runners.listTests(project.root, context);
      return toolResult(testListText(list), list);
    } catch (error) {
      return errorResult(messageOf(error));
    }
  },
});
