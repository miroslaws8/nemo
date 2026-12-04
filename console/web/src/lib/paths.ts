import type { ISkillOrigin } from "@shared/types";
import type { ITestKind } from "@/types";

// URLs of the console's pages and of a run's files, report and traces (served by console/server).

function runBase(runId: string): string {
  return `/runs/${encodeURIComponent(runId)}`;
}

/** The app's page of a run. */
export function runPath(runId: string): string {
  return runBase(runId);
}

/** A commit's page from the console's template ({sha}), or null when it has none. */
export function commitUrl(template: string | null, sha: string): string | null {
  return template === null ? null : template.replace("{sha}", sha);
}

/** The Tests page's agent tests, on a branch (null: the environment's). */
export function agentTestsPath(ref: string | null = null): string {
  return testsPath({ kind: "agent", ref });
}

/**
 * An agent test's page. `origin` "console" picks a stored one that a repo one of the same name
 * shadows on that branch; `ref` the branch its repo agent tests come from.
 */
export function agentTestPath(
  name: string,
  origin: ISkillOrigin | null = null,
  ref: string | null = null
): string {
  const query = new URLSearchParams();
  if (origin === "console") {
    query.set("origin", origin);
  }
  if (ref !== null) {
    query.set("ref", ref);
  }
  const search = query.toString();
  return `/tests/agent/${encodeURIComponent(name)}${
    search === "" ? "" : `?${search}`
  }`;
}

/** Where a new test starts: the editor; `kind` "agent" a new agent test (its own pages). */
export function newTestPath(kind: ITestKind | null = null): string {
  return kind === null
    ? "/tests/new"
    : `/tests/new?${new URLSearchParams({ kind })}`;
}

/** Where a new agent test starts: a description, a template, a copy or a file. */
export function newAgentTestPath(): string {
  return "/tests/new/agent";
}

/** Where a skill.yaml file becomes a new agent test. */
export function uploadAgentTestPath(): string {
  return "/tests/new/agent/upload";
}

/** The form a new agent test is made in: from a template, from a copy of one, or blank. */
export function composeAgentTestPath(
  start: { template: string } | { from: string; origin: ISkillOrigin | null }
): string {
  const query = new URLSearchParams(
    "template" in start
      ? { template: start.template }
      : start.origin === null
      ? { from: start.from }
      : { from: start.from, origin: start.origin }
  );
  return `/tests/new/agent/form?${query}`;
}

/** The agent test form opening on one AI wrote (state/dialogs.ts skillStart carries it). */
export function writtenAgentTestPath(): string {
  return "/tests/new/agent/form";
}

/** Where an agent test gets a new version. */
export function replaceAgentTestPath(name: string): string {
  return `/tests/agent/${encodeURIComponent(name)}/replace`;
}

/** POST: deletes a skill from where this console keeps them. */
export function deleteSkillUrl(name: string): string {
  return `/api/skills/${encodeURIComponent(name)}/delete`;
}

/** POST: makes a version of a stored skill the one prod runs. */
export function promoteSkillUrl(name: string): string {
  return `/api/skills/${encodeURIComponent(name)}/promote`;
}

/** A skill's skill.yaml to download: of a branch, or one version of a console skill. */
export function skillYamlUrl(
  name: string,
  options: {
    ref?: string | null;
    origin?: ISkillOrigin | null;
    version?: number | null;
  } = {}
): string {
  const query = new URLSearchParams();
  if (options.ref !== undefined && options.ref !== null) {
    query.set("ref", options.ref);
  }
  if (options.origin !== undefined && options.origin !== null) {
    query.set("origin", options.origin);
  }
  if (options.version !== undefined && options.version !== null) {
    query.set("version", String(options.version));
  }
  const search = query.toString();
  return `/api/skills/${encodeURIComponent(name)}/skill.yaml${
    search === "" ? "" : `?${search}`
  }`;
}

/** The Tests page: an environment (null: the remembered one), one kind or both, a branch's agent tests. */
export function testsPath(
  options: {
    env?: string | null;
    kind?: ITestKind | null;
    ref?: string | null;
  } = {}
): string {
  const query = new URLSearchParams();
  if (options.env !== undefined && options.env !== null) {
    query.set("env", options.env);
  }
  if (options.kind !== undefined && options.kind !== null) {
    query.set("kind", options.kind);
  }
  if (options.ref !== undefined && options.ref !== null) {
    query.set("ref", options.ref);
  }
  const search = query.toString();
  return search === "" ? "/tests" : `/tests?${search}`;
}

/** A stored test's page: its path under tests/ is one URL segment. */
export function testPath(testPath: string): string {
  return `/tests/view/${encodeURIComponent(testPath)}`;
}

/** The editor: a new test (null), or a new version of a stored one. */
export function editTestPath(testPath: string | null): string {
  return testPath === null
    ? "/tests/new"
    : `/tests/edit/${encodeURIComponent(testPath)}`;
}

/** The API of one stored test. */
export function testApiUrl(testPath: string, rest = ""): string {
  return `/api/tests/${encodeURIComponent(testPath)}${rest}`;
}

/** The CI pipelines' list. */
export function ciListPath(): string {
  return "/ci";
}

/** The app's page of a CI pipeline, by its build number. */
export function ciPath(number: number): string {
  return `/ci/${number}`;
}

export function runLogUrl(runId: string): string {
  return `/api/runs/${encodeURIComponent(runId)}/log`;
}

export function ciLogUrl(number: number, stepUuid: string): string {
  return `/api/ci/pipelines/${number}/steps/${encodeURIComponent(
    stepUuid
  )}/log`;
}

/** A file of a run (screenshot, trace, attachment), by its path relative to the run folder. */
export function runFileUrl(runId: string, relativePath: string): string {
  const encoded = relativePath.split("/").map(encodeURIComponent).join("/");
  return `${runBase(runId)}/files/${encoded}`;
}

/** Only the run folder's shots/ and artifacts/ are served. */
export function isServedRunFile(relativePath: string): boolean {
  return (
    relativePath.startsWith("shots/") || relativePath.startsWith("artifacts/")
  );
}

/** The run's HTML report, opened at one test when `testId` is given. */
export function reportUrl(runId: string, testId: string | null): string {
  const base = `${runBase(runId)}/report/`;
  return testId === null
    ? base
    : `${base}#?testId=${encodeURIComponent(testId)}`;
}

/** Playwright's trace viewer (shipped inside the run's HTML report) opening one trace. */
export function traceUrl(runId: string, tracePath: string): string {
  const trace = new URL(runFileUrl(runId, tracePath), window.location.origin);
  return `${runBase(runId)}/report/trace/index.html?trace=${encodeURIComponent(
    trace.href
  )}`;
}

/** The suite name a new test gets: the test file's name in words. */
export function suiteOf(path: string): string {
  const name =
    path
      .split("/")
      .at(-1)
      ?.replace(/\.test\.yaml$/, "") ?? "";
  const words = name.replace(/[-_]+/g, " ").trim();
  return words === "" ? "A new test" : words[0].toUpperCase() + words.slice(1);
}
