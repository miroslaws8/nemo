import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkAiSettings } from "../check/ai";
import { discoverSite, StartPageError } from "../check/browse";
import { CHECK_REPORT_FOLDER } from "../check/devices";
import { CHECK_USAGE, parseCheckOptions } from "../check/options";
import { badgeSvg, checkBadge } from "../check/badge";
import { checkHtml, screenshotKey } from "../check/html";
import { checkMarkdown } from "../check/markdown";
import { CHECK_ENVIRONMENT, checkProjectFiles } from "../check/project";
import { compressScreenshots } from "../check/screenshots";
import {
  checkReport,
  failedCheckReport,
  writeOutputFile,
} from "../check/report";
import { formatSummary, readCheckResults } from "../check/summary";
import { playwrightCli, playwrightTest } from "../cli/playwright";
import { writeGeneratedProject } from "../init/project";
import { packageVersion } from "../package-info";
import type {
  ICheckDevice,
  ICheckOptions,
  ICheckReport,
  ICheckReportContext,
  ICheckResult,
  ICheckSite,
  IInitResult,
  IProcessCommand,
  ISpawner,
} from "../types";

// nemo check <url>: runs nemo on any site with no config. It finds the site's pages (the start
// page and its links), writes a nemo project for them into a temporary folder and runs it through
// the engine like `nemo test`: desktop, then phone. It prints a line per page and device and
// keeps the HTML reports in ./nemo-check-report/; --save writes the project to keep; --json and
// --markdown write the outcome for machines and for a pull request's comment (the GitHub Action).
// Exit codes: 0 no problems, 1 problems, 2 bad input (not a URL, the start page does not load).

const BAD_INPUT_EXIT_CODE = 2;
const PROBLEMS_EXIT_CODE = 1;
const FIRST_DEVICE: ICheckDevice = "desktop";

/**
 * The environment of a check's Playwright run: the caller's, without what would point it at
 * another project, environment or run (E2E_*, NEMO_ROOT, QA_SITE_*), with the run's profile and
 * quiet (E2E_QUIET: no list of tests on the terminal; check prints its own lines). With
 * `screenshots` (--report), Playwright keeps a screenshot of every page (E2E_SCREENSHOTS).
 */
export function checkRunEnvironment(
  env: NodeJS.ProcessEnv,
  device: ICheckDevice,
  screenshots: boolean
): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(
    ([key]) =>
      !key.startsWith("E2E_") &&
      !key.startsWith("QA_SITE_") &&
      key !== "NEMO_ROOT"
  );
  return {
    ...Object.fromEntries(kept),
    E2E_ENV: CHECK_ENVIRONMENT,
    E2E_PROFILE: device,
    E2E_QUIET: "1",
    ...(screenshots ? { E2E_SCREENSHOTS: "on" } : {}),
  };
}

/**
 * A check's Playwright run of one device: the engine's `playwright test` in the generated project,
 * reading nothing from the terminal (Playwright prints its show-report hint on one, for a folder
 * check then moves).
 */
export function checkRunCommand(
  root: string,
  device: ICheckDevice,
  env: NodeJS.ProcessEnv,
  screenshots: boolean
): IProcessCommand {
  return {
    ...playwrightTest([], root, checkRunEnvironment(env, device, screenshots)),
    stdin: "ignore",
  };
}

// How the progress line names a device.
const DEVICE_WORDS: Record<ICheckDevice, (phoneDevice: string) => string> = {
  desktop: () => "desktop",
  phone: (phoneDevice) => `a phone (${phoneDevice})`,
};

