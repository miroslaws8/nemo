import { aiRunContext } from "./ai/run-context";
import { crystallizeQueued } from "./crystallize/step";
import { loadE2eConfig } from "./config";
import { environmentVariables, getEnvironment } from "./environment";
import { test } from "./fixtures";
import { loadTestSuites } from "./loader";
import { withRateLimitNote } from "./rate-limit";
import { runTestCase } from "./runner";
import { runVariables, testVariables } from "./run-info";
import { caseDetails } from "./step-tree";
import { assertNoErrors } from "./steps/assertions";
import { loadTemplates } from "./templates";
import type { ITestBody, ITestCase } from "./types";

// The only Playwright spec: it turns every tests/**/*.test.yaml into Playwright tests.
// Tests are written in YAML; nothing here needs editing to add one.

const environment = getEnvironment();

const ai = aiRunContext(environment);

function createTestBody(testCase: ITestCase): ITestBody {
  return async (
    { page, api, resources, errorMonitor, cdpPort, hermesProcesses },
    testInfo
  ) => {
    testInfo.setTimeout(testCase.timeoutMs);

    // Its steps passed: what an agent step queued to crystallize is verified then (never fails it).
    let passed = false;
    try {
      await runTestCase(testCase, {
        page,
        api,
        resources,
        errorMonitor,
        environment,
        testInfo,
        variables: {
          env: environmentVariables(environment),
          run: runVariables(),
          test: testVariables(testCase.title),
          ...structuredClone(testCase.variables),
        },
        aiCheckCount: 0,
        stepLog: [],
        ai,
        cdpPort,
        agentStepCount: 0,
        hermesProcesses,
      });

      // Inside the test body, so the verdict is final before the cleanup fixture reads it.
      if (loadE2eConfig().error_monitor.auto_check) {
        await test.step("no errors during the test", () =>
          assertNoErrors(page, errorMonitor));
      }
      passed = true;
    } catch (error) {
      throw withRateLimitNote(error, errorMonitor.rateLimitHits());
    } finally {
      await crystallizeQueued(testInfo, passed);
    }
  };
}

// Each tier is its own Playwright project that selects tests by the @tier-<name> tag.
for (const suite of loadTestSuites(environment)) {
  test.describe(
    suite.suite,
    { tag: [`tier-${suite.tier}`, ...suite.tags].map((tag) => `@${tag}`) },
    () => {
      for (const testCase of suite.cases) {
        // A test whose steps use `agent` gets a browser Hermes can attach to (engine/agent-browser.ts).
        const details = caseDetails(
          testCase.steps,
          suite.file,
          loadTemplates()
        );
        const { loadError } = suite;
        // A stored test that did not load: one failing test that says why.
        const body =
          loadError === null
            ? createTestBody(testCase)
            : async (): Promise<void> => {
                throw new Error(loadError);
              };

        if (testCase.only) {
          test.only(testCase.title, details, body);
        } else if (testCase.skip) {
          test.skip(testCase.title, details, body);
        } else {
          test(testCase.title, details, body);
        }
      }
    }
  );
}
