import type { IRunContext, IStepFrame, IStepNode } from "./types";

// How a step runs other steps (the explore step walks with nemo's own steps): the runner puts
// itself here when it loads. A holder rather than an import, because the runner imports the
// steps, the explore step among them.

type IRunSteps = (
  steps: IStepNode[],
  context: IRunContext,
  frame: IStepFrame
) => Promise<void>;

let held: IRunSteps | null = null;

export function holdStepRunner(runSteps: IRunSteps): void {
  held = runSteps;
}

/**
 * Runs steps for another step, numbered under `prefix` ("explore-1.3"): not the test's own, so
 * they stay out of its step log and are never replayed after a rate limit.
 */
export async function runNestedSteps(
  steps: IStepNode[],
  context: IRunContext,
  prefix: string
): Promise<void> {
  if (held === null) {
    throw new Error("the step runner is not loaded (engine/runner.ts)");
  }
  await held(steps, context, {
    params: null,
    numberPrefix: prefix,
    callChain: [],
    inner: true,
  });
}
