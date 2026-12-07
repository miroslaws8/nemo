import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentCommand, agentHtml } from "../agent-cmd/html";
import {
  hermesAlternatives,
  MACHINE_PROBES,
  resolveHermes,
} from "../agent-cmd/hermes";
import { shortPaths } from "../agent-cmd/display";
import { chooseAgentModel } from "../agent-cmd/models";
import {
  crystallizedNoteOf,
  placeCrystallized,
} from "../agent-cmd/crystallize";
import { AGENT_USAGE, parseAgentOptions } from "../agent-cmd/options";
import {
  AGENT_EXIT_CODES,
  agentOutcome,
  blankOutcome,
  mapOutcomeText,
  readAgentTest,
} from "../agent-cmd/outcome";
import { AGENT_PROFILE, agentProjectFiles } from "../agent-cmd/project";
import {
  AgentProgress,
  agentStepDir,
  agentStepsOf,
  stepChecks,
  streamLines,
} from "../agent-cmd/steps";
import { formatAgentSummary } from "../agent-cmd/summary";
import { CHECK_ENVIRONMENT } from "../check/project";
import { writeOutputFile } from "../check/report";
import { compressScreenshots } from "../check/screenshots";
import { installHermes } from "../ci/install-hermes";
import { playwrightTest } from "../cli/playwright";
import { messageOf } from "../hermes/text.mts";
import {
  endAllTrackedHermes,
  endTrackedHermes,
  HERMES_TRACKING_VARIABLE,
  makeTrackingFolder,
  spentInTracked,
  watchTracking,
} from "../hermes/tracked";
import { writeGeneratedProject } from "../init/project";
import { packageVersion } from "../package-info";
import type {
  IAgentCmdOptions,
  IAgentModelChoice,
  IAgentOutcome,
  IAgentRun,
  IAgentScreenshot,
  IHermesProbes,
  IInitResult,
  IProcessCommand,
  IRunIo,
  ISpawner,
} from "../types";

// nemo agent <url> "<task>": the AI agent (Hermes) on any site in one command. It writes a nemo
// project with one test (goto, then an inline `agent` step, read_only) into a temporary folder and
// runs it through the engine like `nemo test`, quietly, printing a line per step the agent takes.
// Hermes is QA_HERMES, the image's, one on the PATH or nemo's cache (installed there when there is
// none). The key reaches Hermes the agent step's way: its .hermes/.env, for the chat's length.
// Exit codes: 0 PASS, 1 FAIL, 2 bad input, no key, no Hermes or the start page fails, 3 the agent
// did not run, did not finish, was not sure or went over the budget.

const BAD_INPUT_EXIT_CODE = 2;

/** Where the agent's screenshots land in the folder nemo agent runs in (replaced each run). */
export const AGENT_REPORT_FOLDER = "nemo-agent-report";

/**
 * The environment of the agent's Playwright run: the caller's, without what would point it at
 * another project, environment, run or console (E2E_*, NEMO_ROOT, QA_SITE_*, QA_AI_PROXY_*) and
 * without the provider's own key variable; with the key under the QA_* variable the generated
 * config names, the run's profile, Hermes (QA_HERMES) and quiet (E2E_QUIET).
 */
export function agentRunEnvironment(
  env: NodeJS.ProcessEnv,
  choice: IAgentModelChoice,
  hermes: string
): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(
    ([key]) =>
      !key.startsWith("E2E_") &&
      !key.startsWith("QA_SITE_") &&
      !key.startsWith("QA_AI_PROXY_") &&
      key !== "NEMO_ROOT" &&
      key !== choice.provider.alias
  );
  return {
    ...Object.fromEntries(kept),
    [choice.provider.variable]: choice.key,
    QA_HERMES: hermes,
    E2E_ENV: CHECK_ENVIRONMENT,
    E2E_PROFILE: AGENT_PROFILE,
    E2E_QUIET: "1",
  };
}

/** The agent's Playwright run: the engine's `playwright test` in the generated project. */
export function agentRunCommand(
  root: string,
  env: NodeJS.ProcessEnv
): IProcessCommand {
  return { ...playwrightTest([], root, env), stdin: "ignore" };
}

