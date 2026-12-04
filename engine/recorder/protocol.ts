import { z } from "zod";
import { targetSchema } from "../schema";

// The recorder's messages, NDJSON on engine/scripts/record.ts's stdin (commands) and stdout
// (messages). The console's shared API re-exports these and the web app bundles them: this file
// imports only zod and ../schema (whose Playwright import is type-only), never Node or Playwright.

/** The keys the person may press in the recorder's screen; Enter, Tab and Escape are recorded. */
export const RECORDER_KEYS = [
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
] as const;

/** A path on the site: from its root, not `//host` or `/\host`, no spaces or control characters. */
export const SITE_PATH = /^\/(?![/\\])[^\s\p{Cc}]{0,499}$/u;

// A point on the shown screen, as a share of its width or height.
const fraction = z.number().min(0).max(1);
const sitePath = z.string().regex(SITE_PATH);
const wheelDelta = z.number().min(-5000).max(5000);

export const recorderInputSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("click"), x: fraction, y: fraction }),
  // Check mode: the element is picked, nothing is clicked.
  z.strictObject({ type: z.literal("pick"), x: fraction, y: fraction }),
  z.strictObject({ type: z.literal("key"), key: z.enum(RECORDER_KEYS) }),
  z.strictObject({
    type: z.literal("text"),
    text: z.string().min(1).max(1000),
  }),
  z.strictObject({
    type: z.literal("wheel"),
    x: fraction,
    y: fraction,
    dx: wheelDelta,
    dy: wheelDelta,
  }),
  z.strictObject({ type: z.literal("goto"), path: sitePath }),
  z.strictObject({
    type: z.literal("highlight"),
    target: targetSchema.nullable(),
  }),
]);

export const recorderCommandSchema = z.union([
  recorderInputSchema,
  z.strictObject({ type: z.literal("stop") }),
]);

/** A recorded step: its keyword, its arguments, and a comment written after them. */
export const recordedStepSchema = z.object({
  keyword: z.string(),
  args: z.unknown(),
  comment: z.string().optional(),
});

export const recorderMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ready"),
    viewport: z.object({ width: z.number(), height: z.number() }),
    touch: z.boolean(),
  }),
  // A JPEG of the screen, base64.
  z.object({ type: z.literal("frame"), jpeg: z.string() }),
  z.object({
    type: z.literal("step"),
    step: recordedStepSchema,
    words: z.string(),
    fragile: z.boolean(),
    writes: z.array(z.string()),
    secret: z.boolean(),
  }),
  z.object({
    type: z.literal("picked"),
    target: z.record(z.string(), z.unknown()),
    words: z.string(),
    fragile: z.boolean(),
    text: z.string().nullable(),
    path: z.string(),
  }),
  z.object({ type: z.literal("page"), path: z.string(), title: z.string() }),
  z.object({ type: z.literal("notice"), text: z.string() }),
  // For the console's server only (it signs in and starts again): never forwarded.
  z.object({ type: z.literal("needs-login") }),
  z.object({ type: z.literal("failed"), message: z.string() }),
]);

/** How engine/scripts/record.ts ends: done, a bad command or option, or no valid session. */
export const RECORDER_EXIT_CODES = {
  done: 0,
  failed: 1,
  badInput: 2,
  needsLogin: 3,
} as const;
