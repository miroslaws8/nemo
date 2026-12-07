import fs from "node:fs";
import path from "node:path";
import type {
  FullResult,
  Reporter,
  TestCase,
  TestError,
  TestResult,
  TestStep,
} from "@playwright/test/reporter";
import { projectRoot } from "../paths";
import type { ISummaryStep, ISummaryTest } from "../types";
import { summarizeRun } from "./run-summary";

// E2E_SUMMARY_JSON=<file>: the run's summary (engine/reporters/run-summary.ts) written there as it
// ends: the counts and each failed test with the YAML file:line of its failed step. nemo mcp's
// nemo_test reads it; a run without the variable has no such reporter (playwright.config.ts).

function stepOf(step: TestStep): ISummaryStep {
  return {
    title: step.title,
    file: step.location?.file ?? null,
    line: step.location?.line ?? null,
    error: step.error?.message ?? null,
    steps: step.steps.map(stepOf),
  };
}

function suiteTitle(test: TestCase): string {
  // titlePath: "", project, file, …describes, title.
  const describes = test.titlePath().slice(3, -1);
  return describes.join(" › ");
}

export default class SummaryReporter implements Reporter {
  private readonly lastResults = new Map<TestCase, TestResult>();
  private readonly errors: string[] = [];

  constructor(private readonly options: { outputFile: string }) {}

  onTestEnd(test: TestCase, result: TestResult): void {
    this.lastResults.set(test, result);
  }

  onError(error: TestError): void {
    this.errors.push(error.message ?? error.value ?? "Playwright stopped");
  }

  onEnd(_result: FullResult): void {
    const tests: ISummaryTest[] = [...this.lastResults].map(
      ([test, result]) => ({
        project: test.parent.project()?.name ?? "",
        file:
          test.annotations.find((annotation) => annotation.type === "file")
            ?.description ?? null,
        suite: suiteTitle(test),
        title: test.title,
        outcome: test.outcome(),
        error: result.errors[0]?.message ?? null,
        steps: result.steps.map(stepOf),
      })
    );
    const file = this.options.outputFile;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `${JSON.stringify(
        summarizeRun(tests, this.errors, projectRoot()),
        null,
        2
      )}\n`
    );
  }

  printsToStdio(): boolean {
    return false;
  }
}
