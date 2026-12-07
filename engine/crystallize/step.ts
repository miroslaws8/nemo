import fs from "node:fs";
import path from "node:path";
import { devices, test, type Browser, type TestInfo } from "@playwright/test";
import { stringify } from "yaml";
import { AI_CHECK_NOTE, aiCheckNoteSchema } from "../ai/check-note";
import { ErrorMonitor } from "../error-monitor";
import { messageOf } from "../hermes/text.mts";
import { parseTestSuite } from "../loader";
import { notifier } from "../notices";
import { packageVersion } from "../package-info";
import { DESKTOP_VIEWPORT } from "../recorder/session";
import { runPaths } from "../run-dir";
import { runSteps, runTestCase, TEST_FRAME } from "../runner";
import { assertNoErrors } from "../steps/assertions";
import type {
  ICrystalDraft,
  ICrystallizeInput,
  IQueuedCrystal,
  IRunContext,
  IVerifyRun,
} from "../types";
import { parseYamlText } from "../yaml-document";
import { note, notCrystallized } from "./annotate";
import {
  draftDocument,
  draftSteps,
  draftYaml,
  failedStepWhy,
  proposalPath,
} from "./draft";
import { STORED_LABEL, takeQueued, testFilePath } from "./prepare";
import { holdsSecret } from "./simplify";
import { verifyDraft } from "./verify";

// An agent step with `crystallize: true`, once its test's steps passed: the draft its step queued
// (prepare.ts: what the page saw the agent do, simplified, what it verified, grounded) run as a
// plain test in a fresh context of the same browser (same environment and device, the same write
// guard) until it passes, dropping a failing assertion at most twice. yaml.spec.ts calls it: it
// runs steps (engine/runner.ts), which the agent step cannot import. The proposal goes next to the test (or
// into the run's folder), never over it; the test's annotation `crystallized` says what came of it.
// Nothing here changes the step's outcome: a crystallization that fails is a note.

const ACTION_TIMEOUT_MS = 15_000;
const NAVIGATION_TIMEOUT_MS = 60_000;

// Where the proposal goes: the run's folder when there is one (the console), else next to the test.
function proposalFile(label: string, agentStep: number): string {
  const runDir = runPaths().runDir;
  if (runDir !== null) {
    const name = proposalPath(path.basename(label.replace(STORED_LABEL, "$1")));
    return path.join(runDir, "crystallized", `${agentStep}-${name}`);
  }
  return testFilePath(proposalPath(label));
}

// The ai_check notes a verification run added, in order: the first not judged pass, by its index
// among the draft's ai_check steps; null when every one passed.
function firstUnpassedCheck(
  added: { type: string; description?: string }[]
): { index: number; why: string } | null {
  const notes = added.filter((annotation) => annotation.type === AI_CHECK_NOTE);
  for (const [index, annotation] of notes.entries()) {
    let outcome = "unreadable";
    let reason: string | null = null;
    try {
      const parsed = aiCheckNoteSchema.safeParse(
        JSON.parse(annotation.description ?? "")
      );
      if (parsed.success) {
        outcome = parsed.data.outcome;
        reason = parsed.data.reason;
      }
    } catch {
      // Unreadable: not a pass.
    }
    if (outcome !== "pass") {
      return {
        index,
        why: `the judge said ${outcome}${reason === null ? "" : `: ${reason}`}`,
      };
    }
  }
  return null;
}

