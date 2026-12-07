import fs from "node:fs";
import path from "node:path";
import type { TestInfo } from "@playwright/test";
import { projectPath, storedTestsFolder } from "../paths";
import type { ICrystallizeInput, IQueuedCrystal, IRunContext } from "../types";
import { notCrystallized } from "./annotate";
import { sourceOfStep } from "./draft";
import { finalPageOf, groundAssertions } from "./ground";
import { secretValues, simplifyActions } from "./simplify";
import { MAX_DROPS } from "./verify";

// An agent step with `crystallize: true`, as soon as its agent passed: the steps of its test before
// it (its YAML), what the page saw the agent do (simplified) and what it verified (grounded against
// the page it left), queued for the test's end (step.ts verifies and writes it). What keeps it
// from being crystallized is noted at once.

/** The time one verification run may add to the test (its ai_checks ask the judge). */
export const VERIFY_ROUND_MS = 4 * 60_000;
/** A stored test's label: store:<path>[@v<version>]. */
export const STORED_LABEL = /^store:(.+?)(@v\d+)?$/;

const queues = new WeakMap<TestInfo, IQueuedCrystal[]>();

// The crystallizing agent steps run so far in each test attempt.
const occurrences = new WeakMap<TestInfo, number>();

function fileOf(testInfo: TestInfo): string | null {
  return (
    testInfo.annotations.find((annotation) => annotation.type === "file")
      ?.description ?? null
  );
}

// The test file a label names: tests/… in the project, store:… in the run's stored tests.
export function testFilePath(label: string): string {
  const stored = STORED_LABEL.exec(label);
  if (stored !== null) {
    return path.join(storedTestsFolder() ?? "", stored[1] ?? "");
  }
  return projectPath(label);
}

/** What the test's crystallizing agent steps queued, taken (once). */
export function takeQueued(testInfo: TestInfo): IQueuedCrystal[] {
  const queued = queues.get(testInfo) ?? [];
  queues.delete(testInfo);
  return queued;
}

/** Prepares the crystallization of one agent step that passed. Never throws. */
export async function prepareCrystal(
  context: IRunContext,
  input: ICrystallizeInput
): Promise<void> {
  const { testInfo, environment } = context;
  const occurrence = (occurrences.get(testInfo) ?? 0) + 1;
  occurrences.set(testInfo, occurrence);
  const refuse = (why: string, notes: string[] = []): void =>
    notCrystallized(testInfo, input.agentStep, why, { notes });
  try {
    const label = fileOf(testInfo);
    if (label === null) {
      refuse("the test's file is not known");
      return;
    }
    const source = sourceOfStep(
      fs.readFileSync(testFilePath(label), "utf8"),
      testInfo.title,
      occurrence
    );
    if (typeof source === "string") {
      refuse(source);
      return;
    }
    const siteOrigin = new URL(environment.baseUrl).origin;
    const secrets = secretValues(process.env);
    const simplified = simplifyActions(
      input.actions,
      input.startUrl,
      siteOrigin,
      secrets
    );
    const assertions = await groundAssertions(
      input.evidence,
      finalPageOf(context.page, siteOrigin)
    );
    if (simplified.steps.length === 0 && assertions.length === 0) {
      refuse(
        "the agent did nothing a test can replay, and verified nothing a test can check",
        simplified.notes
      );
      return;
    }
    if (testInfo.timeout !== 0) {
      testInfo.setTimeout(testInfo.timeout + VERIFY_ROUND_MS * (MAX_DROPS + 1));
    }
    queues.set(testInfo, [
      ...(queues.get(testInfo) ?? []),
      {
        context,
        input,
        draft: { ...source, actions: simplified.steps, assertions },
        label,
        notes: simplified.notes,
        secrets,
      },
    ]);
  } catch (error) {
    refuse(
      `it could not be crystallized: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}
