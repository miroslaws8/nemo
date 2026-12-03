import type {
  IAiModelSettings,
  IAiProtocolName,
  IModelProtocol,
  IModelReply,
  IModelRequest,
} from "../types";
import { AiUnavailableError } from "./errors";
import { MODEL_PROTOCOLS } from "./protocols";
import { replyOf, toWire, wireRefusalSchema } from "./wire";

// How a run reaches a model (docs/guide.md → Model proxy): directly, with the key in its
// environment (CI, a developer's machine) — or, on a server console, through the console
// (QA_AI_PROXY_URL and QA_AI_PROXY_TOKEN), which holds the keys, picks the model from its own
// config and counts the spend. The run then sends only the role and the request.

export interface IModelTransport {
  // Whether the run itself must have the model's key.
  readonly needsKey: boolean;
  complete(
    role: string,
    model: IAiModelSettings,
    apiKey: string | null,
    request: IModelRequest
  ): Promise<IModelReply>;
}

export function directTransport(
  protocols: Record<IAiProtocolName, IModelProtocol> = MODEL_PROTOCOLS
): IModelTransport {
  return {
    needsKey: true,
    complete: (_role, model, apiKey, request) =>
      protocols[model.protocol].complete(model, apiKey, request),
  };
}

export function consoleTransport(
  url: string,
  token: string,
  fetchImpl: typeof fetch = fetch
): IModelTransport {
  const endpoint = `${url.replace(/\/$/, "")}/api/ai/complete`;
  return {
    needsKey: false,
    async complete(role, _model, _apiKey, request) {
      const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ role, request: toWire(request) }),
        // The console's own call has the request's time; this one a little more.
        signal: AbortSignal.timeout(request.timeoutMs + 15_000),
      });
      const answer: unknown = await response.json().catch(() => null);
      if (response.ok) {
        return replyOf(answer);
      }
      const refusal = wireRefusalSchema.safeParse(answer);
      const message = refusal.success
        ? refusal.data.error
        : `the console answered ${response.status}`;
      const reason = refusal.success ? refusal.data.reason : undefined;
      if (reason !== undefined) {
        throw new AiUnavailableError(reason, message);
      }
      throw new Error(`model proxy: ${message}`);
    },
  };
}

/** The console's transport when the run was given one, else the direct one. */
export function modelTransport(
  env: NodeJS.ProcessEnv,
  protocols: Record<IAiProtocolName, IModelProtocol> = MODEL_PROTOCOLS
): IModelTransport {
  const url = env.QA_AI_PROXY_URL?.trim() ?? "";
  const token = env.QA_AI_PROXY_TOKEN?.trim() ?? "";
  return url !== "" && token !== ""
    ? consoleTransport(url, token)
    : directTransport(protocols);
}
