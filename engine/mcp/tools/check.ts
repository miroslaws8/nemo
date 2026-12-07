import path from "node:path";
import { z } from "zod";
import {
  CHECK_DEVICES,
  DEFAULT_CHECK_PAGES,
  DEFAULT_PHONE_DEVICE,
  MAX_CHECK_PAGES,
} from "../../check/devices";
import { CHECK_COMMENT_MARKER, checkMarkdown } from "../../check/markdown";
import { readCheckOptions } from "../../check/options";
import { checkReportSchema } from "../../check/report";
import type { ICheckDevice } from "../../types";
import { defineMcpTool } from "../define-tool";
import {
  argumentWords,
  errorResult,
  siteUrlSchema,
  toolResult,
} from "../results";

// nemo_check: `nemo check` on any URL, a dev server on localhost too. Its code path is the
// command's (runCheck): discovery, the generated project's runs, the one-file report.

/** The one-file report's name in the call's folder. */
export const CHECK_REPORT_FILE = "nemo-check.html";

const input = z.strictObject({
  url: siteUrlSchema,
  pages: z
    .number()
    .int()
    .min(1)
    .max(MAX_CHECK_PAGES)
    .default(DEFAULT_CHECK_PAGES)
    .describe(
      `How many pages to check: the start page and the links it leads to (at most ${MAX_CHECK_PAGES}).`
    ),
  phone: z
    .boolean()
    .default(true)
    .describe("Check the pages on a phone (Chromium emulating one)."),
  desktop: z
    .boolean()
    .default(true)
    .describe("Check the pages on a desktop screen."),
  device: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      `The phone to emulate: a Playwright device Chromium runs, e.g. "Galaxy S24" (default "${DEFAULT_PHONE_DEVICE}").`
    ),
});

const output = checkReportSchema.extend({
  htmlReport: z.string().nullable(),
});

// The command line's words in its messages, as this tool's arguments.
const OPTION_ARGUMENTS: Record<string, string> = {
  "--no-desktop and --no-phone": "desktop: false and phone: false",
  "--device": "device",
  "--pages": "pages",
};

const SELECTED: Record<
  ICheckDevice,
  (args: z.output<typeof input>) => boolean
> = {
  desktop: (args) => args.desktop,
  phone: (args) => args.phone,
};

export const checkTool = defineMcpTool({
  name: "nemo_check",
  title: "Check a site's pages (nemo check)",
  description: [
    "Checks a website the way a visitor sees it, with no setup: it finds the start page's pages, opens each one in Chromium on desktop and on a phone, and reports what is broken: pages that fail to load, HTTP errors, console errors, failed requests, horizontal overflow on the phone.",
    "Use it after changing a web app's code, on a local dev server (http://localhost:3000) or a preview URL, to see whether something broke; fix what it reports, then run it again.",
    "Costs: no model key, no money; about a minute for 10 pages on two devices. Read-only: it only opens pages.",
    "Returns: the outcome as Markdown (a table of pages and devices and what is wrong), the same as JSON (structured content), and the path of a one-file HTML report with every page's screenshot.",
  ].join("\n"),
  input,
  output,
  heavy: true,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  run: async (args, context) => {
    const read = readCheckOptions({
      url: args.url,
      pages: args.pages,
      phoneDevice: args.device ?? DEFAULT_PHONE_DEVICE,
      devices: CHECK_DEVICES.filter((device) => SELECTED[device](args)),
      ai: false,
      save: null,
      json: null,
      markdown: null,
      reportUrl: null,
      report: CHECK_REPORT_FILE,
      badge: null,
      badgeSvg: null,
      keep: false,
      open: false,
    });
    if (!read.ok) {
      return errorResult(argumentWords(read.error, OPTION_ARGUMENTS));
    }
    const outputDir = context.outputDir();
    const run = await context.deps.runners.check(read.options, {
      signal: context.signal,
      progress: context.progress,
      outputDir,
    });
    if (run.report.error !== null) {
      return errorResult(`nemo check could not run: ${run.report.error}`);
    }
    const report = {
      ...run.report,
      reportDirs: run.report.reportDirs.map((folder) =>
        path.resolve(outputDir, folder)
      ),
    };
    const where =
      run.reportFile === null
        ? []
        : [
            `One-file HTML report (screenshots of every page): ${run.reportFile}`,
          ];
    // The pull request comment's marker means nothing here.
    const markdown = checkMarkdown(report)
      .replace(CHECK_COMMENT_MARKER, "")
      .trim();
    return toolResult([markdown, ...where].join("\n\n"), {
      ...report,
      htmlReport: run.reportFile,
    });
  },
});
