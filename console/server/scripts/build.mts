import fs from "node:fs";
import { builtinModules, createRequire } from "node:module";
import path from "node:path";

// The nemo-qa-console package (pnpm console:build): the server compiled with SWC to CommonJS with
// decorator metadata (Nest's dependency injection reads it) into dist/, console/shared into
// dist/shared/, and the web app's build (console/web/dist) copied to public/. agent-run.mts and its
// siblings stay ES modules (.mjs), run by plain node. The engine is not copied: its imports become
// nemo-qa's (nemo-qa/internal/engine/…, the package's dist). The build fails on an import that
// leaves dist/ or a package the manifest does not depend on.

const SERVER = path.resolve(import.meta.dirname, "..");
const REPO = path.resolve(SERVER, "..", "..");
const ENGINE = path.join(REPO, "engine");
const SHARED = path.join(REPO, "console", "shared");
const WEB_DIST = path.join(REPO, "console", "web", "dist");
const DIST = path.join(SERVER, "dist");
const PUBLIC = path.join(SERVER, "public");
const ENGINE_PACKAGE = "nemo-qa/internal/engine";
const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "public"]);
const SKIPPED_FILES = [/\.unit\.mts$/, /\.d\.ts$/, /^scripts\/build\.mts$/];

const require = createRequire(import.meta.url);
const swc: typeof import("@swc/core") = require("@swc/core");

interface ISource {
  file: string;
  out: string;
  esm: boolean;
}

function sourcesIn(folder: string, outFolder: string): ISource[] {
  const found: ISource[] = [];
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) {
          walk(full);
        }
        continue;
      }
      const relative = path.relative(folder, full).split(path.sep).join("/");
      if (
        !/\.m?ts$/.test(entry.name) ||
        SKIPPED_FILES.some((pattern) => pattern.test(relative))
      ) {
        continue;
      }
      const esm = entry.name.endsWith(".mts");
      found.push({
        file: full,
        out: path.join(
          outFolder,
          relative.replace(/\.m?ts$/, esm ? ".mjs" : ".js")
        ),
        esm,
      });
    }
  };
  walk(folder);
  return found;
}

// The source file a relative import names: as written (.mts, .json), else with .ts or /index.ts.
function sourceOf(from: string, specifier: string): string {
  const target = path.resolve(path.dirname(from), specifier);
  for (const candidate of [
    target,
    `${target}.ts`,
    path.join(target, "index.ts"),
  ]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  throw new Error(
    `${path.relative(REPO, from)}: cannot find the import "${specifier}"`
  );
}

// What a compiled file's import of `target` (a source file) is.
function rewritten(source: ISource, target: string): string {
  const extension = path.extname(target);
  if (target.startsWith(`${ENGINE}${path.sep}`)) {
    const relative = path
      .relative(ENGINE, target)
      .split(path.sep)
      .join("/")
      .replace(/\.(m?ts|json)$/, "");
    const suffix =
      extension === ".mts" ? ".mjs" : extension === ".json" ? ".json" : "";
    return `${ENGINE_PACKAGE}/${relative}${suffix}`;
  }
  const outTarget = target.startsWith(`${SHARED}${path.sep}`)
    ? path.join(DIST, "shared", path.relative(SHARED, target))
    : path.join(DIST, path.relative(SERVER, target));
  if (!outTarget.startsWith(`${DIST}${path.sep}`)) {
    throw new Error(
      `${path.relative(REPO, source.file)}: "${path.relative(
        REPO,
        target
      )}" is outside the console and the engine`
    );
  }
  const compiled =
    extension === ".mts"
      ? outTarget.replace(/\.mts$/, ".mjs")
      : extension === ".ts"
      ? outTarget.replace(/\.ts$/, ".js")
      : outTarget;
  let relative = path
    .relative(path.dirname(source.out), compiled)
    .split(path.sep)
    .join("/");
  if (!relative.startsWith(".")) {
    relative = `./${relative}`;
  }
  // CommonJS finds .js itself; an ES module names the file.
  return source.esm || extension !== ".ts"
    ? relative
    : relative.replace(/\.js$/, "");
}

const SPECIFIER =
  /(\brequire\(|\bimport\(|\bfrom\s+|^import\s+)(["'])([^"']+)\2/gm;

function rewriteImports(source: ISource, code: string): string {
  return code.replace(
    SPECIFIER,
    (match, before: string, quote: string, specifier: string) =>
      specifier.startsWith(".")
        ? `${before}${quote}${rewritten(
            source,
            sourceOf(source.file, specifier)
          )}${quote}`
        : match
  );
}

function compile(source: ISource): void {
  const { code } = swc.transformFileSync(source.file, {
    swcrc: false,
    configFile: false,
    sourceMaps: false,
    isModule: true,
    jsc: {
      parser: { syntax: "typescript", decorators: true },
      transform: { legacyDecorator: true, decoratorMetadata: true },
      target: "es2022",
      keepClassNames: true,
    },
    module: source.esm ? { type: "es6" } : { type: "commonjs" },
  });
  fs.mkdirSync(path.dirname(source.out), { recursive: true });
  fs.writeFileSync(source.out, rewriteImports(source, code));
}

// Every import of the build: inside dist/, a Node module, nemo-qa's or a package the manifest has.
function checkImports(files: string[]): void {
  const manifest: { dependencies?: Record<string, string> } = JSON.parse(
    fs.readFileSync(path.join(SERVER, "package.json"), "utf8")
  );
  const dependencies = new Set(Object.keys(manifest.dependencies ?? {}));
  const builtins = new Set(builtinModules);
  const problems: string[] = [];
  for (const file of files) {
    const code = fs.readFileSync(file, "utf8");
    for (const match of code.matchAll(SPECIFIER)) {
      const specifier = match[3] ?? "";
      if (specifier.startsWith(".")) {
        const target = path.resolve(path.dirname(file), specifier);
        if (
          !target.startsWith(`${DIST}${path.sep}`) ||
          ![target, `${target}.js`].some((candidate) =>
            fs.existsSync(candidate)
          )
        ) {
          problems.push(`${path.relative(SERVER, file)}: ${specifier}`);
        }
        continue;
      }
      const bare = specifier.replace(/^node:/, "");
      const name = specifier.startsWith("@")
        ? specifier.split("/").slice(0, 2).join("/")
        : specifier.split("/")[0] ?? specifier;
      if (
        !builtins.has(bare) &&
        !builtins.has(name) &&
        !dependencies.has(name)
      ) {
        problems.push(
          `${path.relative(SERVER, file)}: ${specifier} (not a dependency)`
        );
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `imports the package cannot resolve:\n  ${problems.join("\n  ")}`
    );
  }
}

if (!fs.existsSync(path.join(WEB_DIST, "index.html"))) {
  throw new Error(
    "console/web/dist has no build: pnpm --dir console/web build first"
  );
}
fs.rmSync(DIST, { recursive: true, force: true });
fs.rmSync(PUBLIC, { recursive: true, force: true });
const sources = [
  ...sourcesIn(SERVER, DIST),
  ...sourcesIn(SHARED, path.join(DIST, "shared")),
];
for (const source of sources) {
  compile(source);
}
checkImports(sources.map((source) => source.out));

const main = path.join(DIST, "main.js");
fs.writeFileSync(main, `#!/usr/bin/env node\n${fs.readFileSync(main, "utf8")}`);
fs.chmodSync(main, 0o755);
fs.cpSync(WEB_DIST, PUBLIC, { recursive: true });
console.log(
  `Built ${path.relative(REPO, DIST)}/ (${
    sources.length
  } files) and ${path.relative(REPO, PUBLIC)}/`
);
