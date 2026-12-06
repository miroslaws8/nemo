import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

// pnpm pack:packages: both packages as npm ships them, into packed/ (git-ignored): nemo-qa-<v>.tgz and
// nemo-qa-console-<v>.tgz. Build them first (pnpm build && pnpm console:build). In this repository
// the console depends on nemo-qa through `link:../..`; its tarball must name the exact version, so
// the console's package.json gets it for the pack and its own text back afterwards (also on
// Ctrl-C). The release publishes these tarballs (.github/workflows/release.yml), the image installs
// them before a release (Dockerfile) and ci/pack-smoke.sh installs them as a user would.

const ROOT = path.resolve(import.meta.dirname, "..");
const CONSOLE = path.join(ROOT, "console", "server");
const PACKED = path.join(ROOT, "packed");
const CONSOLE_MANIFEST = path.join(CONSOLE, "package.json");
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";

// What each package must have been built into before it is packed.
const BUILT = [
  { file: path.join(ROOT, "dist", "engine", "cli.js"), build: "pnpm build" },
  {
    file: path.join(CONSOLE, "dist", "main.js"),
    build: "pnpm console:build",
  },
  {
    file: path.join(CONSOLE, "public", "index.html"),
    build: "pnpm console:build",
  },
];

// A manifest is rewritten from its own parsed object, so its keys keep their order.
const manifestObjectSchema = z.record(z.string(), z.unknown());
const manifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  dependencies: z.record(z.string(), z.string()).optional(),
});

function readManifest(file: string): z.infer<typeof manifestSchema> {
  return manifestSchema.parse(JSON.parse(fs.readFileSync(file, "utf8")));
}

const packOutputSchema = z.array(z.object({ filename: z.string() })).length(1);
// npm without the npm_config_* settings pnpm hands its scripts (npm warns about pnpm's own).
const NPM_ENVIRONMENT = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("npm_config_"))
);

function pack(folder: string): string {
  const output = execFileSync(
    NPM,
    ["pack", "--pack-destination", PACKED, "--json"],
    { cwd: folder, encoding: "utf8", env: NPM_ENVIRONMENT }
  );
  const [packed] = packOutputSchema.parse(JSON.parse(output));
  if (packed === undefined) {
    throw new Error(`npm pack in ${folder} named no tarball`);
  }
  return path.join(PACKED, path.basename(packed.filename));
}

function main(): void {
  const missing = BUILT.filter((built) => !fs.existsSync(built.file));
  if (missing.length > 0) {
    throw new Error(
      `not built: ${missing
        .map((built) => path.relative(ROOT, built.file))
        .join(", ")} (run ${[
        ...new Set(missing.map((built) => built.build)),
      ].join(" && ")})`
    );
  }
  const engine = readManifest(path.join(ROOT, "package.json"));
  const originalText = fs.readFileSync(CONSOLE_MANIFEST, "utf8");
  const consoleManifest = readManifest(CONSOLE_MANIFEST);
  if (consoleManifest.version !== engine.version) {
    throw new Error(
      `nemo-qa is ${engine.version} and nemo-qa-console ${consoleManifest.version}: both share one version (pnpm release <version>)`
    );
  }

  const restore = (): void => {
    fs.writeFileSync(CONSOLE_MANIFEST, originalText);
  };
  const interrupted = (): void => {
    restore();
    process.exit(130);
  };
  process.once("SIGINT", interrupted);
  process.once("SIGTERM", interrupted);

  fs.rmSync(PACKED, { recursive: true, force: true });
  fs.mkdirSync(PACKED, { recursive: true });
  const tarballs = [pack(ROOT)];
  try {
    fs.writeFileSync(
      CONSOLE_MANIFEST,
      `${JSON.stringify(
        {
          ...manifestObjectSchema.parse(JSON.parse(originalText)),
          dependencies: {
            ...consoleManifest.dependencies,
            [engine.name]: engine.version,
          },
        },
        null,
        2
      )}\n`
    );
    tarballs.push(pack(CONSOLE));
  } finally {
    restore();
    process.removeListener("SIGINT", interrupted);
    process.removeListener("SIGTERM", interrupted);
  }
  for (const tarball of tarballs) {
    console.log(path.relative(ROOT, tarball));
  }
}

main();
