import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { compressScreenshots } from "../check/screenshots";
import {
  endTrackedHermes,
  HERMES_TRACKING_VARIABLE,
  makeTrackingFolder,
  watchTracking,
} from "../hermes/tracked";
import { runSummarySchema } from "../reporters/run-summary";
import { runAgent } from "../scripts/agent";
import { runCheck } from "../scripts/check";
import type {
  IMcpCallContext,
  IMcpRunContext,
  IMcpRunners,
  IProcessCommand,
  IRunIo,
} from "../types";
import { runTargetSchema, testListSchema } from "./project";
import { pipedSpawner, runPiped } from "./spawn";

// What nemo mcp's tools run on this machine: nemo check's and nemo agent's own code in this
// process (their Playwright and Hermes in child processes, piped, stopped on cancel), and the
// project's commands in a process per call: `nemo test`, and the project worker (list, validate,
// target), which read the project afresh each time.

// The engine's own files, from the source (tsx) or the package (dist/*.js) alike.
const EXTENSION = path.extname(__filename);
const ENGINE_DIRECTORY = path.join(__dirname, "..");
const CLI = path.join(ENGINE_DIRECTORY, `cli${EXTENSION}`);
const WORKER = path.join(__dirname, `project-worker${EXTENSION}`);
// The last lines of a run's output kept for an answer that has no summary.
const TAIL_LINES = 30;

const validationSchema = z.strictObject({
  lines: z.array(z.string()),
  problems: z.array(z.string()),
});

const workerAnswerSchema = z.union([
  z.strictObject({ ok: z.literal(true), result: z.unknown() }),
  z.strictObject({ ok: z.literal(false), error: z.string() }),
]);

function toStderr(line: string): void {
  process.stderr.write(`${line}\n`);
}

/** The environment of a project's process: the server's, without another project's or run's. */
export function projectEnvironment(
  env: NodeJS.ProcessEnv,
  root: string
): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(
    ([key]) => !key.startsWith("E2E_") && key !== "NEMO_ROOT"
  );
  return { ...Object.fromEntries(kept), NEMO_ROOT: root };
}

// `node <script> …` the way this process runs (tsx's loader, from the source), in the project.
function nodeCommand(
  script: string,
  args: readonly string[],
  root: string,
  env: NodeJS.ProcessEnv
): IProcessCommand {
  return {
    program: process.execPath,
    args: [...process.execArgv, script, ...args],
    cwd: root,
    env,
    stdin: "ignore",
  };
}

// One worker command's answer, checked; its own error thrown in its words.
async function askWorker<T>(
  schema: z.ZodType<T>,
  args: readonly string[],
  root: string,
  env: NodeJS.ProcessEnv,
  context: IMcpCallContext
): Promise<T> {
  const run = await runPiped(
    nodeCommand(WORKER, args, root, projectEnvironment(env, root)),
    context.signal,
    toStderr
  );
  context.signal.throwIfAborted();
  const last = run.stdout.trim().split("\n").pop() ?? "";
  let answer: z.infer<typeof workerAnswerSchema>;
  try {
    answer = workerAnswerSchema.parse(JSON.parse(last));
  } catch {
    throw new Error(
      `could not read the project in ${root} (exit code ${run.code})`
    );
  }
  if (!answer.ok) {
    throw new Error(answer.error);
  }
  return schema.parse(answer.result);
}

function runIo(context: IMcpRunContext): IRunIo {
  return {
    log: context.progress,
    warn: context.progress,
    spawner: pipedSpawner(context.signal, toStderr),
    cwd: context.outputDir,
    signal: context.signal,
  };
}

/** The runners of this machine, with the server's environment. */
export function machineRunners(env: NodeJS.ProcessEnv): IMcpRunners {
  return {
    check: (options, context) => runCheck(options, runIo(context)),
    agent: (options, context) => runAgent(options, runIo(context), env),
    target: (root, environment, profile, context) =>
      askWorker(
        runTargetSchema,
        ["target", environment ?? "", profile ?? ""],
        root,
        env,
        context
      ),
    listTests: (root, context) =>
      askWorker(testListSchema, ["list"], root, env, context),
    validate: (root, context) =>
      askWorker(validationSchema, ["validate"], root, env, context),
    test: async (input, context) => {
      const summaryFile = path.join(context.outputDir, "summary.json");
      const tail: string[] = [];
      // Its agent steps' Hermes: ended with the run, or with the server.
      const tracking = makeTrackingFolder(context.outputDir);
      const forgetTracking = watchTracking(tracking);
      let run: Awaited<ReturnType<typeof runPiped>>;
      try {
        run = await runPiped(
          nodeCommand(
            CLI,
            ["test", ...(input.grep === null ? [] : [`--grep=${input.grep}`])],
            input.root,
            {
              ...projectEnvironment(env, input.root),
              E2E_ENV: input.environment,
              E2E_PROFILE: input.profile,
              E2E_SUMMARY_JSON: summaryFile,
              [HERMES_TRACKING_VARIABLE]: tracking,
            }
          ),
          context.signal,
          (line) => {
            toStderr(line);
            if (line.trim() === "") {
              return;
            }
            tail.push(line);
            if (tail.length > TAIL_LINES) {
              tail.shift();
            }
            context.progress(line.trim());
          }
        );
      } finally {
        endTrackedHermes([tracking]);
        forgetTracking();
      }
      context.signal.throwIfAborted();
      let summary = null;
      try {
        summary = runSummarySchema.parse(
          JSON.parse(fs.readFileSync(summaryFile, "utf8"))
        );
      } catch {
        summary = null;
      }
      const html = path.join(input.root, "reports", "html", "index.html");
      return {
        exitCode: run.code,
        summary,
        htmlReport: fs.existsSync(html) ? html : null,
        outputTail: tail.join("\n"),
      };
    },
    images: (files) => compressScreenshots(files),
  };
}
