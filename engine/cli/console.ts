import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { z } from "zod";
import type { IInstalledConsole, IProcessCommand } from "../types";

// `nemo console`: the QA console (the nemo-qa-console package) for this project. The project's own
// nemo-qa-console runs when its version is this nemo-qa's (both packages always share one);
// otherwise npx fetches that exact version. The console gets the project (QA_CONSOLE_PROJECT) and
// the person's arguments (--port, --check).

const manifestSchema = z.object({ version: z.string() });

/** The nemo-qa-console a project resolves (its node_modules or above); null: none. */
export function installedConsole(root: string): IInstalledConsole | null {
  try {
    const manifest = createRequire(path.join(root, "package.json")).resolve(
      "nemo-qa-console/package.json"
    );
    const { version } = manifestSchema.parse(
      JSON.parse(fs.readFileSync(manifest, "utf8"))
    );
    return { root: path.dirname(manifest), version };
  } catch {
    return null;
  }
}

/** The command that starts the console of `version` for the project at `root`. */
export function consoleCommand(
  argv: readonly string[],
  root: string,
  installed: IInstalledConsole | null,
  version: string,
  env: NodeJS.ProcessEnv = process.env
): IProcessCommand {
  const environment = { ...env, QA_CONSOLE_PROJECT: root, NEMO_ROOT: root };
  if (installed !== null && installed.version === version) {
    return {
      program: process.execPath,
      args: [path.join(installed.root, "dist", "main.js"), ...argv],
      cwd: root,
      env: environment,
    };
  }
  return {
    program: process.platform === "win32" ? "npx.cmd" : "npx",
    args: ["-y", `nemo-qa-console@${version}`, ...argv],
    cwd: root,
    env: environment,
  };
}
