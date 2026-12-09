import { ref } from "vue";
import type { ITestStart } from "@/types";

// Dialogs more than one place opens.

// What the next "New run" dialog starts as, by kind: an agent check of a skill, on a branch (null:
// the environment's), or a tests run with a branch's YAML file (its path under tests/) picked.
interface INewRunPresets {
  agent: { skill: string; branch: string | null };
  tests: { path: string };
}

export type INewRunPresetKind = keyof INewRunPresets;

/** A preset of one kind (by default, of any). */
export type INewRunPreset<Kind extends INewRunPresetKind = INewRunPresetKind> =
  {
    [Each in Kind]: { kind: Each } & INewRunPresets[Each];
  }[Kind];

export const newRunOpen = ref(false);
// A skill written by AI from a description, for the skill's form to open on (taken once).
export const skillStart = ref<{ name: string; yaml: string } | null>(null);
// A test an agent run crystallized, for the test editor to open on (taken once).
export const testStart = ref<ITestStart | null>(null);
/** The environment the next "New run" dialog starts on (null: its own default). */
export const newRunEnvironment = ref<string | null>(null);
export const newRunPreset = ref<INewRunPreset | null>(null);

export function openNewRun(
  environment: string | null = null,
  preset: INewRunPreset | null = null
): void {
  newRunEnvironment.value = environment;
  newRunPreset.value = preset;
  newRunOpen.value = true;
}

/** The sidebar as a sheet, below `md` (the page bar's menu button opens it). */
export const navOpen = ref(false);
