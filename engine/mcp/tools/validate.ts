import { z } from "zod";
import { messageOf } from "../../hermes/text.mts";
import { defineMcpTool } from "../define-tool";
import { errorResult, projectFor, projectSchema, toolResult } from "../results";

// nemo_validate: `nemo validate`, the project's offline checks (config, tests, templates, skills),
// each problem with the file:line it is about.

const input = z.strictObject({ project: projectSchema });

const output = z.strictObject({
  valid: z.boolean(),
  problems: z.array(z.string()),
  // What each environment and profile runs (tier and number of tests).
  runs: z.array(z.string()),
});

export const validateTool = defineMcpTool({
  name: "nemo_validate",
  title: "Validate the project's tests (nemo validate)",
  description: [
    "Checks the nemo project offline: nemo.config.yaml, every test file and template, the Hermes skills. No browser, no network.",
    "Use it after writing or editing a test (tests/**/*.test.yaml), a template or the config, before nemo_test.",
    "Costs: nothing; a second or two. It may refresh the editor's schemas in .nemo/schema. Returns: valid or not, each problem with the file:line it is about, and what each environment and profile runs.",
  ].join("\n"),
  input,
  output,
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
      const validation = await context.deps.runners.validate(
        project.root,
        context
      );
      const valid = validation.problems.length === 0;
      const text = valid
        ? [
            `✓ ${project.root}: config, tests, schemas, skills and skill templates are valid`,
            ...validation.lines,
          ]
        : [
            `✗ ${project.root}: ${validation.problems.length} problem${
              validation.problems.length === 1 ? "" : "s"
            }`,
            ...validation.problems.map((problem) => `✗ ${problem}`),
          ];
      return toolResult(text.join("\n"), {
        valid,
        problems: validation.problems,
        runs: validation.lines,
      });
    } catch (error) {
      return errorResult(messageOf(error));
    }
  },
});
