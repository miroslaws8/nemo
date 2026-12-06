import fs from "node:fs";
import Module from "node:module";
import path from "node:path";

// A project's nemo.plugins.ts imports "nemo-qa". The console runs it as its own code (cleanups,
// recordings, a working tree's runs); in a project with no node_modules of its own (one baked into
// an image FROM the console's), that import resolves to the console's own nemo-qa: the
// node_modules folder holding it goes on NODE_PATH, which Node searches after a project's own
// node_modules, for this process and the children that get the console's environment. A server's
// runs get their snapshot's packages and an environment of their own (runner-env.ts), never this.

/** The node_modules folder the console's nemo-qa is found in (as the console resolves it). */
export function ownModulesFolder(): string | null {
  const folders = require.resolve.paths("nemo-qa") ?? [];
  return (
    folders.find((folder) =>
      fs.existsSync(path.join(folder, "nemo-qa", "package.json"))
    ) ?? null
  );
}

/** Puts the console's nemo-qa on NODE_PATH (once), for this process and its own children. */
export function shareOwnNemo(): void {
  const folder = ownModulesFolder();
  if (folder === null) {
    return;
  }
  const current = (process.env.NODE_PATH ?? "")
    .split(path.delimiter)
    .filter((entry) => entry !== "");
  if (current.includes(folder)) {
    return;
  }
  process.env.NODE_PATH = [...current, folder].join(path.delimiter);
  // Node reads NODE_PATH once at start: read it again for this process's own requires.
  const initPaths: unknown = Reflect.get(Module, "_initPaths");
  if (typeof initPaths === "function") {
    initPaths.call(Module);
  }
}
