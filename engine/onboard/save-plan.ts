import { addEnvironment } from "./config-environment";
import { setEnvValue } from "./env-file";
import type { INewEnvironment } from "../types";

/** The two texts a new environment changes: e2e.config.yaml and .env. */
export interface ISavePlan {
  configText: string;
  envText: string;
}

/**
 * Computes both new texts before anything is written: throws (with a readable message) when the
 * config rejects the environment or .env rejects a value, so the caller writes nothing.
 */
export function planEnvironmentSave(
  configText: string,
  envText: string,
  name: string,
  settings: INewEnvironment,
  secrets: ReadonlyMap<string, string>
): ISavePlan {
  const newConfig = addEnvironment(configText, name, settings);
  let newEnv = envText;
  for (const [variable, value] of secrets) {
    newEnv = setEnvValue(newEnv, variable, value);
  }
  return { configText: newConfig, envText: newEnv };
}
