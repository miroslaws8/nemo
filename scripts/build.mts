import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

// pnpm build: the engine (its CI scripts included) compiled to CommonJS in dist/, as nemo-qa ships it.
// The engine's .mts files stay ES modules (.mjs). Files the package reads from its root (scaffolds,
// Hermes's shared files, examples) are not copied: see `files` in package.json.

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "dist");
// What the engine reads beside its code at run time.
const ASSETS = ["engine/console-protocol.json"];
const CLI = path.join(DIST, "engine", "cli.js");

const require = createRequire(import.meta.url);

fs.rmSync(DIST, { recursive: true, force: true });
execFileSync(
  process.execPath,
  [require.resolve("typescript/bin/tsc"), "-p", "tsconfig.build.json"],
  { cwd: ROOT, stdio: "inherit" }
);
for (const asset of ASSETS) {
  const target = path.join(DIST, asset);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(ROOT, asset), target);
}
if (fs.existsSync(CLI)) {
  fs.chmodSync(CLI, 0o755);
}
console.log(`Built ${path.relative(ROOT, DIST)}/`);
