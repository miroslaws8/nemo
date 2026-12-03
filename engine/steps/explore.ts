import { z } from "zod";
import { createExploreActor } from "../ai/explore/act";
import { confirmFinding } from "../ai/explore/confirm";
import { EXPLORE_NOTE } from "../ai/explore/note";
import { judgeFindings } from "../ai/explore/verdict";
import { exploreWalk } from "../ai/explore/walk";
import { captureViewport, markRegions, settlePage } from "../ai/evidence";
import { firstHitSince } from "../error-monitor";
import type {
  IAiRunContext,
  IEnvironment,
  IEvidence,
  IExploreNote,
  IExploreSettings,
  IJudgedFinding,
  IModelClient,
  IModelReply,
  IModelRequest,
  IRunContext,
} from "../types";
import { defineStep } from "./define-step";

// An AI walk that hunts for bugs from where the test is (docs/guide.md → Exploring): functional,
// visual, text and data problems, against ai.explore's checklist and this step's focus. A
// critical finding the explorer is sure of and a second look confirms fails the step; every other
// finding is a warning on the test (ai review). Writes are off on every environment. Where
// exploring is off (`explore: false`, AI off, no ai.explore), the step passes with an "off" note.

// A UI error this soon after a request the explorer's guard blocked is the app reacting to the
// block, not a bug.
const BLOCKED_REQUEST_ECHO_MS = 3000;
// The second looks at critical findings, after the walk: time on top of the walk's cap.
const JUDGING_ALLOWANCE_MS = 180_000;
// Why a walk may end that says nothing is missing: the model finished, or used its actions.
const ACTION_LIMIT = /^reached \d+ tool calls without finishing$/;

const regexSource = z.string().refine((source) => {
  try {
    new RegExp(source);
    return true;
  } catch {
    return false;
  }
}, "not a valid regular expression");

const argsSchema = z.union([
  z.string().min(5),
  z.strictObject({
    focus: z.string().min(5),
    fail_if: z.array(z.string().min(3)).optional(),
    accept: z.array(regexSource).optional(),
    stay_under: z.string().startsWith("/").optional(),
    max_actions: z.number().int().min(5).max(100).optional(),
  }),
]);

export interface IExploreOptions {
  focus: string;
  failIf: string[];
  accept: RegExp[];
  stayUnder: string | null;
  maxActions: number | null;
}

export function exploreOptionsOf(
  args: z.infer<typeof argsSchema>
): IExploreOptions {
  if (typeof args === "string") {
    return {
      focus: args,
      failIf: [],
      accept: [],
      stayUnder: null,
      maxActions: null,
    };
  }
  return {
    focus: args.focus,
    failIf: args.fail_if ?? [],
    accept: (args.accept ?? []).map((source) => new RegExp(source, "i")),
    stayUnder: args.stay_under ?? null,
    maxActions: args.max_actions ?? null,
  };
}

export interface IExploreSetup {
  settings: IExploreSettings;
  client: IModelClient;
  // The second look's model: the judge's escalation, else the explorer's own.
  confirmClient: IModelClient;
}

/** What the step explores with, or why it is off here. */
export function exploreSetup(
  environment: Pick<IEnvironment, "explores">,
  ai: IAiRunContext | null
): IExploreSetup | string {
  if (!environment.explores) {
    return "exploring is off on this environment (explore: false)";
  }
  if (ai === null) {
    return "AI is off for this run";
  }
  if (ai.settings.explore === null || ai.explore === null) {
    return "no ai.explore section in e2e.config.yaml";
  }
  return {
    settings: ai.settings.explore,
    client: ai.explore,
    confirmClient: ai.escalation ?? ai.explore,
  };
}

export function criticalsMessage(criticals: IJudgedFinding[]): string {
  const count = criticals.length;
  return [
    `explore found ${count} critical problem${count === 1 ? "" : "s"}:`,
    ...criticals.map(
      ({ finding }) => `- ${finding.input.title} (${finding.url})`
    ),
  ].join("\n");
}

/** The `ai review` line for a walk that stopped early, or null when nothing is missing. */
export function partialWalkReview(
  stoppedBecause: string | null
): string | null {
  return stoppedBecause === null || ACTION_LIMIT.test(stoppedBecause)
    ? null
    : `explored partly: ${stoppedBecause}`;
}

/** The test's timeout with the walk and the judging added; a test without one keeps none. */
export function extendedTimeout(
  currentMs: number,
  walkMs: number,
  judgingMs: number
): number {
  return currentMs === 0 ? 0 : currentMs + walkMs + judgingMs;
}

/** The model, refusing new calls once the time is up and never waiting past it. */
function withDeadline(client: IModelClient, deadlineAt: number): IModelClient {
  return {
    role: client.role,
    model: client.model,
    complete: async (request: IModelRequest): Promise<IModelReply> => {
      const left = deadlineAt - Date.now();
      if (left <= 0) {
        throw new Error("reached the explore time cap");
      }
      return client.complete({
        ...request,
        timeoutMs: Math.min(request.timeoutMs, left),
      });
    },
  };
}

