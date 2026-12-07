import fs from "node:fs";
import path from "node:path";
import type { BrowserContext, TestInfo } from "@playwright/test";
import { z } from "zod";
import { withWritesBlocked } from "../ai/author/page-guards";
import { DEFAULT_AUTHOR_IGNORE_WRITES } from "../ai/settings-schema";
import {
  agentSkillProblem,
  findAgentSkill,
  unavailableSkill,
} from "../agent-skills";
import { attachedTargetProblem, strayPages } from "../agent-browser";
import { startCapture } from "../crystallize/capture";
import {
  crystallizeSafetyRefusal,
  notCrystallized,
  sendsRefusal,
} from "../crystallize/annotate";
import { prepareCrystal } from "../crystallize/prepare";
import { loadE2eConfig } from "../config";
import {
  DEFAULT_INLINE_FAIL_IF,
  INLINE_AGENT_FIELDS,
  INLINE_ONLY_KEYS,
  inlineAgentIssues,
  inlineAgentOf,
  inlineReviews,
  inlineSkill,
  inlineTitle,
} from "../inline-agent";
import { AGENT_NOTE, agentNoteSchema } from "../hermes/agent-note";
import {
  AGENT_STEP_GRACE_MS,
  agentStepDir,
  agentStepModel,
  hermesExecutable,
  runHermesInStep,
} from "../hermes/step";
import { messageOf } from "../hermes/text.mts";
import { HERMES_TRACKING_VARIABLE } from "../hermes/tracked";
import { packagePath } from "../paths";
import { runPaths } from "../run-dir";
import { runId } from "../run-info";
import {
  parseSkillSource,
  renderSkill,
  SKILL_TEMPLATE_PATH,
  skillsDirectory,
} from "../skills";
import type {
  IAgentCapture,
  IAgentNote,
  IAgentStepResult,
  IAiRunContext,
  IFoundSkill,
  IGuardedRun,
  IInlineAgent,
  IRunContext,
  ISkillFile,
} from "../types";
import { defineStep } from "./define-step";

// Hands the test's page to Hermes (docs/guide.md → Agent steps): it runs a skill of the repo
// (hermes/skills) or of the console's store, or the agent's part written in the step itself
// (engine/inline-agent.ts), in the test's own browser, attached over CDP, signed
// in as the test is. RESULT: FAIL (or a Hermes that does not finish) fails the step; its verdicts,
// report and screenshots go on the step's row (the `agent` note). Where AI is off, there is no
// ai.agent, the budget is spent or the model cannot be used, the step passes with a `not_run`
// note and marks the test for review — never a silent pass. A read_only skill runs with every
// write of the test's context aborted on the network (the engine's guard, not only the prompt).

const skillNameSchema = z
  .string()
  .regex(
    /^[a-z0-9][a-z0-9-]*$/,
    "a skill's folder name, e.g. qa-landing-mobile"
  );

// One object for both forms (a skill by name, or the agent's part written here): inside a union,
// two objects would answer a mistake with a bare "Invalid input".
const objectArgsSchema = z
  .strictObject({
    skill: skillNameSchema
      .optional()
      .describe(
        "A skill's name (hermes/skills or the console's store); or write the agent's part with `do`."
      ),
    arguments: z
      .string()
      .optional()
      .describe("What the agent is handed after the environment."),
    crystallize: z
      .boolean()
      .optional()
      .describe(
        "Once the agent passes, turn what it did and verified into a plain YAML test, kept only if a run of its own passes: a proposal next to this test (<file>.<test>.crystallized.yaml), never over a file there."
      ),
    ...INLINE_AGENT_FIELDS,
  })
  .superRefine((args, context) => {
    if ((args.skill === undefined) === (args.do === undefined)) {
      context.addIssue({
        code: "custom",
        message:
          "name a skill (`skill`) or write the agent's part (`do`): one of them",
      });
      return;
    }
    if (args.skill !== undefined) {
      for (const key of INLINE_ONLY_KEYS) {
        if (args[key] !== undefined) {
          context.addIssue({
            code: "custom",
            message: `${key} is for an agent step written in the test (do); skill ${args.skill} has its own`,
            path: [key],
          });
        }
      }
      return;
    }
    for (const issue of inlineAgentIssues(args)) {
      context.addIssue({ code: "custom", ...issue });
    }
  });

