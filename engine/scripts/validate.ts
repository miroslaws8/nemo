import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { z } from "zod";
import { loadE2eConfig } from "../config";
import { buildEnvironment } from "../environment";
import { HERMES_COMMIT } from "../hermes/version";
import {
  buildJsonSchemaFiles,
  ensureSchemas,
  SCHEMA_FOLDER,
  staleSchemaFiles,
} from "../json-schemas";
import { loadTestSuites, parseTestSuite } from "../loader";
import { PACKAGE_ROOT, packagePath, projectPath, projectRoot } from "../paths";
import { plugins } from "../plugins";
import { resolveRun } from "../run-selection";
import { renderScaffold, scaffoldPath } from "../scaffolds";
import { buildSkillFiles, findBrokenSkillTemplates } from "../skills";
import { loadTemplates } from "../templates";
import { parseYamlText } from "../yaml-document";
import type { IValidation } from "../types";
import { runWhenMain } from "./cli-options";

// Offline checks for a pull request: no browser, no network, no credentials.

// What runs on a Playwright image: CI, and the server QA console. These are nemo's own repository
// files: an installed package has none of them, and its checks are skipped.
const IMAGE_FILES = ["bitbucket-pipelines.yml", "Dockerfile"];
const WORKFLOWS_DIR = path.join(".github", "workflows");
const PLAYWRIGHT_IMAGE_PATTERN =
  /mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)/g;
const HERMES_COMMIT_PATTERN = /^ARG HERMES_COMMIT=([0-9a-f]{40})$/m;
const EXACT_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

const packageSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Every template and test file must load on every environment, and every profile must resolve.
function summarizeRuns(): string[] {
  const config = loadE2eConfig();
  const lines = [`templates: ${[...loadTemplates().keys()].join(", ")}`];

  for (const environmentName of Object.keys(config.environments)) {
    const suites = loadTestSuites(buildEnvironment(environmentName));
    for (const profileName of Object.keys(config.profiles)) {
      const run = resolveRun(environmentName, profileName);
      const counts = run.tiers.map((tier) => {
        const testCount = suites
          .filter((suite) => suite.tier === tier.name)
          .reduce((total, suite) => total + suite.cases.length, 0);
        return `${tier.name} ${testCount}`;
      });
      lines.push(`${environmentName} × ${profileName}: ${counts.join(", ")}`);
    }
  }
  return lines;
}

// `pnpm new` copies these, so each must still turn into a valid test of its own tier.
function findBrokenScaffolds(): string[] {
  const config = loadE2eConfig();
  // Scaffolds are for the app's tests, which may use setups: an environment with an account.
  const environment = Object.keys(config.environments)
    .map(buildEnvironment)
    .find((candidate) => candidate.signsIn);
  if (environment === undefined) {
    return [];
  }
  const problems: string[] = [];

  for (const tierName of Object.keys(config.tiers)) {
    const source = scaffoldPath(tierName);
    if (!fs.existsSync(source)) {
      continue;
    }
    const label = path.relative(PACKAGE_ROOT, source);
    try {
      const suite = parseTestSuite(
        label,
        parseYamlText(renderScaffold(tierName, "Example"), label),
        environment
      );
      if (suite.tier !== tierName) {
        problems.push(`${label}: declares tier "${suite.tier}"`);
      }
    } catch (error) {
      problems.push(describeError(error));
    }
  }
  return problems;
}

// The project's editor schemas are written when missing or stale: never a failure.
function writeSchemas(log: (line: string) => void): string[] {
  if (ensureSchemas(projectRoot())) {
    log(`Wrote ${SCHEMA_FOLDER}`);
  }
  return [];
}

// nemo's own repository keeps a copy in schema/ for the console's web app (its build reads it): it
// must match what `pnpm schema` writes. Checked only from nemo's source (an installed package has
// no console/web), for a project whose plugins add nothing to them (the demo, the unit fixture).
function findStaleRepositorySchemas(): string[] {
  const own = plugins();
  if (
    !fs.existsSync(packagePath("console", "web")) ||
    own.steps.length + own.setups.length + own.gateways.length > 0
  ) {
    return [];
  }
  return staleSchemaFiles(buildJsonSchemaFiles(packagePath("schema"))).map(
    (file) =>
      `${path.relative(
        PACKAGE_ROOT,
        file.path
      )} is out of date — run pnpm schema`
  );
}

