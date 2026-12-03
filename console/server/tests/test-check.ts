import { findAgentSkill } from "../../../engine/agent-skills";
import { loadE2eConfig } from "../../../engine/config";
import {
  buildEnvironment,
  DEFAULT_ENVIRONMENT,
} from "../../../engine/environment";
import { parseTestSuite } from "../../../engine/loader";
import type {
  IAgentSkillLookup,
  IFoundSkill,
  ISkillChannel,
} from "../../../engine/types";
import { readYamlSource } from "../../../engine/yaml-document";
import type { ITestCheck } from "../../shared/types";
import { type ISkillStore, versionOn } from "../skills/skill-stores";

// A test as it is written in the console, checked by the console's own engine before it is saved
// (docs/guide.md → Test store): YAML, the test schema, the steps and template calls, tiers (smoke
// read-only), signed-out rules — against the environment
// whose folder it is in. A branch may differ from the console's engine: a run is the final word.

const LINE_OF = (label: string): RegExp =>
  new RegExp(`${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:(\\d+)`);

/** The environment that runs a test at this path: the one whose folder it is in, else the default. */
function environmentFor(testPath: string): string {
  const environments = loadE2eConfig().environments;
  const folder = testPath.split("/")[0] ?? "";
  const owner = Object.entries(environments).find(
    ([, settings]) => settings.tests === folder
  );
  if (owner !== undefined) {
    return owner[0];
  }
  return DEFAULT_ENVIRONMENT in environments
    ? DEFAULT_ENVIRONMENT
    : Object.keys(environments)[0] ?? DEFAULT_ENVIRONMENT;
}

/**
 * A skill as a run on an environment of `channel` finds it: the store's (the version the channel
 * runs) where it wins or the repo has none of that name, else the repo's (the console's own).
 */
export function storeSkillLookup(
  store: ISkillStore,
  channel: ISkillChannel
): IAgentSkillLookup {
  return (name) => {
    const repo = findAgentSkill(name);
    const stored = store.list().find((skill) => skill.name === name);
    if (stored === undefined || (repo !== null && !store.wins)) {
      return repo;
    }
    const version = versionOn(channel, stored);
    const yaml = version === null ? null : store.yamlOf(name, version);
    if (yaml === null) {
      return repo;
    }
    const found: IFoundSkill = {
      name,
      origin: "store",
      version,
      yaml,
      folder: null,
    };
    return found;
  };
}

/** `skills`: the console's store, whose skills a test's agent steps may name. */
export function checkTest(
  testPath: string,
  yaml: string,
  skills: ISkillStore
): ITestCheck {
  const label = `tests/${testPath}`;
  const source = readYamlSource(yaml);
  if (source.document === null) {
    return {
      problems: [
        {
          severity: "error",
          message: source.error?.message ?? "not YAML",
          line: source.error?.position?.line ?? null,
        },
      ],
    };
  }
  try {
    const environment = buildEnvironment(environmentFor(testPath));
    const suite = parseTestSuite(
      label,
      source.document,
      environment,
      storeSkillLookup(skills, environment.skillChannel)
    );
    if (suite.cases.some((testCase) => testCase.only)) {
      return {
        problems: [
          {
            severity: "error",
            message:
              "only: is not allowed in a stored test: it would narrow every run to it",
            line: null,
          },
        ],
      };
    }
    return { problems: [] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const line = LINE_OF(label).exec(message)?.[1];
    return {
      problems: [
        {
          severity: "error",
          message,
          line: line === undefined ? null : Number(line),
        },
      ],
    };
  }
}