const argsSchema = z.union([skillNameSchema, objectArgsSchema]);

type IAgentArgs = z.infer<typeof argsSchema>;

// What the time a step may take adds to its test's timeout, beyond the cap and the grace: the
// skill's rendering, the attachments and the last Hermes commands.
const TIMEOUT_MARGIN_MS = 30_000;
// A UI error this soon after a write the guard blocked is the app reacting to the block, not a bug.
const BLOCKED_REQUEST_ECHO_MS = 3000;
// Telemetry a page sends by itself: aborted too, silently (not a write of the agent's).
const TELEMETRY = DEFAULT_AUTHOR_IGNORE_WRITES.map(
  (source) => new RegExp(source, "i")
);

type IWriteGuard = <T>(
  context: IRunContext,
  work: () => Promise<T>
) => Promise<IGuardedRun<T>>;

// The app's origins: its site and its API.
function appOriginsOf(context: IRunContext): string[] {
  const { baseUrl, apiUrl } = context.environment;
  return [
    new URL(baseUrl).origin,
    ...(apiUrl === null ? [] : [new URL(apiUrl).origin]),
  ];
}

async function unguarded<T>(
  _context: IRunContext,
  work: () => Promise<T>
): Promise<IGuardedRun<T>> {
  return { value: await work(), writes: [], elsewhere: [], blockedAt: [] };
}

// The read_only guard on a context of the test's browser: a crystallized test's verification runs
// under the guard its agent ran under (only a read_only agent is crystallized), and anything it
// sends keeps nothing (crystallization adds no writes).
function contextGuard(
  context: IRunContext
): <T>(
  scope: BrowserContext,
  work: () => Promise<T>
) => Promise<IGuardedRun<T>> {
  return (scope, work) =>
    withWritesBlocked(scope, appOriginsOf(context), TELEMETRY, work);
}

// What keeps a skill's writes in check in the engine, by its safety. read_only: every request of
// the test's context that is not a read is aborted while Hermes runs (its pages and any it opens
// there); records_activity: its prompt only (it must record the account's own activity);
// creates_data never runs in an agent step (refused before).
const WRITE_GUARDS: Record<ISkillFile["safety"], IWriteGuard> = {
  read_only: (context, work) =>
    withWritesBlocked(
      context.page.context(),
      appOriginsOf(context),
      TELEMETRY,
      work
    ),
  records_activity: unguarded,
  creates_data: unguarded,
};

const ENDING_OUTCOMES: Record<
  IAgentStepResult["ending"],
  IAgentNote["outcome"]
> = {
  passed: "passed",
  failed: "failed",
  // The test ended under it (its timeout, a Stop): the step did not pass.
  interrupted: "failed",
  timedout: "timedout",
};

// What an agent step runs: a skill by name, or the agent's part written in the test.
type IAgentTarget =
  | { kind: "named"; skill: string; arguments: string }
  | { kind: "inline"; agent: IInlineAgent; arguments: string };

function targetOf(args: IAgentArgs): IAgentTarget {
  if (typeof args === "string") {
    return { kind: "named", skill: args, arguments: "" };
  }
  const given = args.arguments?.trim() ?? "";
  const inline = inlineAgentOf(args);
  if (inline !== null) {
    return { kind: "inline", agent: inline, arguments: given };
  }
  if (args.skill === undefined) {
    throw new Error(
      "agent: name a skill (`skill`) or write the agent's part (`do`)"
    );
  }
  return { kind: "named", skill: args.skill, arguments: given };
}

/** The skill an `agent` step's arguments name; null when they name none (inline, or not an agent step's). */
export function agentSkillOf(args: unknown): string | null {
  const parsed = argsSchema.safeParse(args);
  if (!parsed.success) {
    return null;
  }
  const target = targetOf(parsed.data);
  return target.kind === "named" ? target.skill : null;
}

/** The agent's part an `agent` step writes in the test; null when it names a skill (or is not one). */
export function inlineAgentOfStep(args: unknown): IInlineAgent | null {
  const parsed = argsSchema.safeParse(args);
  if (!parsed.success) {
    return null;
  }
  const target = targetOf(parsed.data);
  return target.kind === "inline" ? target.agent : null;
}

