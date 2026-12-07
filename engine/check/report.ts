import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type {
  ICheckDevice,
  ICheckReport,
  ICheckResult,
  ICheckSite,
} from "../types";
import { CHECK_DEVICES } from "./devices";
import { CHECK_PROBLEM_KINDS } from "./problems";

// `nemo check --json <file>`: the outcome for machines (the GitHub Action reads it), checked with
// zod before it is written. A check that could not start (the start page does not load) still
// writes one, with `error` set and no pages.

const problemSchema = z.strictObject({
  kind: z.enum(CHECK_PROBLEM_KINDS),
  message: z.string(),
});

const countSchema = z.number().int().min(0);

export const checkReportSchema = z.strictObject({
  // The nemo-qa that checked.
  version: z.string(),
  // The address asked for, and the origin the start page landed on (null: it did not load).
  url: z.string(),
  baseUrl: z.string().nullable(),
  // No problem on any page and device, and the check ran.
  ok: z.boolean(),
  // Why the check could not run; null when it ran.
  error: z.string().nullable(),
  devices: z.array(z.enum(CHECK_DEVICES)),
  phoneDevice: z.string(),
  pages: z.array(
    z.strictObject({
      path: z.string(),
      device: z.enum(CHECK_DEVICES),
      ok: z.boolean(),
      problems: z.array(problemSchema),
    })
  ),
  // Pages found but not checked, and why.
  skipped: z.array(z.strictObject({ path: z.string(), reason: z.string() })),
  counts: z.strictObject({
    pages: countSchema,
    checks: countSchema,
    passed: countSchema,
    problems: countSchema,
  }),
  // The HTML reports' folders, relative to where the check ran; and where they can be opened.
  reportDirs: z.array(z.string()),
  reportUrl: z.string().nullable(),
});

/** What every report says, whatever the outcome. */
export interface ICheckReportContext {
  version: string;
  url: string;
  devices: readonly ICheckDevice[];
  phoneDevice: string;
  reportUrl: string | null;
}

/** The report of a check that ran. */
export function checkReport(
  context: ICheckReportContext,
  site: ICheckSite,
  results: readonly ICheckResult[],
  reportDirs: readonly string[]
): ICheckReport {
  const passed = results.filter((result) => result.outcome === "passed");
  return checkReportSchema.parse({
    ...context,
    devices: [...context.devices],
    baseUrl: site.baseUrl,
    ok: passed.length === results.length,
    error: null,
    pages: results.map((result) => ({
      path: result.path,
      device: result.device,
      ok: result.outcome === "passed",
      problems: result.problems,
    })),
    skipped: site.offSite.map((page) => ({
      path: page.path,
      reason: `redirects to ${page.target}`,
    })),
    counts: {
      pages: site.pages.length,
      checks: results.length,
      passed: passed.length,
      problems: results.length - passed.length,
    },
    reportDirs: [...reportDirs],
  });
}

/** The report of a check that could not run, and why. */
export function failedCheckReport(
  context: ICheckReportContext,
  error: string
): ICheckReport {
  return checkReportSchema.parse({
    ...context,
    devices: [...context.devices],
    baseUrl: null,
    ok: false,
    error,
    pages: [],
    skipped: [],
    counts: { pages: 0, checks: 0, passed: 0, problems: 0 },
    reportDirs: [],
  });
}

/** Reads a report back (the action's and the tests' side); throws naming what does not fit. */
export function parseCheckReport(text: string): ICheckReport {
  return checkReportSchema.parse(JSON.parse(text));
}

/** Writes `content` to `file` (relative to the cwd), making its folder. */
export function writeOutputFile(file: string, content: string): void {
  const full = path.resolve(file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}