/** The device in words: "a phone (Pixel 7)" or "desktop". */
export function deviceWords(device: string | null): string {
  return device === null ? "desktop" : `a phone (${device})`;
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

// The screenshots moved out of the temporary project into ./nemo-agent-report (replaced each
// run); a folder that cannot be written (a read-only cwd) is said, and the run goes on.
function keepScreenshots(
  shots: IAgentScreenshot[],
  io: IRunIo
): IAgentScreenshot[] {
  const folder = path.resolve(io.cwd, AGENT_REPORT_FOLDER);
  try {
    fs.rmSync(folder, { recursive: true, force: true });
    if (shots.length === 0) {
      return [];
    }
    fs.mkdirSync(folder, { recursive: true });
    return shots.flatMap((shot) => {
      if (!fs.existsSync(shot.file)) {
        return [];
      }
      const kept = path.join(folder, shot.name);
      fs.copyFileSync(shot.file, kept);
      return [{ name: shot.name, file: kept }];
    });
  } catch (error) {
    io.warn(`Could not keep the screenshots in ${folder}: ${messageOf(error)}`);
    return [];
  }
}

function relative(file: string, cwd: string = process.cwd()): string {
  return path.relative(cwd, file) || ".";
}

async function writeHtmlReport(
  file: string,
  options: IAgentCmdOptions,
  outcome: IAgentOutcome,
  root: string,
  display: (text: string) => string
): Promise<void> {
  const stepDir = agentStepDir(root);
  const steps =
    stepDir === null
      ? []
      : agentStepsOf(streamLines(stepDir), stepChecks(stepDir), display);
  const startUrl = new URL(options.path, options.baseUrl).toString();
  const html = agentHtml({
    outcome,
    task: options.task,
    url: startUrl,
    device: deviceWords(options.device),
    checkedAt: `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`,
    version: packageVersion(),
    steps,
    screenshots: await compressScreenshots(
      new Map(outcome.screenshots.map((shot) => [shot.name, shot.file]))
    ),
    command: agentCommand(startUrl, options.task),
  });
  writeOutputFile(file, html);
}

function printSaved(
  folder: string,
  result: IInitResult,
  choice: IAgentModelChoice,
  hermes: string
): void {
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
      `  cd ${relative(folder)} && npm install`,
      `  add ${choice.provider.variable}=… to .env      the model's key`,
      `  QA_HERMES=${hermes} npx nemo test`,
    ].join("\n")
  );
}

// Hermes's binary, installed into nemo's cache when there is none (its lines as warnings, as they
// come; cancelled with the run); else why it is unavailable.
async function hermesBinary(
  env: NodeJS.ProcessEnv,
  probes: IHermesProbes,
  options: IAgentCmdOptions,
  choice: IAgentModelChoice,
  io: IRunIo
): Promise<{ binary: string } | { error: string }> {
  const alternatives = (): string =>
    hermesAlternatives({
      version: packageVersion(),
      keyVariable: choice.provider.alias,
      url: options.url,
      task: options.task,
    });
  const resolved = resolveHermes(env, probes);
  if (resolved.kind === "found") {
    return { binary: resolved.binary };
  }
  if (resolved.kind === "unavailable") {
    return { error: `${resolved.reason}.\n${alternatives()}` };
  }
  io.warn(
    `Hermes Agent is not installed: installing it once into ${resolved.home} (it needs git, curl and Python 3.11+, and takes about two minutes; its progress follows)…`
  );
  try {
    return {
      binary: await installHermes(env, {
        onLine: (line) => io.warn(line),
        signal: io.signal,
      }),
    };
  } catch (error) {
    return { error: `${messageOf(error)}.\n${alternatives()}` };
  }
}

function notStarted(error: string): IAgentRun {
  return {
    exitCode: BAD_INPUT_EXIT_CODE,
    outcome: null,
    error,
    reportFile: null,
    files: {},
    hermes: null,
    choice: null,
    keptProject: null,
    crystallized: null,
    spentUsd: 0,
  };
}

/**
 * One run of the agent with `options` (the CLI's, or nemo mcp's): the model and Hermes, the
 * generated project's run, its outcome with the key blanked out, the screenshots and the report,
 * written into io.cwd. --save and --keep's message stay the CLI's (main).
 */
