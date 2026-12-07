import { messageOf } from "../hermes/text.mts";

// nemo mcp's project worker: `node project-worker.js <list|validate|target> [environment] [profile]`
// in a project (NEMO_ROOT). The engine keeps a project's root, config and templates for the life
// of a process, and a coding agent edits them between two calls: so each call reads the project in
// a process of its own. It prints one JSON line on stdout, {ok, result} or {ok, error}; whatever
// the engine says on the way goes to stderr.

type IWorkerCommand = (args: readonly string[]) => Promise<unknown>;

const COMMANDS: Record<string, IWorkerCommand> = {
  list: async () => {
    const { loadE2eConfig } = await import("../config.ts");
    const { buildEnvironment, selectedEnvironmentName } = await import(
      "../environment.ts"
    );
    const { loadTestSuites } = await import("../loader.ts");
    const { projectRoot } = await import("../paths.ts");
    const { mergeSuites, testListOf } = await import("./project.ts");
    const config = loadE2eConfig();
    const problems: string[] = [];
    const perEnvironment = Object.keys(config.environments).map((name) => {
      try {
        return loadTestSuites(buildEnvironment(name));
      } catch (error) {
        problems.push(messageOf(error));
        return [];
      }
    });
    return testListOf({
      root: projectRoot(),
      config,
      defaultEnvironment: selectedEnvironmentName(),
      suites: mergeSuites(perEnvironment),
      problems: [...new Set(problems)],
    });
  },
  validate: async () => {
    const { validateProject } = await import("../scripts/validate.ts");
    return validateProject((line) => console.error(line));
  },
  target: async ([environment, profile]) => {
    const { selectedEnvironmentName } = await import("../environment.ts");
    const { resolveRun, selectedProfileName } = await import(
      "../run-selection.ts"
    );
    const { runTargetOf } = await import("./project.ts");
    const environmentName =
      environment === undefined || environment === ""
        ? selectedEnvironmentName()
        : environment.toLowerCase();
    const profileName =
      profile === undefined || profile === ""
        ? selectedProfileName()
        : profile.toLowerCase();
    const run = resolveRun(environmentName, profileName);
    return runTargetOf({
      environment: environmentName,
      profile: profileName,
      baseUrl: run.environment.baseUrl,
      tiers: run.tiers.map((tier) => tier.name),
      guarded: run.environment.guarded,
    });
  },
};

async function main(argv: readonly string[]): Promise<void> {
  // stdout carries the answer only.
  console.log = (...parts: unknown[]): void => console.error(...parts);
  console.info = console.log;
  const [name = "", ...rest] = argv;
  const command = COMMANDS[name];
  let answer: unknown;
  try {
    if (command === undefined) {
      throw new Error(`unknown worker command "${name}"`);
    }
    answer = { ok: true, result: await command(rest) };
  } catch (error) {
    answer = { ok: false, error: messageOf(error) };
  }
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}

void main(process.argv.slice(2));
