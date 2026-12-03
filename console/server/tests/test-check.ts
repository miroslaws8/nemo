import { loadE2eConfig } from "../../../engine/config";
import {
  buildEnvironment,
  DEFAULT_ENVIRONMENT,
} from "../../../engine/environment";
import { parseTestSuite } from "../../../engine/loader";
import { readYamlSource } from "../../../engine/yaml-document";
import type { ITestCheck } from "../../shared/types";

// A test as it is written in the console, checked by the console's own engine before it is saved
// (docs/guide.md → Test store): YAML, the test schema, the steps and template calls, tiers (smoke
// read-only, explore only where its tier allows it), signed-out rules — against the environment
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

export function checkTest(testPath: string, yaml: string): ITestCheck {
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
    const suite = parseTestSuite(
      label,
      source.document,
      buildEnvironment(environmentFor(testPath))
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