// The run's tracking folder, when the process that started the run gave one
// (engine/hermes/tracked.ts): the step lists its Hermes there.
function trackingFolder(env: NodeJS.ProcessEnv): string | null {
  const folder = env[HERMES_TRACKING_VARIABLE]?.trim() ?? "";
  return folder !== "" && fs.existsSync(folder) ? folder : null;
}

/** Why the agent step does not run in this run (null: it runs). */
export function agentStepOff(
  environmentAi: boolean,
  ai: IAiRunContext | null,
  spentUsd: number
): string | null {
  if (!environmentAi || ai === null) {
    return "AI is off for this run";
  }
  if (ai.settings.agent === null) {
    return "no ai.agent section in e2e.config.yaml";
  }
  if (spentUsd >= ai.settings.budgetUsdPerRun) {
    return "the run's AI budget is spent";
  }
  return null;
}

function note(context: IRunContext, agentNote: IAgentNote): void {
  context.testInfo.annotations.push({
    type: AGENT_NOTE,
    description: JSON.stringify(agentNoteSchema.parse(agentNote)),
  });
}

function review(context: IRunContext, text: string): void {
  context.testInfo.annotations.push({ type: "ai review", description: text });
}

// Where the note says the skill came from. An inline one says repo (older consoles read only
// repo | store) and `inline`.
function originOf(skill: IFoundSkill): Pick<IAgentNote, "origin" | "inline"> {
  return skill.origin === "inline"
    ? { origin: "repo", inline: true }
    : { origin: skill.origin };
}

// The step passes, saying why Hermes did not run.
function notRun(
  context: IRunContext,
  skill: IFoundSkill,
  reason: string
): void {
  note(context, {
    skill: skill.name,
    ...originOf(skill),
    version: skill.version,
    outcome: "not_run",
    reason,
    report: null,
    checks: [],
    screenshots: [],
    model: null,
    usage: null,
  });
  review(context, `agent ${skill.name} did not run: ${reason}`);
}

// The skill's SKILL.md as Hermes reads it in a test's browser, what it may change and what fails it.
function attachedSkill(skill: IFoundSkill): {
  skillMd: string;
  safety: ISkillFile["safety"];
  failIf: string[];
} {
  const template = fs.readFileSync(SKILL_TEMPLATE_PATH, "utf8");
  const read = parseSkillSource(skill.name, skill.yaml, template);
  if (read.skill === null) {
    throw new Error(
      `agent: ${skill.name} is not a skill: ${
        read.problems[0]?.message ?? "it cannot be read"
      }`
    );
  }
  return {
    skillMd: renderSkill(skill.name, read.skill, template, "attached"),
    safety: read.skill.safety,
    failIf: read.skill.fail_if,
  };
}

/**
 * What the tabs Hermes left outside the test's context (a new_tab, a named session: signed out)
 * add to the test's review: null for none; a reading that fails is said, never passed over.
 */
export async function strayReview(
  read: () => Promise<string[]>
): Promise<string | null> {
  let strays: string[];
  try {
    strays = await read();
  } catch (error) {
    return `could not check for tabs the agent opened: ${messageOf(error)}`;
  }
  return strays.length === 0
    ? null
    : `the agent opened a tab of its own (signed out): ${strays.join(", ")}`;
}

async function noteStrays(context: IRunContext, port: number): Promise<void> {
  const text = await strayReview(() => strayPages(context.page, port));
  if (text !== null) {
    review(context, text);
  }
}

/** The review a read_only skill's blocked writes add (each named once); null for none. */
export function blockedWritesReview(
  skill: string,
  writes: string[]
): string | null {
  return writes.length === 0
    ? null
    : `agent ${skill} is read-only: the engine blocked what it tried to write: ${[
        ...new Set(writes),
      ].join(", ")}`;
}

/**
 * Attaches the step's screenshots, Hermes's stream and the SKILL.md it read: one that fails does
 * not stop the others, and is said. The screenshots' attachment names by their file names.
 */