// Hermes reads each skill's SKILL.md, written from its skill.yaml and the shared template.
function findStaleSkills(): string[] {
  const { files, problems } = buildSkillFiles();
  return [
    ...problems,
    ...files
      .filter(
        (file) =>
          !fs.existsSync(file.path) ||
          fs.readFileSync(file.path, "utf8") !== file.content
      )
      .map(
        (file) =>
          `${path.relative(
            projectRoot(),
            file.path
          )} is out of date — run pnpm skills`
      ),
  ];
}

// The helper skills load into the page to mark it for screenshots: it must at least parse.
function findBrokenMarkHelper(): string[] {
  const file = packagePath("hermes", "qa-mark.js");
  try {
    new vm.Script(fs.readFileSync(file, "utf8"), { filename: file });
    return [];
  } catch (error) {
    return [`hermes/qa-mark.js: ${describeError(error)}`];
  }
}

/** The GitHub Actions workflows, relative to the repo root. */
function workflowFiles(): string[] {
  const folder = packagePath(WORKFLOWS_DIR);
  if (!fs.existsSync(folder)) {
    return [];
  }
  return fs
    .readdirSync(folder)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => path.join(WORKFLOWS_DIR, name));
}

// The browsers come from the Playwright Docker image, so its tag must equal @playwright/test in
// package.json.
function findPlaywrightVersionProblems(): string[] {
  const packageJson = packageSchema.parse(
    JSON.parse(fs.readFileSync(packagePath("package.json"), "utf8"))
  );
  const pinned =
    packageJson.dependencies?.["@playwright/test"] ??
    packageJson.devDependencies?.["@playwright/test"] ??
    "";
  if (!EXACT_VERSION_PATTERN.test(pinned)) {
    return [
      `package.json: pin @playwright/test to an exact version (found "${pinned}")`,
    ];
  }
  return [...IMAGE_FILES, ...workflowFiles()]
    .filter((file) => fs.existsSync(packagePath(file)))
    .flatMap((file) =>
      [
        ...fs
          .readFileSync(packagePath(file), "utf8")
          .matchAll(PLAYWRIGHT_IMAGE_PATTERN),
      ]
        .map((match) => match[1])
        .filter((imageVersion) => imageVersion !== pinned)
        .map(
          (imageVersion) =>
            `${file} uses playwright:v${imageVersion}, package.json pins ${pinned}`
        )
    );
}

// The console's image installs the Hermes commit nemo-qa pins (HERMES_COMMIT, which
// `nemo ci install-hermes` installs too): the Dockerfile's ARG must be the same commit.
function findHermesCommitProblems(): string[] {
  const dockerfilePath = packagePath("Dockerfile");
  if (!fs.existsSync(dockerfilePath)) {
    return [];
  }
  const pinned = fs
    .readFileSync(dockerfilePath, "utf8")
    .match(HERMES_COMMIT_PATTERN)?.[1];
  if (pinned === undefined) {
    return [
      "Dockerfile: no `ARG HERMES_COMMIT=<40 hex characters>` line (the image installs Hermes from it)",
    ];
  }
  return pinned === HERMES_COMMIT
    ? []
    : [
        `Dockerfile pins Hermes ${pinned}, engine/hermes/version.ts ${HERMES_COMMIT}: make them equal`,
      ];
}

// Each check reports on its own, so one broken file does not hide the other problems.
function runCheck(check: () => string[]): string[] {
  try {
    return check();
  } catch (error) {
    return [describeError(error)];
  }
}

/** Every offline check of the project (`nemo validate`, nemo mcp's nemo_validate). */
export function validateProject(
  log: (line: string) => void = () => undefined
): IValidation {
  const lines: string[] = [];
  const problems = runCheck(() => {
    for (const line of summarizeRuns()) {
      lines.push(line);
      log(line);
    }
    return [];
  });
  problems.push(
    ...runCheck(findBrokenScaffolds),
    ...runCheck(() => writeSchemas(log)),
    ...runCheck(findStaleRepositorySchemas),
    ...runCheck(findStaleSkills),
    ...runCheck(findBrokenSkillTemplates),
    ...runCheck(findBrokenMarkHelper),
    ...runCheck(findPlaywrightVersionProblems),
    ...runCheck(findHermesCommitProblems)
  );
  // A broken template surfaces in several checks; report it once.
  return { lines, problems: [...new Set(problems)] };
}

export async function main(): Promise<number> {
  const { problems } = validateProject((line) => console.log(line));
  if (problems.length > 0) {
    for (const problem of problems) {
      console.error(`✗ ${problem}`);
    }
    return 1;
  }
  console.log("✓ config, tests, schemas, skills and skill templates are valid");
  return 0;
}

runWhenMain(__filename, main);
