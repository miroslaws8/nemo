import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { fromWire, wireRequestSchema } from "../../../engine/ai/wire";
import type { IModelReply } from "../../../engine/types";
import { Access } from "../common/access.decorator";
import { HttpError } from "../http-error";
import { RunManager } from "../run-manager";
import { OpenAiRoute } from "./openai-route";
import { AiProxyRefusal, type IProxiedRun, ModelProxy } from "./proxy";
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
    private readonly manager: RunManager,
    private readonly openai: OpenAiRoute
  ) {}

  // The run a request's token belongs to, while it goes; else 401.
  private runOf(request: Request): IProxiedRun {
    const runId = this.tokens.runOf(bearerOf(request));
    const run = runId === null ? null : this.manager.proxiedRun(runId);
    if (run === null) {
      throw new HttpError(401, "not a token of a run that is going");
    }
    return run;
  }

  // POST /api/ai/v1/chat/completions: the OpenAI-compatible route Hermes calls (errors in
  // OpenAI's shape, written by OpenAiRoute).
  @Post("v1/chat/completions")
  @Access("open")
  @HttpCode(200)
  async chatCompletions(
    @Req() request: Request,
    @Body() body: unknown,
    @Res() response: Response
  ): Promise<void> {
    const answer = await this.openai.complete(this.runOf(request), body);
    response.status(answer.status).type(answer.contentType).send(answer.body);
  }

  @Get("v1/models")
  @Access("open")
  models(@Req() request: Request): ReturnType<OpenAiRoute["models"]> {
    this.runOf(request);
    return this.openai.models();
  }

  @Post("complete")
  @Access("open")
  @HttpCode(200)
  async complete(
    @Req() request: Request,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response
  ): Promise<IModelReply | { reason: string | null; error: string }> {
    const run = this.runOf(request);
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
