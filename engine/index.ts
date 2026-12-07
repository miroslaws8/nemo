// The public entry of nemo-qa: what a project's nemo.plugins.ts imports. Everything else is the
// engine's own (nemo-qa/internal/*, no promise between versions).
export { definePlugins } from "./plugins";
export { defineSetup } from "./setups/define-setup";
export { defineStep } from "./steps/define-step";
export { dataPrefix } from "./config";
// What a plugin's schemas and checks are written with, so a project installs neither itself (and
// gets the same instances the engine uses).
export { z } from "zod";
export { expect } from "@playwright/test";
export type { ApiClient } from "./api-client";
export type {
  IEnvironment,
  IOwnedRecord,
  IPluginParts,
  IPlugins,
  IRegisteredSetup,
  IRegisteredStep,
  IResourceGateway,
  IRunContext,
  ISetupDefinition,
  ISignInArgs,
  IStepDefinition,
} from "./types";
