import type {
  IAiProtocolName,
  IAiSettings,
  IModelProtocol,
  IModelReply,
  IModelRequest,
} from "../../../engine/types";
import type { SpendLedger } from "../agents/spend-ledger";
import { HttpError } from "../http-error";

// The model proxy (docs/guide.md → Model proxy): a server console's runs ask their models through
// it. Everything about a model comes from the CONSOLE's e2e.config.yaml, never the run's branch:
// the run names a role, the console looks it up in its own config (protocol, model, base_url, key
// variable, prices), calls the provider with its own key, and counts the cost against the run's
// budget and the console's daily AI limit. A branch can never point the console's key elsewhere.

const PER_MILLION = 1_000_000;

/** Why the proxy did not call the model, as the engine reads it (engine/ai/wire.ts). */
export class AiProxyRefusal extends HttpError {
  constructor(
    status: number,
    readonly reason: "budget" | "no_key" | null,
    message: string
  ) {
    super(status, message);
  }
}

export interface IModelProxyDeps {
  // The console's own AI settings for an environment and profile (null: AI off there).
  settingsFor(env: string, profile: string): IAiSettings | null;
  // The value of a key variable in the console's environment ("" when unset).
  keyOf(variable: string): string;
  ledger: SpendLedger;
  dailyUsd(): number;
  protocols: Record<IAiProtocolName, IModelProtocol>;
}

export interface IProxiedRun {
  runId: string;
  env: string;
  profile: string;
}

function dollars(usd: number): string {
  return `$${usd.toFixed(2)}`;
}

/** The refusal when the run's budget or the console's day is spent, else null (shared by every route of the proxy). */
export function budgetRefusal(
  run: IProxiedRun,
  budgetUsdPerRun: number,
  ledger: SpendLedger,
  dailyUsd: number
): AiProxyRefusal | null {
  const runSpent = ledger.spentBy(run.runId);
  if (runSpent >= budgetUsdPerRun) {
    return new AiProxyRefusal(
      429,
      "budget",
      `the run's AI budget is spent (${dollars(runSpent)} of ${dollars(
        budgetUsdPerRun
      )})`
    );
  }
  const today = ledger.spentOn();
  if (today >= dailyUsd) {
    return new AiProxyRefusal(
      429,
      "budget",
      `the console's AI spent ${dollars(today)} today, its limit of ${dollars(
        dailyUsd
      )} (QA_CONSOLE_AI_DAILY_USD): it starts again tomorrow (UTC)`
    );
  }
  return null;
}

export class ModelProxy {
  constructor(private readonly deps: IModelProxyDeps) {}

  async complete(
    run: IProxiedRun,
    role: string,
    request: IModelRequest
  ): Promise<IModelReply> {
    const settings = this.deps.settingsFor(run.env, run.profile);
    if (settings === null) {
      throw new AiProxyRefusal(
        409,
        "no_key",
        `AI is off for ${run.env} on this console`
      );
    }
    const model = settings.models[role];
    if (model === undefined) {
      throw new AiProxyRefusal(
        400,
        null,
        `no model "${role}" on this console (its ai.models: ${Object.keys(
          settings.models
        ).join(", ")})`
      );
    }
    const key =
      model.keyVariable === null ? null : this.deps.keyOf(model.keyVariable);
    if (key === "") {
      throw new AiProxyRefusal(
        503,
        "no_key",
        `${String(model.keyVariable)} is not set on this console`
      );
    }
    const refusal = budgetRefusal(
      run,
      settings.budgetUsdPerRun,
      this.deps.ledger,
      this.deps.dailyUsd()
    );
    if (refusal !== null) {
      throw refusal;
    }
    let reply: IModelReply;
    try {
      reply = await this.deps.protocols[model.protocol].complete(
        model,
        key,
        request
      );
    } catch (error) {
      // A provider's error goes back to branch code: never with the console's key in it.
      const message = error instanceof Error ? error.message : String(error);
      throw new HttpError(
        502,
        key === null || key === "" ? message : message.split(key).join("***")
      );
    }
    this.deps.ledger.addTo(
      run.runId,
      (reply.usage.inputTokens * model.usdPerMillion.input +
        reply.usage.outputTokens * model.usdPerMillion.output) /
        PER_MILLION
    );
    return reply;
  }
}
