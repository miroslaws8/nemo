import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  agentSkillProblem,
  findAgentSkill,
  foundSkillProblem,
  unavailableSkill,
} from "./agent-skills";
import { loadE2eConfig } from "./config";
import { environmentVariables } from "./environment";
import { containsPlaceholder, normalizeSteps } from "./normalize";
import { projectRoot, STORED_TESTS_MANIFEST, testsDirectory } from "./paths";
import { selectedProfileName } from "./run-selection";
import {
  eachSchema,
  parseDuration,
  rowsSchema,
  testFileSchema,
  testSchema,
} from "./schema";
import { setupByName, setups } from "./setups";
import { stepByKeyword } from "./steps";
import { inlineSkill } from "./inline-agent";
import { agentSkillOf, inlineAgentOfStep } from "./steps/agent";
import { loadTemplates } from "./templates";
import type {
  IEnvironment,
  INormalizeScope,
  ISetupCall,
  IStepNode,
  ITemplateDefinition,
  ITestCase,
  ITestSuite,
  IVariables,
  IYamlDocument,
  IStoredTestEntry,
  IAgentSkillLookup,
  IStepLocation,
} from "./types";
import { interpolate } from "./variables";
import { readYamlDocument } from "./yaml-document";

const TEST_FILE_PATTERN = /\.test\.ya?ml$/;
const DEFAULT_TEST_TIMEOUT_MS = 5 * 60_000;

function isInFolder(entry: string, folder: string): boolean {
  return entry.split(path.sep).join("/").startsWith(`${folder}/`);
}

const storedManifestSchema = z.array(
  z.object({
    path: z.string().regex(TEST_FILE_PATTERN),
    version: z.number().int().positive().nullable(),
  })
);

/** The folder of the console's stored tests for this run (E2E_STORED_TESTS), or null. */
export function storedTestsFolder(): string | null {
  const folder = process.env.E2E_STORED_TESTS?.trim() ?? "";
  return folder === "" ? null : path.resolve(projectRoot(), folder);
}

