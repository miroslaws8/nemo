import type { IAiSection } from "../ai/settings-schema";
import type { ICheckAiProvider } from "../types";

// `nemo check --ai`: the `ai` section of the project it generates, for the first provider whose
// key is set (the same models as the demo project). A provider is a row here, never an `if`.

export const CHECK_AI_PROVIDERS: readonly ICheckAiProvider[] = [
  {
    key: "QA_AI_OPENAI_KEY",
    protocol: "openai",
    model: "gpt-6-luna",
    usd_per_million: { input: 0.1, output: 0.5 },
  },
  {
    key: "QA_AI_ANTHROPIC_KEY",
    protocol: "anthropic",
    model: "claude-sonnet-5-5",
    usd_per_million: { input: 2, output: 10 },
  },
];

/** What every page is asked with --ai. */
export const CHECK_AI_QUESTION =
  "Does anything on this page look broken: overlapping or cut-off text, missing images, layout errors?";

const CHECK_AI_BUDGET_USD = 1;

/** The `ai` section for the first provider whose key `env` has; null when none has one. */
export function checkAiSettings(env: NodeJS.ProcessEnv): IAiSection | null {
  const provider = CHECK_AI_PROVIDERS.find(
    (candidate) => (env[candidate.key]?.trim() ?? "") !== ""
  );
  if (provider === undefined) {
    return null;
  }
  return {
    models: {
      judge: {
        protocol: provider.protocol,
        model: provider.model,
        key: provider.key,
        vision: true,
        params: {},
        usd_per_million: provider.usd_per_million,
      },
    },
    judge: {
      model: "judge",
      min_confidence: 0.7,
      retries: 2,
      blocking: true,
    },
    budget_usd_per_run: CHECK_AI_BUDGET_USD,
  };
}
