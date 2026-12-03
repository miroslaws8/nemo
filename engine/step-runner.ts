import type { IRunContext, IStepFrame, IStepNode } from "./types";

// How a step runs other steps (the explore step walks with nemo's own steps): the runner puts
// itself here when it loads. A holder rather than an import, because the runner imports the
// steps, the explore step among them.

type IRunSteps = (
  steps: IStepNode[],
  context: IRunContext,
  frame: IStepFrame
) => Promise<void>;

let held: { runSteps: IRunSteps; frame: IStepFrame } | null = null;

export function holdStepRunner(runSteps: IRunSteps, frame: IStepFrame): void {
  held = { runSteps, frame };
}

/** Runs steps at the top level of a test, as the runner does. */
export async function runNestedSteps(
  steps: IStepNode[],
  context: IRunContext
): Promise<void> {
  if (held === null) {
    throw new Error("the step runner is not loaded (engine/runner.ts)");
  }
  await held.runSteps(steps, context, held.frame);
}
