import { z } from "zod";
import type { IModelMessage, IModelReply, IModelRequest } from "../types";

// A model request as JSON, for a run's calls through its console (the model proxy,
// engine/ai/transports.ts): screenshots go as base64. Only the role and the request travel —
// never a model, a host or a key: the console takes those from its own config.

const wirePartSchema = z.union([
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("image"), base64: z.string() }),
]);

const toolCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
});

const wireMessageSchema = z.union([
  z.object({ role: z.literal("user"), parts: z.array(wirePartSchema) }),
  z.object({
    role: z.literal("assistant"),
    text: z.string(),
    toolCalls: z.array(toolCallSchema),
  }),
  z.object({
    role: z.literal("tool"),
    results: z.array(z.object({ callId: z.string(), text: z.string() })),
  }),
]);

export const wireRequestSchema = z.object({
  role: z.string().min(1).max(64),
  request: z.object({
    system: z.string(),
    messages: z.array(wireMessageSchema),
    tools: z.array(
      z.object({
        name: z.string(),
        description: z.string(),
        schema: z.record(z.string(), z.unknown()),
      })
    ),
    maxTokens: z.number().int().positive(),
    timeoutMs: z.number().int().positive(),
  }),
});

export type IWireRequest = z.infer<typeof wireRequestSchema>["request"];

export const wireReplySchema = z.object({
  text: z.string(),
  toolCalls: z.array(toolCallSchema),
  usage: z.object({
    inputTokens: z.number().min(0),
    outputTokens: z.number().min(0),
  }),
  refused: z.boolean(),
});

/** What the console answers when it will not call the model: a reason the engine knows. */
export const wireRefusalSchema = z.object({
  reason: z.enum(["budget", "no_key"]).optional(),
  error: z.string(),
});

function messageToWire(
  message: IModelMessage
): IWireRequest["messages"][number] {
  if (message.role !== "user") {
    return message;
  }
  return {
    role: "user",
    parts: message.parts.map((part) =>
      part.type === "image"
        ? { type: "image", base64: part.png.toString("base64") }
        : part
    ),
  };
}

function messageFromWire(
  message: IWireRequest["messages"][number]
): IModelMessage {
  if (message.role !== "user") {
    return message;
  }
  return {
    role: "user",
    parts: message.parts.map((part) =>
      part.type === "image"
        ? { type: "image", png: Buffer.from(part.base64, "base64") }
        : part
    ),
  };
}

export function toWire(request: IModelRequest): IWireRequest {
  return { ...request, messages: request.messages.map(messageToWire) };
}

export function fromWire(request: IWireRequest): IModelRequest {
  return { ...request, messages: request.messages.map(messageFromWire) };
}

export function replyOf(answer: unknown): IModelReply {
  return wireReplySchema.parse(answer);
}