function plainMessage(error: unknown): string {
  return messageOf(error).replace(/\u001b\[[0-9;]*m/g, "");
}

function firstLine(error: unknown): string {
  return plainMessage(error).split("\n")[0].trim();
}

/**
 * One plain run of a draft in a fresh context of `browser`: the test's setups, each step, then the
 * error check, under the agent's write guard. Which assertion failed, if one did.
 */
async function runDraftOnce(
  draft: ICrystalDraft,
  round: number,
  context: IRunContext,
  browser: Browser,
  guard: ICrystallizeInput["guard"]
): Promise<IVerifyRun> {
  const { environment, testInfo } = context;
  const siteOrigin = new URL(environment.baseUrl).origin;
  const label = `crystallized draft (run ${round})`;
  const suite = parseTestSuite(
    label,
    parseYamlText(stringify(draftDocument(draft)), label),
    environment
  );
  const [testCase] = suite.cases;
  if (testCase === undefined) {
    return { passed: false, why: "the draft has no test", assertion: null };
  }
  const firstAssertion = draft.prelude.length + draft.actions.length;
  const steps = draftSteps(draft);
  const before = testInfo.annotations.length;
  const fresh = await browser.newContext({
    viewport: DESKTOP_VIEWPORT,
    ...(environment.device === null ? {} : devices[environment.device]),
    baseURL: environment.baseUrl,
    ...(environment.signsIn
      ? { storageState: environment.storageStatePath }
      : {}),
  });
  fresh.setDefaultTimeout(ACTION_TIMEOUT_MS);
  fresh.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
  try {
    const page = await fresh.newPage();
    const monitor = await ErrorMonitor.attach(
      page,
      siteOrigin,
      context.api.origin,
      notifier(testInfo)
    );
    const caseContext: IRunContext = {
      ...context,
      page,
      errorMonitor: monitor,
      stepLog: [],
      // Never an agent step here: it has no browser to attach to.
      cdpPort: null,
    };
    const guarded = await guard(fresh, async (): Promise<IVerifyRun> => {
      await runTestCase({ ...testCase, steps: [] }, caseContext);
      for (const [index, step] of testCase.steps.entries()) {
        try {
          await runSteps([step], caseContext, TEST_FRAME);
        } catch (error) {
          return {
            passed: false,
            why: failedStepWhy(
              index,
              steps.length,
              steps[index],
              plainMessage(error)
            ),
            assertion: index >= firstAssertion ? index - firstAssertion : null,
          };
        }
      }
      try {
        await assertNoErrors(page, monitor);
      } catch (error) {
        return {
          passed: false,
          why: `the error check after its ${
            steps.length
          } steps failed: ${firstLine(error)}`,
          assertion: null,
        };
      }
      return { passed: true };
    });
    context.aiCheckCount = caseContext.aiCheckCount;
    if (guarded.writes.length > 0) {
      return {
        passed: false,
        why: `it writes (the agent was read-only): ${[
          ...new Set(guarded.writes),
        ].join(", ")}`,
        assertion: null,
      };
    }
    if (!guarded.value.passed) {
      return guarded.value;
    }
    const unpassed = firstUnpassedCheck(testInfo.annotations.slice(before));
    if (unpassed === null) {
      return { passed: true };
    }
    const checkIndexes = draft.assertions.flatMap((assertion, index) =>
      assertion.step.keyword === "ai_check" ? [index] : []
    );
    return {
      passed: false,
      why: unpassed.why,
      assertion: checkIndexes[unpassed.index] ?? null,
    };
  } finally {
    // What the verification noted is not the test's: its outcome is said once, below.
    testInfo.annotations.splice(before);
    await fresh.close().catch(() => undefined);
  }
}

/**
 * Verifies and writes what the test's crystallizing agent steps queued (prepare.ts), once the
 * test's own steps are done: `passed` says whether they passed. Never throws: what goes wrong is
 * the `crystallized` note's why.
 */
export async function crystallizeQueued(
  testInfo: TestInfo,
  passed: boolean
): Promise<void> {
  for (const queued of takeQueued(testInfo)) {
    await crystallizeOne(queued, passed);
  }
}

async function crystallizeOne(
  queued: IQueuedCrystal,
  passed: boolean
): Promise<void> {
  const { context, input, draft, label, notes, secrets } = queued;
  const { testInfo } = context;
  const spentBefore = context.ai?.spend.total() ?? 0;
  const spent = (): number =>
    Math.max(0, (context.ai?.spend.total() ?? 0) - spentBefore);
  const refuse = (why: string, dropped: string[] = []): void =>
    notCrystallized(testInfo, input.agentStep, why, {
      dropped,
      notes,
      spendUsd: spent(),
    });
  if (!passed) {
    refuse(
      "the test failed after its agent step: a crystallized test guards what works"
    );
    return;
  }
  try {
    const browser = context.page.context().browser();
    if (browser === null) {
      refuse("the test's browser cannot open another context");
      return;
    }
    const outcome = await verifyDraft(draft, (current, round) =>
      test.step(`crystallize: run the test it makes (${round})`, () =>
        runDraftOnce(current, round, context, browser, input.guard).catch(
          (error: unknown): IVerifyRun => ({
            passed: false,
            why: firstLine(error),
            assertion: null,
          })
        ))
    );
    if (!outcome.verified) {
      refuse(`a plain run of it failed: ${outcome.why}`, outcome.dropped);
      return;
    }
    const yaml = draftYaml(outcome.draft, {
      date: new Date().toISOString().slice(0, 10),
      version: packageVersion(),
      model: input.model,
      task: input.task,
      verdict: "PASS",
      dropped: outcome.dropped,
      notes,
      proposal: true,
    });
    if (holdsSecret(yaml, secrets)) {
      refuse("it would hold a key, token or password");
      return;
    }
    const file = proposalFile(label, input.agentStep);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, yaml);
    await testInfo
      .attach(`crystallized-${input.agentStep}.yaml`, {
        body: yaml,
        contentType: "text/yaml",
      })
      .catch(() => undefined);
    note(testInfo, {
      outcome: "verified",
      why: `a plain run passed (${outcome.runs} run(s))`,
      dropped: outcome.dropped,
      notes,
      yaml,
      file,
      steps: outcome.draft.actions.length,
      checks: outcome.draft.assertions.length,
      testSteps: draftSteps(outcome.draft).length,
      spendUsd: spent(),
      agentStep: input.agentStep,
    });
  } catch (error) {
    refuse(`it could not be crystallized: ${firstLine(error)}`);
  }
}
