import type { ICaseDetails, IStepNode, ITemplateDefinition } from "./types";

/** The tag of a test whose steps use `agent`, for listings and picking tests. */
export const AGENT_STEP_TAG = "@agent-step";

/**
 * The annotation that gives a test the agent browser (engine/agent-browser.ts). Only
 * `caseDetails` sets it: a tag could also come from a test file's own `tags` or a title.
 */
export const AGENT_STEP_ANNOTATION = "agent-step";

// Walks a test's steps, into its templates and repeats.

/** Whether the steps (inside templates and repeats too) use the step `keyword`. */
export function stepsUse(
  steps: IStepNode[],
  keyword: string,
  templates: ReadonlyMap<string, ITemplateDefinition>
): boolean {
  return steps.some((step) => {
    switch (step.kind) {
      case "action":
        return step.keyword === keyword;
      case "template": {
        const template = templates.get(step.template);
        return (
          template !== undefined && stepsUse(template.steps, keyword, templates)
        );
      }
      case "repeat":
        return stepsUse(step.steps, keyword, templates);
      default: {
        const unknownStep: never = step;
        return Boolean(unknownStep);
      }
    }
  });
}

/** A test's own tags: @agent-step when its steps use `agent`. */
export function caseTags(
  steps: IStepNode[],
  templates: ReadonlyMap<string, ITemplateDefinition>
): string[] {
  return stepsUse(steps, "agent", templates) ? [AGENT_STEP_TAG] : [];
}

/** A test's Playwright details: its tags, its file and, when its steps use `agent`, the marker. */
export function caseDetails(
  steps: IStepNode[],
  file: string,
  templates: ReadonlyMap<string, ITemplateDefinition>
): ICaseDetails {
  const tag = caseTags(steps, templates);
  return {
    tag,
    annotation: [
      { type: "file", description: file },
      ...(tag.includes(AGENT_STEP_TAG)
        ? [{ type: AGENT_STEP_ANNOTATION }]
        : []),
    ],
  };
}
