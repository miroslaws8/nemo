import type { IMcpSpend } from "../types";

// What nemo_agent may spend in one server process (`nemo mcp --max-spend`, $2.00 unless set):
// each call's budget is capped by what is left, and what the agent reports it spent is counted.

/** The limit unless --max-spend says otherwise. */
export const DEFAULT_MAX_SPEND_USD = 2;

/** Below this, a call is refused: no run fits. */
export const MIN_CALL_BUDGET_USD = 0.01;

/** A spend limit, counted in this process. */
export function createSpend(maxUsd: number): IMcpSpend {
  let spent = 0;
  return {
    remainingUsd: () => Math.max(0, maxUsd - spent),
    spentUsd: () => spent,
    record: (usd) => {
      if (Number.isFinite(usd) && usd > 0) {
        spent += usd;
      }
    },
  };
}
