import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  playwrightCli,
  playwrightConfig,
  withEngineConfig,
} from "./cli/playwright";
import { PACKAGE_ROOT, packagePath } from "./paths";

// An installed nemo-qa: this process's own (PACKAGE_ROOT), or the copy a project folder resolves
// (a server console's snapshot of a commit, with its own lockfile). The console runs its own code
// (cleanups, recordings) with its own nemo-qa and a run's tests with the nemo-qa of the run's
// project, each with that install's Playwright and engine config.

// This file runs from the source (engine/installs.ts, through tsx: this repository) or the build.
const FROM_SOURCE = path.extname(__filename) === ".ts";

function requireIn(folder: string): NodeJS.Require {
  return createRequire(path.join(folder, "package.json"));
}

/** The root of the nemo-qa a folder resolves (its node_modules or a parent's); null: none. */
export function nemoRootOf(folder: string): string | null {
  try {
    return fs.realpathSync(
      path.dirname(requireIn(folder).resolve("nemo-qa/package.json"))
    );
  } catch {
    return null;
  }
}

/** The Playwright CLI of a nemo-qa install (the @playwright/test it depends on). */
export function playwrightCliOf(nemoRoot: string): string {
  return nemoRoot === PACKAGE_ROOT
    ? playwrightCli()
    : requireIn(nemoRoot).resolve("@playwright/test/cli");
}

/** The engine's Playwright config of a nemo-qa install. */
export function playwrightConfigOf(nemoRoot: string): string {
  return nemoRoot === PACKAGE_ROOT
    ? playwrightConfig()
    : path.join(nemoRoot, "dist", "engine", "playwright.config.js");
}

/** Node's arguments for `playwright <args>` of a nemo-qa install (`test` with its engine config). */
export function playwrightArgsOf(
  nemoRoot: string,
  args: readonly string[]
): string[] {
  return [
    playwrightCliOf(nemoRoot),
    ...withEngineConfig(args, playwrightConfigOf(nemoRoot)),
  ];
}

/** The console protocol a nemo-qa install speaks (engine/console-protocol.json, shipped). */
export function protocolFileOf(nemoRoot: string): string {
  return path.join(nemoRoot, "engine", "console-protocol.json");
}

/**
 * Node's arguments that run one of this nemo-qa's engine scripts (engine/scripts/<name>): the
 * source through tsx in this repository, else the build (dist/engine/scripts/<name>.js).
 */
export function engineScript(name: string): string[] {
  return FROM_SOURCE
    ? [
        "--import",
        pathToFileURL(require.resolve("tsx")).href,
        packagePath("engine", "scripts", `${name}.ts`),
      ]
    : [packagePath("dist", "engine", "scripts", `${name}.js`)];
}
