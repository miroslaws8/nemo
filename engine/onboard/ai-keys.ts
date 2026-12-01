import type { IE2eConfig, IMissingAiKey } from "../types";
import { envValue } from "./env-file";

/** The distinct API-key variables of ai.models that the .env text does not set. */
export function missingAiKeys(
  config: IE2eConfig,
  envText: string
): IMissingAiKey[] {
  const rolesByVariable = new Map<string, string[]>();
  for (const [role, model] of Object.entries(config.ai?.models ?? {})) {
    if (model.key !== null) {
      rolesByVariable.set(model.key, [
        ...(rolesByVariable.get(model.key) ?? []),
        role,
      ]);
    }
  }
  return [...rolesByVariable]
    .filter(([variable]) => envValue(envText, variable) === null)
    .map(([variable, roles]) => ({ variable, roles }));
}