function annotate(context: IRunContext, type: string, text: string): void {
  context.testInfo.annotations.push({ type, description: text });
}

function note(context: IRunContext, value: IExploreNote): void {
  annotate(context, EXPLORE_NOTE, JSON.stringify(value));
}

async function explore(
  options: IExploreOptions,
  setup: IExploreSetup,
  context: IRunContext,
  number: number
): Promise<void> {
  const { settings } = setup;
  const { page, errorMonitor, testInfo } = context;
  // The walk's time and the judging on top of the test's own.
  testInfo.setTimeout(
    extendedTimeout(testInfo.timeout, settings.timeCapMs, JUDGING_ALLOWANCE_MS)
  );
  const startedAt = Date.now();
  const deadlineAt = startedAt + settings.timeCapMs;
  // The first 429 of the walk, by when it came; kept once seen (a goto clears the monitor's list).
  let limitedAt: number | null = null;
  let errorsAtAction = errorMonitor.errors().length;
  let last: IEvidence | null = null;

  const { act, watch } = await createExploreActor(
    context,
    settings,
    options.stayUnder,
    `explore-${number}`
  );
  let walk;
  try {
    walk = await exploreWalk({
      client: withDeadline(setup.client, deadlineAt),
      settings,
      focus: options.focus,
      failIf: options.failIf,
      observe: async () => {
        await settlePage(page);
        last = await captureViewport(page);
        return last;
      },
      act: async (step) => {
        errorsAtAction = errorMonitor.errors().length;
        return act(step);
      },
      rateLimitedSince: () => {
        limitedAt ??= firstHitSince(errorMonitor.rateLimitHits(), startedAt);
        return limitedAt;
      },
      networkErrorsSince: () => errorMonitor.errors().slice(errorsAtAction),
      now: Date.now,
      maxActions: options.maxActions ?? settings.maxActions,
      mark: async (regions) =>
        last === null
          ? (
              await captureViewport(page)
            ).png
          : markRegions(page, last, regions),
    });
  } finally {
    await watch.stop();
  }
  errorMonitor.excuseUiErrorsAfter(watch.blockedAt(), BLOCKED_REQUEST_ECHO_MS);

  if (
    walk.turns.length === 0 &&
    walk.findings.length === 0 &&
    walk.stoppedBecause !== null
  ) {
    note(context, {
      focus: options.focus,
      outcome: "not_explored",
      reason: walk.stoppedBecause,
      covered: null,
      actions: 0,
      accepted: 0,
      stoppedBecause: walk.stoppedBecause,
      findings: [],
    });
    annotate(context, "ai review", `not explored: ${walk.stoppedBecause}`);
    return;
  }

  const verdict = await judgeFindings(
    walk.findings,
    options.accept,
    settings.minConfidence,
    (finding) =>
      confirmFinding(
        finding,
        setup.confirmClient,
        Math.max(1000, deadlineAt + JUDGING_ALLOWANCE_MS - Date.now())
      )
  );
  const findings = [];
  for (const [index, judged] of verdict.judged.entries()) {
    const attachment = `explore-${number}-${index + 1}`;
    await testInfo.attach(attachment, {
      body: judged.finding.markedPng,
      contentType: "image/png",
    });
    findings.push({
      category: judged.finding.input.category,
      outcome: judged.outcome,
      confidence: judged.finding.input.confidence,
      title: judged.finding.input.title,
      details: judged.finding.input.details,
      url: judged.finding.url,
      secondLook: judged.secondLook,
      attachment,
    });
  }
  note(context, {
    focus: options.focus,
    outcome: "explored",
    reason: null,
    covered: walk.covered,
    actions: walk.turns.length,
    accepted: verdict.accepted,
    stoppedBecause: walk.stoppedBecause,
    findings,
  });

  const partly = partialWalkReview(walk.stoppedBecause);
  if (partly !== null) {
    annotate(context, "ai review", `${partly} (${options.focus})`);
  }
  const others = verdict.judged.length - verdict.criticals.length;
  if (others > 0) {
    annotate(
      context,
      "ai review",
      `explore: ${others} finding${others === 1 ? "" : "s"} to look at (${
        options.focus
      })`
    );
  }
  if (verdict.criticals.length > 0) {
    throw new Error(criticalsMessage(verdict.criticals));
  }
}

export const exploreStep = defineStep({
  keyword: "explore",
  schema: argsSchema,
  // It clicks, and a walk is paid for once: never run again after a rate limit.
  observesOnly: false,
  neverReplay: true,
  describe: (args) => `explore: ${exploreOptionsOf(args).focus}`,
  run: async (args, context) => {
    const options = exploreOptionsOf(args);
    context.exploreCount += 1;
    const setup = exploreSetup(context.environment, context.ai);
    if (typeof setup === "string") {
      note(context, {
        focus: options.focus,
        outcome: "off",
        reason: setup,
        covered: null,
        actions: 0,
        accepted: 0,
        stoppedBecause: null,
        findings: [],
      });
      return;
    }
    await explore(options, setup, context, context.exploreCount);
  },
});