export async function attachAgentFiles(
  attach: TestInfo["attach"],
  count: number,
  result: IAgentStepResult,
  skillMd: string
): Promise<{ shots: Map<string, string>; errors: string[] }> {
  const shots = new Map<string, string>();
  const errors: string[] = [];
  const tryAttach = async (
    name: string,
    options: Parameters<TestInfo["attach"]>[1]
  ): Promise<boolean> => {
    try {
      await attach(name, options);
      return true;
    } catch (error) {
      errors.push(`could not attach ${name}: ${messageOf(error)}`);
      return false;
    }
  };
  for (const file of result.screenshots) {
    const name = `agent-${count}-${path.basename(file)}`;
    if (await tryAttach(name, { path: file, contentType: "image/png" })) {
      shots.set(path.basename(file), name);
    }
  }
  if (fs.existsSync(result.streamFile)) {
    await tryAttach(`agent-${count}-stream.ndjson`, {
      path: result.streamFile,
      contentType: "application/x-ndjson",
    });
  }
  await tryAttach(`agent-${count}-SKILL.md`, {
    body: skillMd,
    contentType: "text/markdown",
  });
  return { shots, errors };
}

// The skill a target runs: a named one checked again here (its arguments may come from ${…}, a
// template), or the one built from the agent's part written in the test.
function skillOfTarget(target: IAgentTarget, testTitle: string): IFoundSkill {
  if (target.kind === "inline") {
    return inlineSkill(target.agent, testTitle);
  }
  const unavailable = unavailableSkill(target.skill);
  if (unavailable !== null) {
    throw new Error(`agent: ${unavailable}`);
  }
  const problem = agentSkillProblem(target.skill, findAgentSkill);
  const skill = findAgentSkill(target.skill);
  if (problem !== null || skill === null) {
    throw new Error(`agent: ${problem ?? `no skill ${target.skill}`}`);
  }
  return skill;
}

