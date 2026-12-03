import type { IStepNode, ITemplateDefinition } from "./types";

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
