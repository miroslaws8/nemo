import { Body, Controller, HttpCode, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { fromWire, wireRequestSchema } from "../../../engine/ai/wire";
import type { IModelReply } from "../../../engine/types";
import { Access } from "../common/access.decorator";
import { HttpError } from "../http-error";
import { RunManager } from "../run-manager";
import { AiProxyRefusal, ModelProxy } from "./proxy";
import { RunTokens } from "./run-tokens";

// POST /api/ai/complete: a run's model call through its console (the model proxy). Authorised by
// the run's token (QA_AI_PROXY_TOKEN), not a session: the run, its environment and profile come
// from the console's own record of it, never from the body. A refusal says why in the shape the
// engine reads ({reason, error}).

function bearerOf(request: Request): string {
  const header = request.headers.authorization ?? "";
  return header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
}

@Controller("api/ai")
export class AiController {
  constructor(
    private readonly proxy: ModelProxy,
    private readonly tokens: RunTokens,
    private readonly manager: RunManager
  ) {}

  @Post("complete")
  @Access("open")
  @HttpCode(200)
  async complete(
    @Req() request: Request,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response
  ): Promise<IModelReply | { reason: string | null; error: string }> {
    const runId = this.tokens.runOf(bearerOf(request));
    const run = runId === null ? null : this.manager.proxiedRun(runId);
    if (run === null) {
      throw new HttpError(401, "not a token of a run that is going");
    }
    const parsed = wireRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new HttpError(400, "not a model request");
    }
    try {
      return await this.proxy.complete(
        run,
        parsed.data.role,
        fromWire(parsed.data.request)
      );
    } catch (error) {
      if (error instanceof AiProxyRefusal) {
        response.status(error.status);
        return { reason: error.reason, error: error.message };
      }
      throw error;
    }
  }
}
