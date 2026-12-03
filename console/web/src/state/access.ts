import {
  hasRole,
  roleFor,
  SKILL_EDITOR,
  TEST_EDITOR,
  TEST_PROMOTER,
  TRACKER_EDITOR,
} from "@shared/access";
import type { ICiPipeline, IRole } from "@shared/types";
import type { IPermission } from "@/types";
import { consoleConfig, isGuarded } from "./config";
import { me } from "./session";

// What the person in this tab may do, by the rule the server enforces (console/shared/access.ts).
// A button they may not use is greyed out and says why. Read inside computed() to stay current.

const ALLOWED: IPermission = { allowed: true, reason: null };

// Until the environments are known, every one counts as guarded.
function guarded(environment: string): boolean {
  return consoleConfig.value === null || isGuarded(environment);
}

function permits(needed: IRole, what: string): IPermission {
  const role = me.value?.role ?? null;
  if (role === null) {
    return { allowed: false, reason: "Sign in first." };
  }
  return hasRole(role, needed)
    ? ALLOWED
    : {
        allowed: false,
        reason: `${what} needs the ${needed} role; yours is ${role}.`,
      };
}

/** Starting runs at all (some environment may still need more). */
export function mayStartRuns(): IPermission {
  return permits("runner", "Starting runs");
}

/** Starting a run while CI runs hold its environment, instead of waiting for them. */
export function mayRunAlongsideCi(): IPermission {
  return permits("operator", "Starting a run alongside CI");
}

/** Running, stopping, retrying and cleaning up on an environment. */
export function mayActOn(environment: string): IPermission {
  return permits(
    roleFor("act", guarded(environment)),
    `Running tests on ${environment}`
  );
}

/** Opening the reports, traces and attachments of an environment's runs. */
export function mayReadFilesOf(environment: string): IPermission {
  return permits(
    roleFor("read", guarded(environment)),
    `Opening the reports and traces of ${environment} runs`
  );
}

/** Adding an agent test (a skill), and giving one a new version. */
export function mayEditSkills(): IPermission {
  return skillStorePermits("Adding and replacing agent tests");
}

/** Making a stored agent test's version the one prod runs. */
export function mayPromoteSkills(): IPermission {
  return skillStorePermits("Promoting an agent test to prod");
}

// The skill editor's role, where this console writes its agent tests (a local console reading the
// skill store does not).
function skillStorePermits(what: string): IPermission {
  const store = consoleConfig.value?.skillStore;
  if (store !== undefined && !store.editable) {
    return {
      allowed: false,
      reason: `${store.reason ?? "This console does not write agent tests"}.`,
    };
  }
  return permits(SKILL_EDITOR, what);
}

/** Writing a test in the console's store, and giving one a new version. */
export function mayEditTests(): IPermission {
  return testStorePermits(TEST_EDITOR, "Writing tests");
}

/** Making a stored test's version the one prod runs, and deleting a stored test. */
export function mayPromoteTests(): IPermission {
  return testStorePermits(TEST_PROMOTER, "Promoting and deleting tests");
}

function testStorePermits(role: IRole, what: string): IPermission {
  const store = consoleConfig.value?.testStore;
  if (store !== undefined && !store.editable) {
    return {
      allowed: false,
      reason: `${store.reason ?? "This console does not write tests"}.`,
    };
  }
  return permits(role, what);
}

/** Changing an issue tracker's format (its template), and previewing one not saved yet. */
export function mayEditTrackers(): IPermission {
  return permits(TRACKER_EDITOR, "Changing the issue format");
}

/** A draft from a run's failure with the saved format (a run's environment may take more). */
export function mayDraftIssues(): IPermission {
  return permits("runner", "Drafting issues");
}

/** Drafting and filing an issue from a failure of a run on an environment. */
export function mayFileIssuesOn(environment: string): IPermission {
  return permits(
    roleFor("act", guarded(environment)),
    `Filing issues from ${environment} runs`
  );
}

/** Stopping, rerunning and cleaning up after a CI pipeline. */
export function mayActOnPipeline(pipeline: ICiPipeline): IPermission {
  return permits(
    roleFor("act", pipeline.guardedEnv !== null),
    `Acting on ${pipeline.guardedEnv ?? pipeline.env ?? "this"} pipelines`
  );
}

/** Why a permission is refused, for a greyed-out control (null: it is not). */
export function refusalOf(permission: IPermission): string | null {
  return permission.allowed ? null : permission.reason;
}
