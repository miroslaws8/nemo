import type {
  IAiProtocolName,
  IAiSettings,
  IModelClient,
  IModelProtocol,
  IRunSpend,
} from "../types";
import { MODEL_PROTOCOLS } from "./protocols";
import { modelTransport, type IModelTransport } from "./transports";

export { AiUnavailableError } from "./errors";
import { AiUnavailableError } from "./errors";

const PER_MILLION = 1_000_000;

/** The value of a key variable, "" when unset; null when the model takes no key. */
function keyOf(
  keyVariable: string | null,
  env: NodeJS.ProcessEnv = process.env
): string | null {
  if (keyVariable === null) {
    return null;
  }
  return env[keyVariable]?.trim() ?? "";
}

/** A role's model (ai.models.<role>), with its key from the environment and the run's budget. */
export function createModelClient(
  settings: IAiSettings,
  role: string,
  spend: IRunSpend,
  protocols: Record<IAiProtocolName, IModelProtocol> = MODEL_PROTOCOLS,
  // Directly, or through the console that started the run (the model proxy).
  transport: IModelTransport = modelTransport(process.env, protocols)
): IModelClient {
  const model = settings.models[role];
  if (model === undefined) {
    throw new Error(`No model "${role}" in ai.models`);
  }
  return {
    role,
    model: model.model,
    async complete(request) {
      // Through the console, the console has the key: the run has none.
      const apiKey = transport.needsKey ? keyOf(model.keyVariable) : null;
      if (apiKey === "") {
        throw new AiUnavailableError(
          "no_key",
          `${String(model.keyVariable)} is not set`
        );
      }
      const spent = spend.total();
      if (spent >= settings.budgetUsdPerRun) {
        throw new AiUnavailableError(
          "budget",
          `the run's AI budget is spent ($${spent.toFixed(2)} of $${
            settings.budgetUsdPerRun
          })`
        );
      }
      let reply;
      try {
        reply = await transport.complete(role, model, apiKey, request);
      } catch (error) {
        // Provider errors end up in reports: never with the key in them.
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(
          apiKey === null || apiKey === ""
            ? message
            : message.split(apiKey).join("***")
        );
      }
      const usd =
        (reply.usage.inputTokens * model.usdPerMillion.input +
          reply.usage.outputTokens * model.usdPerMillion.output) /
        PER_MILLION;
      spend.add(usd, model.model);
      return reply;
    },
  };
}

/**
 * The models of `roles` (by default the judge's own) whose key variable is unset, as config errors
 * (CI stops on them). A missing escalation key does not count: the judge skips a model it cannot
 * ask.
 */
export function missingKeys(
  settings: IAiSettings,
  roles: readonly string[] = [settings.judge.model],
  env: NodeJS.ProcessEnv = process.env
): string[] {
  return [...new Set(roles)].flatMap((role) => {
    const variable = settings.models[role]?.keyVariable ?? null;
    return variable === null || keyOf(variable, env) !== ""
      ? []
      : [`ai.models.${role}.key: ${variable} is not set`];
  });
}
