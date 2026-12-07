import { z } from "zod";
import { runSummarySchema } from "../../reporters/run-summary";
import type { IMcpRunTarget, IMcpTestRun } from "../../types";
import { defineMcpTool } from "../define-tool";
import { messageOf } from "../../hermes/text.mts";
import { errorResult, projectFor, projectSchema, toolResult } from "../results";

// nemo_test: the project's YAML tests (`nemo test`) on one environment and profile. A guarded
// environment, or one named prod, runs only with allow_prod: a coding agent never reaches prod
// by accident.

const input = z.strictObject({
  grep: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Only the tests whose title (suite › test, tags as @tag) matches this regular expression: Playwright's --grep. nemo_list_tests shows the titles and tags."
    ),
  env: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "The environment of nemo.config.yaml to run on; default: the project's default (staging, or its only environment)."
    ),
  profile: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "The run profile (which tiers run); default: the config's default_profile."
    ),
  project: projectSchema,
  allow_prod: z
    .boolean()
    .default(false)
    .describe(
      "Needed to run on a guarded environment or one named prod. Set it only when the person asked for that environment."
    ),
});

const output = runSummarySchema.extend({
  environment: z.string(),
  profile: z.string(),
  exitCode: z.number().int(),
  htmlReport: z.string().nullable(),
});

const LISTED_FAILURES = 20;

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The run's answer in words: counts, then each failure with its file:line, step and error. */
export function testRunText(target: IMcpRunTarget, run: IMcpTestRun): string {
  const summary = run.summary;
  if (summary === null) {
    return "";
  }
  const { counts } = summary;
  const lines = [
    `nemo test on ${target.environment} (profile ${
      target.profile
    }: ${target.tiers.join(", ")}): ${counts.passed} passed, ${
      counts.failed
    } failed, ${counts.flaky} flaky, ${counts.skipped} skipped.`,
  ];
  if (summary.failed.length > 0) {
    lines.push("", "Failed:");
    for (const test of summary.failed.slice(0, LISTED_FAILURES)) {
      const where = test.location ?? test.file ?? "?";
      lines.push(
        `✗ ${where} › ${test.suite} › ${test.title} [${test.project}]`,
        ...(test.step === null ? [] : [`    step: ${test.step}`]),
        `    error: ${test.error}`
      );
    }
    const more = summary.failed.length - LISTED_FAILURES;
    if (more > 0) {
      lines.push(`and ${plural(more, "more failed test")}: see the report`);
    }
  }
  if (summary.errors.length > 0) {
    lines.push("", "Errors outside the tests:", ...summary.errors);
  }
  if (run.htmlReport !== null) {
    lines.push("", `HTML report: ${run.htmlReport}`);
  }
  return lines.join("\n");
}

export const testTool = defineMcpTool({
  name: "nemo_test",
  title: "Run the project's tests (nemo test)",
  description: [
    "Runs the nemo project's own end-to-end tests (YAML files under tests/, run by Playwright) against one of its environments, in the project the server was started in or in `project`.",
    "Use it after changing an app that has a nemo project, to see whether its tests still pass; narrow it with grep (nemo_list_tests shows the tests). Fix the code (or the test, when the change was intended), then run it again.",
    "Costs: browsers and time (seconds to minutes, by how many tests); a tier with AI steps spends the project's model key. The project's own tests may create test data on their environment and clean it up. A guarded environment, or one named prod, needs allow_prod: true.",
    "Returns: passed, failed, flaky and skipped counts; each failed test with the YAML file:line of the step that failed, the step and its error, shortened; the HTML report's path.",
  ].join("\n"),
  input,
  output,
  heavy: true,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  run: async (args, context) => {
    const project = projectFor(args.project, context.deps);
    if ("error" in project) {
      return errorResult(project.error);
    }
    let target: IMcpRunTarget;
    try {
      target = await context.deps.runners.target(
        project.root,
        args.env ?? null,
        args.profile ?? null,
        context
      );
    } catch (error) {
      return errorResult(messageOf(error));
    }
    if (target.guarded && !args.allow_prod) {
      return errorResult(
        `${target.environment} is a guarded (or prod) environment: nemo_test runs it only with allow_prod: true. Pass it only when the person asked to run the tests there; otherwise pick another environment with env (nemo_list_tests lists them).`
      );
    }
    const run = await context.deps.runners.test(
      {
        root: project.root,
        environment: target.environment,
        profile: target.profile,
        grep: args.grep ?? null,
      },
      {
        signal: context.signal,
        progress: context.progress,
        outputDir: context.outputDir(),
      }
    );
    if (run.summary === null) {
      return errorResult(
        `nemo test did not run its tests (exit code ${run.exitCode}). Its last lines:\n${run.outputTail}`
      );
    }
    return toolResult(testRunText(target, run), {
      ...run.summary,
      environment: target.environment,
      profile: target.profile,
      exitCode: run.exitCode,
      htmlReport: run.htmlReport,
    });
  },
});
