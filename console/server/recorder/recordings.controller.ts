import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
  recordingInputRequestSchema,
  startRecordingRequestSchema,
} from "../../shared/api";
import type {
  IRecordingInputRequest,
  IRecordingMessage,
  IRecordingStarted,
  IRecordingStopped,
  IStartRecordingRequest,
} from "../../shared/types";
import { requireOnEnvironment } from "../auth/permissions";
import { Access } from "../common/access.decorator";
import { Actor } from "../common/request-params";
import { ZodBodyPipe } from "../common/zod-body.pipe";
import { ACCESS } from "../core/tokens";
import { requireOffered } from "../environments";
import { HttpError } from "../http-error";
import type { IAccessControl, IActor, IRecordingListener } from "../types";
import { Recordings } from "./recordings";

// Recording a test on the live site (recordings.ts): start one, its screen and recorded steps as
// a stream, the person's input, stop. A recording is its owner's: another person's id is 404.

const RECORDING_ID = /^rec-[0-9a-f]{12}$/;
const PING_MS = 15_000;
const RECONNECT_MS = 2_000;

function ownerOf(actor: IActor): string {
  return actor.email ?? "local";
}

function requireRecordingId(id: string): string {
  if (!RECORDING_ID.test(id)) {
    throw new HttpError(404, "no such recording");
  }
  return id;
}

function sseMessage(message: IRecordingMessage, seq: number | null): string {
  const idLine = seq === null ? "" : `id: ${seq}\n`;
  return `event: message\n${idLine}data: ${JSON.stringify(message)}\n\n`;
}

@Controller("api/recordings")
export class RecordingsController {
  constructor(
    private readonly recordings: Recordings,
    @Inject(ACCESS) private readonly access: IAccessControl
  ) {}

  @Post()
  @HttpCode(200)
  @Access("runner")
  start(
    @Body(new ZodBodyPipe(startRecordingRequestSchema))
    request: IStartRecordingRequest,
    @Actor() actor: IActor
  ): Promise<IRecordingStarted> {
    const environment = requireOffered(request.env.toLowerCase());
    const env = environment.name;
    requireOnEnvironment(
      actor,
      "act",
      environment.guarded,
      `Recording on ${env}`
    );
    if (environment.guarded) {
      throw new HttpError(
        400,
        `${env} is guarded: record on another environment (e.g. staging); the test runs on ${env} too`
      );
    }
    return this.recordings.start(ownerOf(actor), env, request.path);
  }

  @Post(":id/input")
  @HttpCode(204)
  @Access("runner")
  input(
    @Param("id") id: string,
    @Body(new ZodBodyPipe(recordingInputRequestSchema))
    request: IRecordingInputRequest,
    @Actor() actor: IActor
  ): void {
    this.recordings.input(
      requireRecordingId(id),
      ownerOf(actor),
      request.events
    );
  }

  @Post(":id/stop")
  @HttpCode(200)
  @Access("runner")
  stop(@Param("id") id: string, @Actor() actor: IActor): IRecordingStopped {
    this.recordings.stop(requireRecordingId(id), ownerOf(actor));
    return { stopped: true };
  }

  @Get(":id/stream")
  @Access("runner")
  stream(
    @Param("id") id: string,
    @Req() request: Request,
    @Res() response: Response,
    @Actor() actor: IActor
  ): void {
    const recordingId = requireRecordingId(id);
    const lastSeen = Number(request.headers["last-event-id"] ?? 0);
    const after = Number.isFinite(lastSeen) ? lastSeen : 0;
    let open = true;
    let pinger: NodeJS.Timeout | null = null;
    // Headers go with the first message: an unknown or another person's recording throws in
    // attach() before any, and answers 404 like the other routes.
    const begin = (): void => {
      if (response.headersSent) {
        return;
      }
      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        // nginx (an ingress) would otherwise hold the frames back in its buffer.
        "x-accel-buffering": "no",
      });
      response.write(`retry: ${RECONNECT_MS}\n\n`);
    };
    const listener: IRecordingListener = {
      send: (message, seq) => {
        if (open && !response.destroyed) {
          begin();
          response.write(sseMessage(message, seq));
        }
      },
      backlogBytes: () => response.writableLength,
      close: () => {
        open = false;
        if (pinger !== null) {
          clearInterval(pinger);
        }
        if (!response.destroyed) {
          begin();
          response.end();
        }
      },
    };
    const detach = this.recordings.attach(
      recordingId,
      ownerOf(actor),
      listener,
      after
    );
    begin();
    pinger = setInterval(() => {
      if (!this.access.stillAllowed(actor)) {
        listener.close();
        return;
      }
      if (open && !response.destroyed) {
        response.write(": ping\n\n");
      }
    }, PING_MS);
    pinger.unref();
    request.on("close", () => {
      open = false;
      if (pinger !== null) {
        clearInterval(pinger);
      }
      detach();
    });
  }
}
