import {
  defineConfig,
  devices,
  type PlaywrightTestProject,
  type ReporterDescription,
} from "@playwright/test";
import path from "node:path";
import { runPaths } from "./run-dir";
import { ensureRunId } from "./run-info";
import { selectRun } from "./run-selection";

// The engine's own files, by absolute path: this config runs from the source (engine/*.ts) and from
// the package's build (dist/engine/*.js), and whatever folder `nemo test` runs Playwright in.
const EXTENSION = path.extname(__filename);
const ENGINE_DIRECTORY = __dirname;

function engineFile(...parts: string[]): string {
  const last = parts.length - 1;
  return path.join(
    ENGINE_DIRECTORY,
    ...parts.map((part, index) =>
      index === last ? `${part}${EXTENSION}` : part
    )
  );
}

function specPattern(name: string): RegExp {
  return new RegExp(`${name.replaceAll(".", "\\.")}\\${EXTENSION}$`);
}

// One environment and one profile per run (E2E_ENV, E2E_PROFILE — see e2e.config.yaml). A bare
// `playwright test` runs the default profile on staging, so prod is never hit by accident.
const run = selectRun();

// Set before workers start, so ${run.id} and test data titles agree across all of them.
ensureRunId();

const environmentName = run.environment.name;
const loginProject = `${environmentName}:login`;

function tierProjectName(tierName: string): string {
  return `${environmentName}:${tierName}`;
}

// Workers evaluate this file too; report once, from the main process.
const isMainProcess = process.env.TEST_WORKER_INDEX === undefined;
if (isMainProcess && run.skippedTiers.length > 0) {
  console.log(
    `${environmentName} does not allow tier(s) ${run.skippedTiers.join(
      ", "
    )} — skipped`
  );
}

// A tier waits for the tiers it needs and does not start if one of them fails. Retrying one test of
// a gated tier can skip the gate on request (E2E_SKIP_NEEDS=1); the login always runs.
const skipNeeds = process.env.E2E_SKIP_NEEDS === "1";

// An environment with an account signs in first and every test starts with that session; one
// without (a public site) has no login project. `device` makes every test run as that device.
const { signsIn, device } = run.environment;
const deviceSettings = device === null ? {} : devices[device];
const tierProjects: PlaywrightTestProject[] = run.tiers.map((tier) => ({
  name: tierProjectName(tier.name),
  testMatch: specPattern("yaml.spec"),
  grep: new RegExp(`@tier-${tier.name}(?![\\w-])`),
  workers: tier.workers,
  retries: tier.retries,
  dependencies: [
    ...(signsIn ? [loginProject] : []),
    ...(skipNeeds ? [] : tier.needs.map(tierProjectName)),
  ],
  use: {
    ...deviceSettings,
    ...(signsIn ? { storageState: run.environment.storageStatePath } : {}),
  },
}));

// pnpm author (E2E_AUTHOR_GOAL): one project that walks the described case and writes its test
// (engine/author.spec.ts), signed in and on the environment's device like the tests; no tiers.
const authoring = (process.env.E2E_AUTHOR_GOAL?.trim() ?? "") !== "";
const authorProject: PlaywrightTestProject = {
  name: `${environmentName}:author`,
  testMatch: specPattern("author.spec"),
  retries: 0,
  dependencies: signsIn ? [loginProject] : [],
  use: {
    ...deviceSettings,
    ...(signsIn ? { storageState: run.environment.storageStatePath } : {}),
  },
};

// A run with E2E_RUN_DIR (the console) writes into its own folder and streams live events; the
// JSON and JUnit reports stay with the shared paths that CI reads. E2E_QUIET=1 (nemo check, which
// prints its own lines) prints nothing per test, only an error outside the tests.
const paths = runPaths();
const quiet = process.env.E2E_QUIET === "1";
const reporters: ReporterDescription[] = [
  quiet ? [engineFile("reporters", "quiet-reporter")] : ["list"],
  ["html", { outputFolder: paths.htmlReport, open: "never" }],
];
if (paths.jsonReport !== null) {
  reporters.push(["json", { outputFile: paths.jsonReport }]);
}
if (paths.junitReport !== null) {
  // Bitbucket picks up JUnit reports from **/test-results/**/*.xml on its own.
  reporters.push(["junit", { outputFile: paths.junitReport }]);
}
if (paths.events !== null) {
  reporters.push([engineFile("reporters", "live-reporter")]);
}
// E2E_SUMMARY_JSON (nemo mcp's nemo_test): the counts and each failure's YAML file:line, as JSON.
const summaryFile = process.env.E2E_SUMMARY_JSON?.trim() ?? "";
if (summaryFile !== "") {
  reporters.push([
    engineFile("reporters", "summary-reporter"),
    { outputFile: summaryFile },
  ]);
}

export default defineConfig({
  testDir: ENGINE_DIRECTORY,
  // In CI, stops a run whose tests use ai_check while the judge's key is not set.
  globalSetup: engineFile("ai", "global-setup"),
  outputDir: paths.artifacts,
  timeout: 5 * 60_000,
  globalTimeout: run.globalTimeoutMs,
  expect: { timeout: 15_000 },
  // Every YAML test comes from one spec file, so tests must be parallel within it.
  fullyParallel: true,
  workers: run.tiers.reduce((total, tier) => total + tier.workers, 0),
  // A committed `only: true` must not silently narrow a CI run.
  forbidOnly: Boolean(process.env.CI),
  reporter: reporters,
  use: {
    baseURL: run.environment.baseUrl,
    viewport: { width: 1440, height: 900 },
    actionTimeout: 30_000,
    navigationTimeout: 90_000,
    trace: "retain-on-failure",
    // E2E_SCREENSHOTS=on (nemo check --report): one as every test ends, for its report.
    screenshot: process.env.E2E_SCREENSHOTS === "on" ? "on" : "only-on-failure",
  },
  projects: [
    // One retry: a login has stalled on the app's /oauth/callback redirect, and every test
    // depends on it.
    ...(signsIn
      ? [
          {
            name: loginProject,
            testMatch: specPattern("auth.setup"),
            retries: 1,
            use: deviceSettings,
          },
        ]
      : []),
    ...(authoring ? [authorProject] : tierProjects),
  ],
});