/** The line a device's run starts with: `checking 5 pages on a phone (Pixel 7)…`. */
export function checkProgressLine(
  device: ICheckDevice,
  pages: number,
  phoneDevice: string
): string {
  const counted = pages === 1 ? "1 page" : `${pages} pages`;
  const where = DEVICE_WORDS[device](phoneDevice);
  return `checking ${counted} on ${where}…`;
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// A result's screenshot moved out of reports/ (the next run empties it); null: none.
function keepScreenshot(
  root: string,
  result: ICheckResult,
  index: number
): string | null {
  if (result.screenshot === null || !fs.existsSync(result.screenshot)) {
    return null;
  }
  const kept = path.join(root, "screenshots", `${result.device}-${index}.png`);
  fs.mkdirSync(path.dirname(kept), { recursive: true });
  fs.copyFileSync(result.screenshot, kept);
  return kept;
}

// One device's run: Playwright with the engine, then its outcomes, its screenshots and its HTML
// report moved out of reports/ (the next run writes there too).
async function runDevice(
  root: string,
  site: ICheckSite,
  device: ICheckDevice,
  options: ICheckOptions,
  spawner: ISpawner
): Promise<ICheckResult[]> {
  console.log(
    checkProgressLine(device, site.pages.length, options.phoneDevice)
  );
  const reports = path.join(root, "reports");
  fs.rmSync(reports, { recursive: true, force: true });
  await spawner(
    checkRunCommand(root, device, process.env, options.report !== null)
  );
  const results = readCheckResults(
    device,
    site.pages,
    readJson(path.join(reports, "results.json"))
  ).map((result, index) => ({
    ...result,
    screenshot: keepScreenshot(root, result, index),
  }));
  const html = path.join(reports, "html");
  if (fs.existsSync(html)) {
    const kept = path.join(root, CHECK_REPORT_FOLDER, device);
    fs.mkdirSync(path.dirname(kept), { recursive: true });
    fs.renameSync(html, kept);
  }
  return results;
}

// --report: the one-file HTML report, with each page's screenshot made small.
async function writeHtmlReport(
  file: string,
  report: ICheckReport,
  results: readonly ICheckResult[]
): Promise<void> {
  const files = new Map(
    results.flatMap((result) =>
      result.screenshot === null
        ? []
        : [[screenshotKey(result.device, result.path), result.screenshot]]
    )
  );
  const html = checkHtml({
    report,
    checkedAt: `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`,
    screenshots: await compressScreenshots(files),
  });
  writeOutputFile(file, html);
  console.log(
    `One-file report: ${path.relative(process.cwd(), path.resolve(file))}`
  );
}

// --json, --markdown, --badge and --badge-svg: the report as JSON, as the comment's Markdown and
// as a badge, where they were asked for.
function writeOutputs(options: ICheckOptions, report: ICheckReport): void {
  if (options.json !== null) {
    writeOutputFile(options.json, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (options.markdown !== null) {
    writeOutputFile(options.markdown, checkMarkdown(report));
  }
  if (options.badge !== null || options.badgeSvg !== null) {
    const badge = checkBadge(report);
    if (options.badge !== null) {
      writeOutputFile(options.badge, `${JSON.stringify(badge)}\n`);
    }
    if (options.badgeSvg !== null) {
      writeOutputFile(options.badgeSvg, badgeSvg(badge));
    }
  }
}

function printSaved(folder: string, result: IInitResult): void {
  console.log(`\nSaved the project in ${folder}:`);
  for (const file of result.written) {
    console.log(`  wrote ${file}`);
  }
  for (const file of result.skipped) {
    console.log(`  kept ${file} (already there)`);
  }
  console.log(
    [
      "Next steps:",
      `  cd ${path.relative(process.cwd(), folder) || "."} && npm install`,
      "  npx nemo test                     the desktop run",
      "  E2E_PROFILE=phone npx nemo test   the phone run",
    ].join("\n")
  );
}

export async function main(argv: string[], spawner: ISpawner): Promise<number> {
  const read = parseCheckOptions(argv);
  if (!read.ok) {
    console.error(`${read.error}\n\n${CHECK_USAGE}`);
    return BAD_INPUT_EXIT_CODE;
  }
  const options = read.options;
  const ai = options.ai ? checkAiSettings(process.env) : null;
  if (options.ai && ai === null) {
    console.warn(
      "--ai: no QA_AI_OPENAI_KEY or QA_AI_ANTHROPIC_KEY is set, so no AI questions are asked."
    );
  }

  const context: ICheckReportContext = {
    version: packageVersion(),
    url: options.url,
    devices: options.devices,
    phoneDevice: options.phoneDevice,
    reportUrl: options.reportUrl,
  };

  let site: ICheckSite;
  try {
    console.log(`Finding the pages of ${options.url} …`);
    site = await discoverSite(options.url, options.pages);
  } catch (error) {
    if (error instanceof StartPageError) {
      console.error(error.message);
      const failed = failedCheckReport(context, error.message);
      writeOutputs(options, failed);
      if (options.report !== null) {
        await writeHtmlReport(options.report, failed, []);
      }
      return BAD_INPUT_EXIT_CODE;
    }
    throw error;
  }

  const files = checkProjectFiles({
    site,
    devices: options.devices,
    phoneDevice: options.phoneDevice,
    ai,
  });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-check-"));
  writeFiles(root, files);

  const results: ICheckResult[] = [];
  for (const device of options.devices) {
    results.push(...(await runDevice(root, site, device, options, spawner)));
  }

  // The reports stay in the folder the check ran in; the project goes unless --keep.
  const reportFolder = path.resolve(CHECK_REPORT_FOLDER);
  fs.rmSync(reportFolder, { recursive: true, force: true });
  const madeReports = path.join(root, CHECK_REPORT_FOLDER);
  if (fs.existsSync(madeReports)) {
    fs.cpSync(madeReports, reportFolder, { recursive: true });
  }
  const reportDirectories = options.devices
    .map((device) => path.join(reportFolder, device))
    .filter((folder) => fs.existsSync(folder));
  const relative = (folder: string): string =>
    path.relative(process.cwd(), folder) || ".";
  const report = checkReport(
    context,
    site,
    results,
    reportDirectories.map(relative)
  );
  writeOutputs(options, report);
  console.log(
    formatSummary(
      site,
      results,
      reportDirectories.map(
        (folder) => `npx nemo-qa report --dir ${relative(folder)}`
      )
    ).join("\n")
  );
  if (options.report !== null) {
    await writeHtmlReport(options.report, report, results);
  }

  if (options.save !== null) {
    const folder = path.resolve(options.save);
    printSaved(folder, writeGeneratedProject(folder, files, packageVersion()));
  }
  if (options.keep) {
    console.log(`\nThe generated project: ${root}`);
  } else {
    fs.rmSync(root, { recursive: true, force: true });
  }

  const problems = results.filter((result) => result.outcome !== "passed");
  if (options.open) {
    // The report of the first device with a problem, else the first one.
    const device = problems[0]?.device ?? options.devices[0] ?? FIRST_DEVICE;
    const folder = path.join(reportFolder, device);
    if (fs.existsSync(folder)) {
      await spawner({
        program: process.execPath,
        args: [playwrightCli(), "show-report", folder],
        cwd: process.cwd(),
        env: process.env,
      });
    }
  }
  return problems.length === 0 ? 0 : PROBLEMS_EXIT_CODE;
}
