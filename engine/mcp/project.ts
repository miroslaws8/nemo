import { z } from "zod";
import type { IE2eConfig, IMcpRunTarget, ITestSuite } from "../types";

// What nemo mcp reads of a project: its tests (nemo_list_tests) and the run a nemo_test call makes
// (its environment, profile and whether it is guarded). The project worker (project-worker.ts)
// reads them with the engine's loader in a process of its own; these are the shapes and the pure
// parts.

/** Environments a coding agent never runs by accident: `guarded: true`, or one of these names. */
export const PROD_NAMES: ReadonlySet<string> = new Set(["prod", "production"]);

export const testListSchema = z.strictObject({
  project: z.string(),
  defaultEnvironment: z.string(),
  defaultProfile: z.string(),
  environments: z.array(
    z.strictObject({
      name: z.string(),
      baseUrl: z.string(),
      guarded: z.boolean(),
      device: z.string().nullable(),
    })
  ),
  profiles: z.array(
    z.strictObject({ name: z.string(), tiers: z.array(z.string()) })
  ),
  suites: z.array(
    z.strictObject({
      file: z.string(),
      suite: z.string(),
      tier: z.string(),
      tags: z.array(z.string()),
      // The environments that run it; null: every one.
      environments: z.array(z.string()).nullable(),
      tests: z.array(z.strictObject({ title: z.string(), skip: z.boolean() })),
    })
  ),
  // Files that did not load (nemo_validate says more).
  problems: z.array(z.string()),
});

export const runTargetSchema = z.strictObject({
  environment: z.string(),
  profile: z.string(),
  baseUrl: z.string(),
  tiers: z.array(z.string()),
  guarded: z.boolean(),
});

/** Whether an environment needs allow_prod. */
export function isGuarded(name: string, guarded: boolean): boolean {
  return guarded || PROD_NAMES.has(name.toLowerCase());
}

/** The suites of every environment, each file once (the first environment that loads it). */
export function mergeSuites(
  perEnvironment: readonly ITestSuite[][]
): ITestSuite[] {
  const seen = new Set<string>();
  return perEnvironment.flat().filter((suite) => {
    if (seen.has(suite.file)) {
      return false;
    }
    seen.add(suite.file);
    return true;
  });
}

/** The listing of a project from its config and suites. */
export function testListOf(input: {
  root: string;
  config: IE2eConfig;
  defaultEnvironment: string;
  suites: readonly ITestSuite[];
  problems: readonly string[];
}): z.infer<typeof testListSchema> {
  return testListSchema.parse({
    project: input.root,
    defaultEnvironment: input.defaultEnvironment,
    defaultProfile: input.config.default_profile,
    environments: Object.entries(input.config.environments).map(
      ([name, environment]) => ({
        name,
        baseUrl: environment.base_url,
        guarded: isGuarded(name, environment.guarded),
        device: environment.device ?? null,
      })
    ),
    profiles: Object.entries(input.config.profiles).map(([name, profile]) => ({
      name,
      tiers: profile.tiers,
    })),
    suites: input.suites.map((suite) => ({
      file: suite.file,
      suite: suite.suite,
      tier: suite.tier,
      tags: suite.tags,
      environments: suite.environments,
      tests: suite.cases.map((testCase) => ({
        title: testCase.title,
        skip: testCase.skip,
      })),
    })),
    problems: [...input.problems],
  });
}

/** A run target from what the config resolved. */
export function runTargetOf(input: {
  environment: string;
  profile: string;
  baseUrl: string;
  tiers: readonly string[];
  guarded: boolean;
}): IMcpRunTarget {
  return runTargetSchema.parse({
    ...input,
    tiers: [...input.tiers],
    guarded: isGuarded(input.environment, input.guarded),
  });
}