export async function runAgent(
  options: IAgentCmdOptions,
  io: IRunIo,
  env: NodeJS.ProcessEnv = process.env,
  probes: IHermesProbes = MACHINE_PROBES
): Promise<IAgentRun> {
  const choice = chooseAgentModel(env, options.model);
  if (typeof choice === "string") {
    return notStarted(choice);
  }
  const hermes = await hermesBinary(env, probes, options, choice, io);
  if ("error" in hermes) {
    return notStarted(hermes.error);
  }

  const files = agentProjectFiles({
    options,
    provider: choice.provider,
    model: choice.model,
    usdPerMillion: choice.usdPerMillion,
  });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-agent-"));
  // Where the run's agent step lists its Hermes: what it spent is known even when the run is
  // stopped, and a Hermes it leaves running is ended here (engine/hermes/tracked.ts).
  const tracking = makeTrackingFolder(root);
  const forgetTracking = watchTracking(tracking);
  try {
    writeFiles(root, files);
    io.log(
      `nemo agent: ${new URL(
        options.path,
        options.baseUrl
      ).toString()} on ${deviceWords(options.device)}, ${
        choice.model
      }, at most $${options.budgetUsd.toFixed(2)}`
    );
    io.log("Opening the page and starting the agent…");
    // The temporary project's and the home's paths, short in everything it shows.
    const display = (text: string): string =>
      shortPaths(text, { project: root, home: os.homedir() });
    const progress = new AgentProgress(
      root,
      (line) => io.log(line),
      display,
      process.stdout.isTTY === true
    );
    progress.start();
    try {
      await io.spawner(
        agentRunCommand(root, {
          ...agentRunEnvironment(env, choice, hermes.binary),
          [HERMES_TRACKING_VARIABLE]: tracking,
        })
      );
    } finally {
      progress.stop();
      endTrackedHermes([tracking]);
    }
    const hermesSpent = spentInTracked(tracking);
    if (io.signal?.aborted === true) {
      return {
        ...notStarted("nemo agent was cancelled"),
        exitCode: AGENT_EXIT_CODES.review,
        spentUsd: hermesSpent,
      };
    }

    const test = readAgentTest(
      readJson(path.join(root, "reports", "results.json"))
    );
    const crystallizedNote = options.crystallize
      ? crystallizedNoteOf(test?.annotations ?? [])
      : null;
    const outcome = mapOutcomeText(
      blankOutcome(agentOutcome(test, options.budgetUsd), [choice.key]),
      display
    );
    const kept = {
      ...outcome,
      // What crystallizing spent (its verification's ai_check steps) is the run's spend too.
      spendUsd:
        outcome.spendUsd === null || crystallizedNote === null
          ? outcome.spendUsd
          : outcome.spendUsd + crystallizedNote.spendUsd,
      screenshots: keepScreenshots(outcome.screenshots, io),
    };
    const reportFile =
      options.report === null ? null : path.resolve(io.cwd, options.report);
    if (reportFile !== null) {
      await writeHtmlReport(reportFile, options, kept, root, display);
    }
    io.log(
      formatAgentSummary(kept, {
        screenshots: kept.screenshots.map((shot) =>
          relative(shot.file, io.cwd)
        ),
        report: reportFile === null ? null : relative(reportFile, io.cwd),
      }).join("\n")
    );
    const crystallized = options.crystallize
      ? placeCrystallized(crystallizedNote, options, io.cwd, env, (file) =>
          relative(file, io.cwd)
        )
      : null;
    if (crystallized !== null) {
      io.log(crystallized.summary);
    }
    return {
      exitCode: AGENT_EXIT_CODES[kept.verdict],
      outcome: kept,
      error: null,
      reportFile,
      // What --save keeps runs the agent again, not the crystallization again.
      files: options.crystallize
        ? agentProjectFiles({
            options: { ...options, crystallize: false },
            provider: choice.provider,
            model: choice.model,
            usdPerMillion: choice.usdPerMillion,
          })
        : files,
      hermes: hermes.binary,
      choice,
      keptProject: options.keep ? root : null,
      crystallized,
      spentUsd: Math.max(kept.spendUsd ?? 0, hermesSpent),
    };
  } finally {
    forgetTracking();
    if (!options.keep) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
}

export async function main(
  argv: string[],
  spawner: ISpawner,
  env: NodeJS.ProcessEnv = process.env,
  probes: IHermesProbes = MACHINE_PROBES
): Promise<number> {
  const read = parseAgentOptions(argv);
  if (!read.ok) {
    console.error(`${read.error}\n\n${AGENT_USAGE}`);
    return BAD_INPUT_EXIT_CODE;
  }
  const options = read.options;
  // Ctrl-C reaches Playwright too, which stops the agent; this process then tidies up (a Hermes
  // still running is ended once Playwright is). Told to end (SIGTERM), it ends the agent's Hermes
  // first: nothing else of the run would.
  const ignoreInterrupt = (): void => undefined;
  const terminate = (): void => {
    endAllTrackedHermes();
    process.exit(143);
  };
  process.on("SIGINT", ignoreInterrupt);
  process.once("SIGTERM", terminate);
  let run: IAgentRun;
  try {
    run = await runAgent(
      options,
      {
        log: (line) => console.log(line),
        warn: (line) => console.error(line),
        spawner,
        cwd: process.cwd(),
        signal: null,
      },
      env,
      probes
    );
  } finally {
    process.off("SIGINT", ignoreInterrupt);
    process.off("SIGTERM", terminate);
  }
  if (run.error !== null) {
    console.error(run.error);
    return run.exitCode;
  }
  if (options.save !== null && run.choice !== null && run.hermes !== null) {
    const folder = path.resolve(options.save);
    printSaved(
      folder,
      writeGeneratedProject(folder, run.files, packageVersion()),
      run.choice,
      run.hermes
    );
  }
  if (run.keptProject !== null) {
    console.log(`\nThe generated project: ${run.keptProject}`);
  }
  return run.exitCode;
}
