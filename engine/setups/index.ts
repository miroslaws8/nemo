import { plugins } from "../plugins";
import type { IPlugins, IRegisteredSetup } from "../types";

/**
 * Names usable in a suite's `setup:` list; they run in order before each test. None ship: a setup
 * creates or finds the app's own records through its API, so each app writes its own with
 * defineSetup(...) and lists it in nemo.plugins.ts → setups (docs/guide.md → Setups).
 */
export function setups(
  source: IPlugins = plugins()
): readonly IRegisteredSetup[] {
  return source.setups;
}

/** The setup of a name, or undefined when nobody registered it. */
export function setupByName(
  name: string,
  source: IPlugins = plugins()
): IRegisteredSetup | undefined {
  return setups(source).find((setup) => setup.name === name);
}