/** What a stored-tests folder holds: its stored-tests.json; [] when it has none. */
export function readStoredManifest(folder: string): IStoredTestEntry[] {
  const file = path.join(folder, STORED_TESTS_MANIFEST);
  if (!fs.existsSync(file)) {
    return [];
  }
  const parsed = storedManifestSchema.safeParse(
    JSON.parse(fs.readFileSync(file, "utf8"))
  );
  if (!parsed.success) {
    throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

interface ITestFileRef {
  filePath: string;
  // What the reports and the console call it: tests/… for the repository's, store:… for a stored one.
  label: string;
  stored: IStoredTestEntry | null;
}

function storedLabel(entry: IStoredTestEntry): string {
  return entry.version === null
    ? `store:${entry.path}`
    : `store:${entry.path}@v${entry.version}`;
}

// An environment's own folder (`tests` in e2e.config.yaml), else every test outside the folders
// other environments name: a public demo's tests never run against staging. The console's stored
// tests (E2E_STORED_TESTS) follow the same rule by their path, and replace a repository file of
// the same path.
function findTestFiles(environment: IEnvironment): ITestFileRef[] {
  // One file, wherever it is: a draft to verify (pnpm author), not the suite.
  const single = process.env.E2E_TEST_FILE?.trim() ?? "";
  if (single !== "") {
    const filePath = path.resolve(projectRoot(), single);
    return [
      { filePath, label: path.relative(projectRoot(), filePath), stored: null },
    ];
  }
  const ownFolder = environment.testsFolder;
  const claimedFolders = Object.values(loadE2eConfig().environments).flatMap(
    (settings) => (settings.tests === undefined ? [] : [settings.tests])
  );
  const runsHere = (entry: string): boolean =>
    ownFolder === null
      ? !claimedFolders.some((folder) => isInFolder(entry, folder))
      : isInFolder(entry, ownFolder);

  const folder = storedTestsFolder();
  const stored = (folder === null ? [] : readStoredManifest(folder))
    .filter((entry) => runsHere(entry.path))
    .map((entry) => ({
      filePath: path.join(folder ?? "", entry.path),
      label: storedLabel(entry),
      stored: entry,
    }));
  const storedPaths = new Set(stored.map((ref) => ref.stored.path));

  const testsFolder = testsDirectory();
  const repository = (
    fs.existsSync(testsFolder)
      ? fs.readdirSync(testsFolder, { recursive: true, encoding: "utf8" })
      : []
  )
    .filter((entry) => TEST_FILE_PATTERN.test(entry))
    .filter(runsHere)
    .filter((entry) => !storedPaths.has(entry.split(path.sep).join("/")))
    .sort()
    .map((entry) => {
      const filePath = path.join(testsFolder, entry);
      return {
        filePath,
        label: path.relative(projectRoot(), filePath),
        stored: null,
      };
    });
  return [...repository, ...stored];
}

/** The tier a broken stored file names, if it is one; else the run's profile's first tier. */
function tierOfBroken(text: string): string {
  const config = loadE2eConfig();
  const named = /^tier:\s*([\w-]+)\s*$/m.exec(text)?.[1];
  if (named !== undefined && named in config.tiers) {
    return named;
  }
  const profile = config.profiles[selectedProfileName()];
  return profile?.tiers[0] ?? Object.keys(config.tiers)[0] ?? "smoke";
}

/** A stored test that does not load, as one test that fails with why: the others still run. */
function brokenStoredSuite(ref: ITestFileRef, error: unknown): ITestSuite {
  const text = fs.existsSync(ref.filePath)
    ? fs.readFileSync(ref.filePath, "utf8")
    : "";
  const message = error instanceof Error ? error.message : String(error);
  return {
    file: ref.label,
    suite: `stored test ${ref.stored?.path ?? ref.label}`,
    tier: tierOfBroken(text),
    tags: [],
    environments: null,
    cases: [
      {
        title: "does not load",
        file: ref.label,
        setup: [],
        timeoutMs: DEFAULT_TEST_TIMEOUT_MS,
        skip: false,
        only: false,
        steps: [],
        variables: {},
      },
    ],
    loadError: `${ref.label} does not load: ${message}`,
    storedVersion: ref.stored?.version ?? null,
  };
}

function readRows(
  relativePath: string,
  file: string
): Record<string, unknown>[] {
  const rowsPath = path.join(projectRoot(), relativePath);
  // Rows come from the project only: never a file elsewhere (the console checks tests too).
  const root = fs.realpathSync(projectRoot());
  const real = fs.existsSync(rowsPath)
    ? fs.realpathSync(rowsPath)
    : path.resolve(rowsPath);
  if (!real.startsWith(`${root}${path.sep}`)) {
    throw new Error(
      `${file}: each.from "${relativePath}" is outside the repository (paths are relative to its root)`
    );
  }
  if (!fs.existsSync(rowsPath)) {
    throw new Error(
      `${file}: each.from "${relativePath}" does not exist (paths are relative to the repo root)`
    );
  }

  const rows = rowsSchema.safeParse(
    readYamlDocument(rowsPath, relativePath).data
  );
  if (!rows.success) {
    throw new Error(`${relativePath}: ${z.prettifyError(rows.error)}`);
  }
  return rows.data;
}

function loadRows(
  each: z.infer<typeof eachSchema>,
  file: string
): IVariables[] {
  if (each.items !== undefined) {
    return each.items.map((item) => ({ [each.as]: item }));
  }
  if (each.from === undefined) {
    throw new Error(`${file}: each needs "from" or "items"`);
  }
  return readRows(each.from, file).map((item) => ({ [each.as]: item }));
}

function buildTestCase(
  testDefinition: z.infer<typeof testSchema>,
  testIndex: number,
  rowVariables: IVariables,
  setup: ISetupCall[],
  environment: IEnvironment,
  scope: INormalizeScope
): ITestCase {
  const titleVariables = {
    env: environmentVariables(environment),
    ...rowVariables,
  };

  return {
    title: String(
      interpolate(testDefinition.name, titleVariables, { strict: false })
    ),
    file: scope.file,
    setup,
    timeoutMs: parseDuration(testDefinition.timeout, DEFAULT_TEST_TIMEOUT_MS),
    skip: testDefinition.skip ?? false,
    only: testDefinition.only ?? false,
    steps: normalizeSteps(
      testDefinition.steps,
      ["tests", testIndex, "steps"],
      scope
    ),
    variables: rowVariables,
  };
}

function singleEntry(
  entry: Record<string, unknown>,
  where: string
): [string, unknown] {
  const [first, ...others] = Object.entries(entry);
  if (first === undefined || others.length > 0) {
    throw new Error(`${where}: a setup is a name, or { name: { ...params } }`);
  }
  return first;
}

// `setup:` entries are a bare name or { name: { ...params } }; params are checked here, once.
function normalizeSetupCalls(
  entries: z.infer<typeof testFileSchema>["setup"],
  file: string
): ISetupCall[] {
  return entries.map((entry, index) => {
    const where = `${file} › setup[${index}]`;
    const [name, rawArgs] =
      typeof entry === "string" ? [entry, null] : singleEntry(entry, where);
    const setup = setupByName(name);
    if (setup === undefined) {
      const known = setups()
        .map((registered) => registered.name)
        .join(", ");
      throw new Error(
        `${where}: unknown setup "${name}" — known setups: ${known}`
      );
    }

    const args = rawArgs ?? {};
    const validation = setup.params.safeParse(args);
    if (!validation.success) {
      throw new Error(
        `${where} (${name}): ${z.prettifyError(validation.error)}`
      );
    }
    return { name, args };
  });
}

function checkTierExists(tierName: string, file: string): void {
  const tiers = loadE2eConfig().tiers;
  if (tiers[tierName] === undefined) {
    const known = Object.keys(tiers).join(", ");
    throw new Error(
      `${file}: unknown tier "${tierName}" — e2e.config.yaml defines: ${known}`
    );
  }
}

function stepsCreateData(
  steps: IStepNode[],
  templates: ReadonlyMap<string, ITemplateDefinition>
): boolean {
  return steps.some((step) => {
    switch (step.kind) {
      case "action":
        return stepByKeyword(step.keyword)?.createsData === true;
      case "template": {
        const template = templates.get(step.template);
        return (
          template !== undefined && stepsCreateData(template.steps, templates)
        );
      }
      case "repeat":
        return stepsCreateData(step.steps, templates);
      default: {
        const unknownStep: never = step;
        return Boolean(unknownStep);
      }
    }
  });
}

// A read-only tier also runs as the prod monitor, so nothing in it may create data: no creating
// setup, and no step (directly or inside a template) that registers data for cleanup.
function checkReadOnlyTier(
  tierName: string,
  setupCalls: ISetupCall[],
  cases: ITestCase[],
  file: string,
  templates: ReadonlyMap<string, ITemplateDefinition>
): void {
  if (!loadE2eConfig().tiers[tierName].read_only) {
    return;
  }

  const creatingSetups = setupCalls
    .filter((call) => setupByName(call.name)?.mode === "creates")
    .map((call) => call.name);
  if (creatingSetups.length > 0) {
    throw new Error(
      `${file}: tier "${tierName}" is read-only, but setup ${creatingSetups.join(
        ", "
      )} creates data — use a tier that may write`
    );
  }
  if (cases.some((testCase) => stepsCreateData(testCase.steps, templates))) {
    throw new Error(
      `${file}: tier "${tierName}" is read-only, but a step registers created data (track) — use a tier that may write`
    );
  }
}

// The `agent` steps of some steps, through templates (at their call) and repeats: each one's
// arguments and where the test names it.
function agentSteps(
  steps: IStepNode[],
  templates: ReadonlyMap<string, ITemplateDefinition>,
  calledAt: IStepLocation | null
): { args: unknown; location: IStepLocation }[] {
  return steps.flatMap((step) => {
    switch (step.kind) {
      case "action":
        return step.keyword === "agent"
          ? [{ args: step.args, location: calledAt ?? step.location }]
          : [];
      case "template": {
        const template = templates.get(step.template);
        return template === undefined
          ? []
          : agentSteps(template.steps, templates, calledAt ?? step.location);
      }
      case "repeat":
        return agentSteps(step.steps, templates, calledAt);
      default: {
        const unknownStep: never = step;
        return unknownStep;
      }
    }
  });
}

// Why an agent step's skill may not run: a named one that is missing or creates data, or the one
// its inline part builds (in the test named `title`). One unavailable in this run (a retry's, gone
// from the store) loads: its step fails then.
function agentStepProblem(
  args: unknown,
  title: string,
  lookup: IAgentSkillLookup
): string | null {
  const inline = inlineAgentOfStep(args);
  if (inline !== null) {
    return foundSkillProblem(inlineSkill(inline, title));
  }
  const skill = agentSkillOf(args);
  return skill === null || unavailableSkill(skill) !== null
    ? null
    : agentSkillProblem(skill, lookup);
}

// Hermes runs in a tier that allows it (`agent: true`), and only a skill that exists and does not
// create data (its test's cleanup could not track it). Arguments with ${…} are checked at run time.
function checkAgentSteps(
  tierName: string,
  cases: ITestCase[],
  file: string,
  templates: ReadonlyMap<string, ITemplateDefinition>,
  lookup: IAgentSkillLookup
): void {
  const found = cases.flatMap((testCase) =>
    agentSteps(testCase.steps, templates, null).map((step) => ({
      ...step,
      title: testCase.title,
    }))
  );
  if (found.length === 0) {
    return;
  }
  if (!loadE2eConfig().tiers[tierName].agent) {
    throw new Error(
      `${file}: tier "${tierName}" does not allow agent (set tiers.${tierName}.agent: true)`
    );
  }
  for (const step of found) {
    const problem = containsPlaceholder(step.args)
      ? null
      : agentStepProblem(step.args, step.title, lookup);
    if (problem !== null) {
      throw new Error(`${step.location.label}: agent: ${problem}`);
    }
  }
}

// An environment without an account (no `credentials`) has no session for the API: no setups,
// and no step that registers data for cleanup.
function checkSignedOut(
  environment: IEnvironment,
  setupCalls: ISetupCall[],
  cases: ITestCase[],
  file: string,
  templates: ReadonlyMap<string, ITemplateDefinition>
): void {
  if (environment.signsIn) {
    return;
  }
  if (setupCalls.length > 0) {
    throw new Error(
      `${file}: ${
        environment.name
      } has no account (no credentials in e2e.config.yaml), so setup ${setupCalls
        .map((call) => call.name)
        .join(", ")} cannot run there`
    );
  }
  if (cases.some((testCase) => stepsCreateData(testCase.steps, templates))) {
    throw new Error(
      `${file}: ${environment.name} has no account (no credentials in e2e.config.yaml), so no step may register data (track)`
    );
  }
}

// A test list (how the console retries tests) splits a full test title on this character.
const TITLE_SEPARATOR = "›";

function checkTitles(suite: string, cases: ITestCase[], file: string): void {
  const offending = [suite, ...cases.map((testCase) => testCase.title)].find(
    (title) => title.includes(TITLE_SEPARATOR)
  );
  if (offending !== undefined) {
    throw new Error(
      `${file}: "${offending}" — "${TITLE_SEPARATOR}" separates titles in a test list (retries); use another character`
    );
  }
}

/**
 * Turns one parsed test file into test cases; `file` is how it is named in messages. `lookup`
 * finds the skills its agent steps name (the console's own knows its store).
 */
export function parseTestSuite(
  file: string,
  document: IYamlDocument,
  environment: IEnvironment,
  lookup: IAgentSkillLookup = findAgentSkill
): ITestSuite {
  const parsed = testFileSchema.safeParse(document.data);
  if (!parsed.success) {
    throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
  }

  const definition = parsed.data;
  const setupCalls = normalizeSetupCalls(definition.setup, file);
  checkTierExists(definition.tier, file);

  const templates = loadTemplates();
  const scope: INormalizeScope = {
    file,
    document,
    templates,
    declaredParams: null,
  };
  const rows =
    definition.each === undefined ? [{}] : loadRows(definition.each, file);
  const cases = rows.flatMap((rowVariables) =>
    definition.tests.map((testDefinition, testIndex) =>
      buildTestCase(
        testDefinition,
        testIndex,
        rowVariables,
        setupCalls,
        environment,
        scope
      )
    )
  );
  checkReadOnlyTier(definition.tier, setupCalls, cases, file, templates);
  checkAgentSteps(definition.tier, cases, file, templates, lookup);
  checkSignedOut(environment, setupCalls, cases, file, templates);
  checkTitles(definition.suite, cases, file);

  const environments = definition.environments ?? null;
  const known = Object.keys(loadE2eConfig().environments);
  const unknown = (environments ?? []).filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw new Error(
      `${file}: environments: no environment ${unknown.join(
        ", "
      )} — e2e.config.yaml defines: ${known.join(", ")}`
    );
  }

  return {
    file,
    suite: definition.suite,
    tier: definition.tier,
    tags: definition.tags,
    environments,
    cases,
    loadError: null,
    storedVersion: null,
  };
}

/** Reads every tests/**\/*.test.yaml; a malformed file fails the whole run with its location. */
/** The suites `environment` runs: a file with `environments` runs only there. */
export function forEnvironment(
  suites: ITestSuite[],
  environment: IEnvironment
): ITestSuite[] {
  return suites.filter(
    (suite) =>
      suite.environments === null ||
      suite.environments.includes(environment.name)
  );
}

/**
 * A stored test that would stop the whole run fails alone instead: its suite and a test title the
 * same as another's (Playwright refuses duplicate titles in one file), or `only:` (it would narrow
 * every run to it, and CI forbids it).
 */
function isolateStored(
  suites: ITestSuite[],
  refs: ITestFileRef[]
): ITestSuite[] {
  const titles = new Map<string, string>();
  return suites.map((suite, index) => {
    const ref = refs[index];
    const keys = suite.cases.map(
      (testCase) => `${suite.suite}\u0000${testCase.title}`
    );
    if (ref === undefined || ref.stored === null || suite.loadError !== null) {
      for (const key of keys) {
        titles.set(key, suite.file);
      }
      return suite;
    }
    const clash = keys
      .map((key) => titles.get(key))
      .find((file) => file !== undefined);
    if (clash !== undefined) {
      return brokenStoredSuite(
        ref,
        new Error(
          `it has the same suite and test title as ${clash}: rename one`
        )
      );
    }
    if (suite.cases.some((testCase) => testCase.only)) {
      return brokenStoredSuite(
        ref,
        new Error(
          "only: is not allowed in a stored test (it would narrow every run to it)"
        )
      );
    }
    for (const key of keys) {
      titles.set(key, suite.file);
    }
    return suite;
  });
}

export function loadTestSuites(environment: IEnvironment): ITestSuite[] {
  const refs = findTestFiles(environment);
  return forEnvironment(
    isolateStored(
      refs.map((ref) => {
        const parse = (): ITestSuite =>
          parseTestSuite(
            ref.label,
            readYamlDocument(ref.filePath, ref.label),
            environment
          );
        if (ref.stored === null) {
          return parse();
        }
        // A stored test fails alone: one broken edit never stops the environment's runs.
        try {
          return { ...parse(), storedVersion: ref.stored.version };
        } catch (error) {
          return brokenStoredSuite(ref, error);
        }
      }),
      refs
    ),
    environment
  );
}
