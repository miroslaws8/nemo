import { devices } from "@playwright/test";
import { z } from "zod";
import { deviceSchema } from "../config";
import type { ICheckDevice, ICheckOptions } from "../types";
import {
  CHECK_DEVICES,
  DEFAULT_CHECK_PAGES,
  DEFAULT_PHONE_DEVICE,
  MAX_CHECK_PAGES,
} from "./devices";

// `nemo check <url> [options]`: the command line, read into ICheckOptions and checked with zod.
// A bad one is the person's input to fix (exit 2), never a run.

export const CHECK_USAGE = [
  'Usage: nemo check <url> [--pages 10] [--device "Pixel 7" | --no-phone] [--no-desktop]',
  "                        [--ai] [--save <dir>] [--keep] [--open]",
  "                        [--report <file.html>] [--json <file>] [--markdown <file>] [--report-url <url>]",
  "                        [--badge <file.json>] [--badge-svg <file.svg>]",
].join("\n");

const VALUE_OPTIONS = [
  "--pages",
  "--device",
  "--save",
  "--json",
  "--markdown",
  "--report-url",
  "--report",
  "--badge",
  "--badge-svg",
] as const;
const FLAG_OPTIONS = [
  "--no-phone",
  "--no-desktop",
  "--ai",
  "--keep",
  "--open",
] as const;

type IValueOption = (typeof VALUE_OPTIONS)[number];
type IFlagOption = (typeof FLAG_OPTIONS)[number];

const NOT_A_WEB_ADDRESS =
  "not a web address: use http(s)://…, e.g. https://example.com";

/** A site's address as people type it: "example.com" means https://example.com. */
export const startUrlSchema = z
  .string()
  .trim()
  .min(1, "a site's address, e.g. https://example.com")
  .transform((text) => (text.includes("://") ? text : `https://${text}`))
  .pipe(
    z.url({ protocol: /^https?$/, error: NOT_A_WEB_ADDRESS }).refine((url) => {
      const parsed = URL.parse(url);
      return (
        parsed !== null && parsed.username === "" && parsed.password === ""
      );
    }, NOT_A_WEB_ADDRESS)
  );

/** A phone Chromium emulates (a Playwright device): nemo installs no WebKit. */
export const chromiumDeviceSchema = deviceSchema.refine(
  (name) => devices[name]?.defaultBrowserType === "chromium",
  "a device Chromium emulates, e.g. Pixel 9 or Galaxy S24 (iPhones need WebKit, which nemo does not install)"
);

const checkOptionsSchema = z
  .strictObject({
    url: startUrlSchema,
    pages: z.coerce
      .number({ error: "--pages takes a number" })
      .int("--pages takes a whole number")
      .min(1, "--pages: at least 1 (the start page)")
      .max(MAX_CHECK_PAGES, `--pages: at most ${MAX_CHECK_PAGES}`),
    phoneDevice: chromiumDeviceSchema,
    devices: z
      .array(z.enum(CHECK_DEVICES))
      .min(1, "--no-desktop and --no-phone leave nothing to run"),
    ai: z.boolean(),
    save: z.string().min(1, "--save takes a folder").nullable(),
    json: z.string().trim().min(1, "--json takes a file").nullable(),
    markdown: z.string().trim().min(1, "--markdown takes a file").nullable(),
    report: z.string().trim().min(1, "--report takes a file").nullable(),
    badge: z.string().trim().min(1, "--badge takes a file").nullable(),
    badgeSvg: z.string().trim().min(1, "--badge-svg takes a file").nullable(),
    reportUrl: z
      .url({
        protocol: /^https?$/,
        error: "--report-url: an http(s) address",
      })
      .nullable(),
    keep: z.boolean(),
    open: z.boolean(),
  })
  .refine(
    (options) => options.save === null || options.save.trim() !== "",
    "--save takes a folder"
  );

/** The arguments read, or why they cannot be. */
export type ICheckOptionsResult =
  | { ok: true; options: ICheckOptions }
  | { ok: false; error: string };

// The flag that leaves each device out.
const SKIP_FLAGS: Record<ICheckDevice, IFlagOption> = {
  desktop: "--no-desktop",
  phone: "--no-phone",
};

// The option a field comes from, for a message that does not name it itself.
const FIELD_OPTIONS = new Map<PropertyKey, string>([
  ["phoneDevice", "--device"],
]);

function issueText(issue: z.core.$ZodIssue): string {
  const option = FIELD_OPTIONS.get(issue.path[0] ?? "");
  return option === undefined || issue.message.startsWith("--")
    ? issue.message
    : `${option}: ${issue.message}`;
}

function isValueOption(arg: string): arg is IValueOption {
  return VALUE_OPTIONS.some((option) => option === arg);
}

function isFlagOption(arg: string): arg is IFlagOption {
  return FLAG_OPTIONS.some((option) => option === arg);
}

/** Reads `nemo check`'s arguments (after `check`). */
export function parseCheckOptions(
  argv: readonly string[]
): ICheckOptionsResult {
  const values = new Map<IValueOption, string>();
  const flags = new Set<IFlagOption>();
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (isValueOption(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        return { ok: false, error: `${arg} needs a value` };
      }
      values.set(arg, value);
      index += 1;
    } else if (isFlagOption(arg)) {
      flags.add(arg);
    } else if (arg.startsWith("-")) {
      return { ok: false, error: `unknown option ${arg}` };
    } else {
      positional.push(arg);
    }
  }
  if (positional.length !== 1) {
    return {
      ok: false,
      error:
        positional.length === 0
          ? "which site? e.g. nemo check https://example.com"
          : `one site at a time (got ${positional.join(", ")})`,
    };
  }
  const devices: ICheckDevice[] = CHECK_DEVICES.filter(
    (device) => !flags.has(SKIP_FLAGS[device])
  );
  return readCheckOptions({
    url: positional[0],
    pages: values.get("--pages") ?? DEFAULT_CHECK_PAGES,
    phoneDevice: values.get("--device") ?? DEFAULT_PHONE_DEVICE,
    devices,
    ai: flags.has("--ai"),
    save: values.get("--save") ?? null,
    json: values.get("--json") ?? null,
    markdown: values.get("--markdown") ?? null,
    reportUrl: values.get("--report-url") ?? null,
    report: values.get("--report") ?? null,
    badge: values.get("--badge") ?? null,
    badgeSvg: values.get("--badge-svg") ?? null,
    keep: flags.has("--keep"),
    open: flags.has("--open"),
  });
}

/** Options given as values (nemo mcp's nemo_check), checked like the command line's. */
export function readCheckOptions(
  input: z.input<typeof checkOptionsSchema>
): ICheckOptionsResult {
  const parsed = checkOptionsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map(issueText).join("; "),
    };
  }
  return { ok: true, options: parsed.data };
}
