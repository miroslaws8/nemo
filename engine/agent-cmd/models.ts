import type { IAiSection } from "../ai/settings-schema";
import type {
  IAgentModelChoice,
  IAgentProvider,
  IAgentProjectInput,
} from "../types";

// The models `nemo agent` runs Hermes with: a provider is a row (the QA_* variable the generated
// config names, the provider's own variable, its default model and the models it knows the price
// of), never an `if`. OpenAI comes first: with both keys set, it is the one used. The prices are
// the console's (console/server/settings.ts AGENT_MODELS), for the spend and the budget.

export const AGENT_PROVIDERS: readonly IAgentProvider[] = [
  {
    protocol: "openai",
    variable: "QA_AI_OPENAI_KEY",
    alias: "OPENAI_API_KEY",
    defaultModel: "gpt-6-luna",
    models: { "gpt-6-luna": { input: 0.1, output: 0.5 } },
  },
  {
    protocol: "anthropic",
    variable: "QA_AI_ANTHROPIC_KEY",
    alias: "ANTHROPIC_API_KEY",
    defaultModel: "claude-haiku-5-5",
    models: {
      "claude-haiku-5-5": { input: 0.1, output: 0.5 },
      "claude-sonnet-5-5": { input: 2, output: 10 },
    },
  },
];

/** The role the generated config gives the agent (and the judge the `ai` section needs). */
export const AGENT_ROLE = "agent";

/** The key a provider has in `env`: its QA_* variable, else its own; null when neither is set. */
export function providerKey(
  provider: IAgentProvider,
  env: NodeJS.ProcessEnv
): string | null {
  const key =
    env[provider.variable]?.trim() || env[provider.alias]?.trim() || "";
  return key === "" ? null : key;
}

function knownModels(): string {
  return AGENT_PROVIDERS.flatMap((provider) =>
    Object.keys(provider.models)
  ).join(", ");
}

function keyHelp(providers: readonly IAgentProvider[]): string {
  return providers
    .map((provider) => `export ${provider.alias}=…`)
    .join("  or  ");
}

/** The model a run uses and its key, or why there is none (exit 2). */
export function chooseAgentModel(
  env: NodeJS.ProcessEnv,
  model: string | null
): IAgentModelChoice | string {
  const candidates =
    model === null
      ? AGENT_PROVIDERS
      : AGENT_PROVIDERS.filter((provider) => model in provider.models);
  if (candidates.length === 0) {
    return `--model ${
      model ?? ""
    }: nemo agent knows the prices of ${knownModels()} (for the spend and the budget)`;
  }
  for (const provider of candidates) {
    const key = providerKey(provider, env);
    const chosen = model ?? provider.defaultModel;
    const usdPerMillion = provider.models[chosen];
    if (key !== null && usdPerMillion !== undefined) {
      return { provider, model: chosen, usdPerMillion, key };
    }
  }
  const variables = candidates
    .map((provider) => `${provider.variable}`)
    .join(" or ");
  return `no model key: ${keyHelp(candidates)} (${variables} work too)`;
}

/** The `ai` section of the generated project: one role for the agent (and the judge), the budget. */
export function agentAiSettings(input: IAgentProjectInput): IAiSection {
  return {
    models: {
      [AGENT_ROLE]: {
        protocol: input.provider.protocol,
        model: input.model,
        key: input.provider.variable,
        vision: true,
        params: {},
        usd_per_million: input.usdPerMillion,
      },
    },
    judge: {
      model: AGENT_ROLE,
      min_confidence: 0.7,
      retries: 2,
      blocking: true,
    },
    agent: {
      model: AGENT_ROLE,
      max_turns: input.options.maxTurns,
      time_cap_s: 900,
    },
    budget_usd_per_run: input.options.budgetUsd,
  };
}
