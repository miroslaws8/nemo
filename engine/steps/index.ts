import { plugins } from "../plugins";
import type { IPlugins, IRegisteredStep } from "../types";
import { agentStep } from "./agent";
import { aiCheckStep } from "./ai-check";
import {
  expectHiddenStep,
  expectNoErrorsStep,
  expectStep,
  expectVisibleStep,
} from "./assertions";
import { clickStep, fillStep, pressStep } from "./interaction";
import { expectFitsWidthStep } from "./layout";
import { expectUrlStep, gotoStep } from "./navigation";
import { trackStep } from "./track";

/** The steps that ship. A new keyword = a new defineStep(...) added here. */
export const BUILT_IN_STEPS: readonly IRegisteredStep[] = [
  gotoStep,
  expectUrlStep,
  clickStep,
  fillStep,
  pressStep,
  expectStep,
  expectVisibleStep,
  expectHiddenStep,
  expectNoErrorsStep,
  expectFitsWidthStep,
  aiCheckStep,
  agentStep,
  trackStep,
];

interface IStepRegistry {
  source: IPlugins;
  list: readonly IRegisteredStep[];
  byKeyword: ReadonlyMap<string, IRegisteredStep>;
}

let registry: IStepRegistry | null = null;

function buildRegistry(source: IPlugins): IStepRegistry {
  const builtIn = new Set(BUILT_IN_STEPS.map((step) => step.keyword));
  for (const step of source.steps) {
    if (builtIn.has(step.keyword)) {
      throw new Error(
        `${source.file ?? "nemo.plugins.ts"}: step "${
          step.keyword
        }" is already a built-in step`
      );
    }
  }
  const list = [...BUILT_IN_STEPS, ...source.steps];
  return {
    source,
    list,
    byKeyword: new Map(list.map((step) => [step.keyword, step])),
  };
}

function registryOf(source: IPlugins): IStepRegistry {
  if (registry === null || registry.source !== source) {
    registry = buildRegistry(source);
  }
  return registry;
}

/** Every YAML step keyword: the ones that ship, then the project's (nemo.plugins.ts → steps). */
export function steps(
  source: IPlugins = plugins()
): readonly IRegisteredStep[] {
  return registryOf(source).list;
}

/** The step of a keyword, or undefined when there is none. */
export function stepByKeyword(
  keyword: string,
  source: IPlugins = plugins()
): IRegisteredStep | undefined {
  return registryOf(source).byKeyword.get(keyword);
}