export const agentStep = defineStep({
  keyword: "agent",
  schema: argsSchema,
  // Hermes looks and clicks, and is paid for: never run again after a rate limit.
  createsData: false,
  observesOnly: false,
  neverReplay: true,
  describe: (args) => {
    const target = targetOf(args);
    return `agent: ${[
      target.kind === "named" ? target.skill : inlineTitle(target.agent),
      target.arguments,
    ]
      .filter((part) => part !== "")
      .join(" ")}`;
  },
  run: async (args, context) => {
    const target = targetOf(args);
    const skill = skillOfTarget(target, context.testInfo.title);
    context.agentStepCount += 1;
    const count = context.agentStepCount;
    const { environment, testInfo } = context;
    const crystallize = typeof args === "object" && args.crystallize === true;
    // The step passes without the agent: there is nothing to crystallize either.
    const skipped = (reason: string): void => {
      notRun(context, skill, reason);
      if (crystallize) {
        notCrystallized(testInfo, count, `the agent did not run: ${reason}`);
      }
    };

    const ai = context.ai;
    const off = agentStepOff(
      loadE2eConfig().environments[environment.name]?.ai !== false,
      ai,
      ai?.spend.total() ?? 0
    );
    const settings = ai?.settings.agent ?? null;
    if (off !== null || ai === null || settings === null) {
      skipped(off ?? "AI is off for this run");
      return;
    }
    const role = ai.settings.models[settings.model];
    if (role === undefined) {
      skipped(`no model "${settings.model}" in ai.models`);
      return;
    }
    const chosen = agentStepModel(settings.model, role, process.env);
    if (typeof chosen === "string") {
      skipped(chosen);
      return;
    }

    const port = context.cdpPort;
    if (port === null) {
      throw new Error(
        "the agent step has no attachable browser (the test lacks the @agent-step tag: engine/yaml.spec.ts)"
      );
    }
    const attachProblem = await attachedTargetProblem(context.page, port);
    if (attachProblem !== null) {
      throw new Error(attachProblem);
    }
    if (testInfo.timeout !== 0) {
      testInfo.setTimeout(
        testInfo.timeout +
          settings.timeCapMs +
          AGENT_STEP_GRACE_MS +
          TIMEOUT_MARGIN_MS
      );
    }

    const { skillMd, safety, failIf } = attachedSkill(skill);
    // Crystallizing: what the page sees the agent do, from its first event to its last; only a
    // read_only agent's.
    const safetyRefusal = crystallize ? crystallizeSafetyRefusal(safety) : null;
    let capture: IAgentCapture | null = null;
    let captureError: string | null = null;
    const startUrl = context.page.url();
    if (crystallize && safetyRefusal === null) {
      try {
        capture = await startCapture(context.page);
      } catch (error) {
        captureError = messageOf(error);
      }
    }
    let actions: Awaited<ReturnType<IAgentCapture["stop"]>> = [];
    let guarded: IGuardedRun<IAgentStepResult>;
    try {
      guarded = await WRITE_GUARDS[safety](context, () =>
        runHermesInStep(
          {
            hermes: hermesExecutable(process.env),
            dir: agentStepDir(
              runPaths().runDir,
              testInfo.testId,
              testInfo.retry,
              count
            ),
            skill,
            skillMd,
            query: [`/${skill.name}`, environment.name, target.arguments]
              .filter((part) => part !== "")
              .join(" "),
            model: chosen.model,
            key: chosen.key,
            // 127.0.0.1, as the browser's port was checked (engine/agent-browser.ts).
            cdpUrl: `http://127.0.0.1:${port}`,
            maxTurns: settings.maxTurns,
            timeCapMs: settings.timeCapMs,
            graceMs: AGENT_STEP_GRACE_MS,
            variables: {
              [`QA_${environment.envPrefix}_URL`]: environment.baseUrl,
              // What the titles of anything the skill creates start with (hermes/qa-shared.md).
              QA_DATA_PREFIX: `${
                loadE2eConfig().safety.data_prefix
              }${runId()} `,
            },
            skillsFolder: skillsDirectory(),
            sharedFolder: packagePath("hermes"),
            usdPerMillion: role.usdPerMillion,
            chatEnded: () => noteStrays(context, port),
            // What the run may still spend: Hermes is stopped once it has spent it.
            budgetUsd: Math.max(
              0,
              ai.settings.budgetUsdPerRun - ai.spend.total()
            ),
            tracking: trackingFolder(process.env),
          },
          context.hermesProcesses
        )
      );
    } finally {
      actions = capture === null ? [] : await capture.stop().catch(() => []);
    }
    const result = guarded.value;
    // What it spent counts whatever comes next.
    if (result.usage !== null) {
      ai.spend.add(result.usage.estimatedUsd, role.model);
    }
    context.errorMonitor.excuseUiErrorsAfter(
      guarded.blockedAt,
      BLOCKED_REQUEST_ECHO_MS
    );
    const blocked = blockedWritesReview(skill.name, guarded.writes);
    if (blocked !== null) {
      review(context, blocked);
    }

    const { shots, errors: attachErrors } = await attachAgentFiles(
      (name, attachment) => testInfo.attach(name, attachment),
      count,
      result,
      skillMd
    );
    note(context, {
      skill: skill.name,
      ...originOf(skill),
      version: skill.version,
      outcome: ENDING_OUTCOMES[result.ending],
      reason: result.errors[0] ?? null,
      report: result.report === "" ? null : result.report,
      checks: result.checks.map((check) => ({
        ...check,
        image: check.image === null ? null : shots.get(check.image) ?? null,
      })),
      screenshots: [...shots.values()],
      model: role.model,
      usage: result.usage,
    });
    if (crystallize) {
      // What the agent sent (blocked by the guard) a plain run of its test would send.
      const refusal =
        safetyRefusal ??
        (result.ending !== "passed"
          ? "the agent did not pass: a crystallized test guards what works"
          : null) ??
        (captureError === null
          ? null
          : `the page could not be watched: ${captureError}`) ??
        sendsRefusal(guarded);
      if (refusal !== null) {
        notCrystallized(testInfo, count, refusal);
      } else {
        // Verified and written at the test's end (yaml.spec.ts → crystallize/step.ts).
        await prepareCrystal(context, {
          actions,
          startUrl,
          evidence: {
            report: result.report === "" ? null : result.report,
            checks: result.checks,
            failIf:
              target.kind === "inline"
                ? [target.agent.fail_if ?? DEFAULT_INLINE_FAIL_IF].flat()
                : failIf,
            phone: environment.device !== null,
          },
          model: role.model,
          task:
            target.kind === "inline"
              ? [target.agent.do].flat().join("; ")
              : [skill.name, target.arguments]
                  .filter((part) => part !== "")
                  .join(" "),
          agentStep: count,
          guard: contextGuard(context),
        });
      }
    }
    if (result.ending !== "passed") {
      throw new Error(result.errors[0] ?? "the agent did not pass");
    }
    // What the agent found outside the step's FAIL cases: a warning, never a failure.
    if (target.kind === "inline") {
      for (const text of inlineReviews(result.report, result.checks)) {
        review(context, text);
      }
    }
    if (attachErrors.length > 0) {
      throw new Error(`agent: ${attachErrors.join("; ")}`);
    }
  },
});
