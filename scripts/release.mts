import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// pnpm release <version> [--dry]: one version for both packages. It sets `version` in package.json
// (nemo-qa) and console/server/package.json (nemo-qa-console), the Dockerfile's NEMO_VERSION, the
// nemo-qa the GitHub Action runs by default (check/action.yml) and server.json's (the MCP
// Registry's entry: its version and its nemo-qa package's), then reads them back and
// checks they agree. The console's dependency on nemo-qa stays `link:../..` here (its
// lockfile and this repository's own installs need it); `pnpm pack:packages` writes the exact version into
// the tarball, which is what is published. examples/demo keeps its links. --dry prints the
// changes and writes nothing. Then: commit, tag v<version> and push the tag
// (.github/workflows/release.yml publishes).

const ROOT = path.resolve(import.meta.dirname, "..");
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const MANIFESTS = [
  "package.json",
  path.join("console", "server", "package.json"),
];
const DOCKERFILE = "Dockerfile";
const NEMO_VERSION_PATTERN = /^ARG NEMO_VERSION=(\S+)$/m;
const ACTION = path.join("check", "action.yml");
// The action's `version` input: its default, marked so that nothing else matches.
const ACTION_VERSION_COMMENT = "# nemo-qa's version: pnpm release sets it";
const ACTION_VERSION_PATTERN =
  /^( +default: )"([^"\n]+)" # nemo-qa's version: pnpm release sets it$/m;
const CONSOLE_DEPENDENCY = "nemo-qa";
// The MCP Registry's entry (`nemo mcp`): its version and its npm package's follow the release.
const SERVER_JSON = "server.json";
const ENGINE_PACKAGE = "nemo-qa";
const serverJsonSchema = z.object({
  version: z.string(),
  packages: z
    .array(z.object({ identifier: z.string(), version: z.string() }))
    .default([]),
});
const packageObjectSchema = z.record(z.string(), z.unknown());

// A manifest is rewritten from its own parsed object, so its keys keep their order.
const manifestObjectSchema = z.record(z.string(), z.unknown());
const manifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  dependencies: z.record(z.string(), z.string()).optional(),
});

interface IChange {
  file: string;
  from: string;
  to: string;
  text: string;
}

function manifestChange(file: string, version: string): IChange {
  const raw = manifestObjectSchema.parse(
    JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"))
  );
  const manifest = manifestSchema.parse(raw);
  return {
    file,
    from: manifest.version,
    to: version,
    text: `${JSON.stringify({ ...raw, version }, null, 2)}\n`,
  };
}

function dockerfileChange(version: string): IChange {
  const text = fs.readFileSync(path.join(ROOT, DOCKERFILE), "utf8");
  const current = text.match(NEMO_VERSION_PATTERN)?.[1];
  if (current === undefined) {
    throw new Error(`${DOCKERFILE}: no \`ARG NEMO_VERSION=<version>\` line`);
  }
  return {
    file: DOCKERFILE,
    from: current,
    to: version,
    text: text.replace(NEMO_VERSION_PATTERN, `ARG NEMO_VERSION=${version}`),
  };
}

function actionChange(version: string): IChange {
  const text = fs.readFileSync(path.join(ROOT, ACTION), "utf8");
  const match = text.match(ACTION_VERSION_PATTERN);
  if (match === null) {
    throw new Error(
      `${ACTION}: no \`default: "<version>" ${ACTION_VERSION_COMMENT}\` line`
    );
  }
  return {
    file: ACTION,
    from: match[2] ?? "",
    to: version,
    text: text.replace(
      ACTION_VERSION_PATTERN,
      `$1"${version}" ${ACTION_VERSION_COMMENT}`
    ),
  };
}

function serverJsonChange(version: string): IChange {
  const raw = manifestObjectSchema.parse(
    JSON.parse(fs.readFileSync(path.join(ROOT, SERVER_JSON), "utf8"))
  );
  const current = serverJsonSchema.parse(raw);
  const packages = z
    .array(packageObjectSchema)
    .default([])
    .parse(raw.packages)
    .map((entry) =>
      entry.identifier === ENGINE_PACKAGE ? { ...entry, version } : entry
    );
  return {
    file: SERVER_JSON,
    from: current.version,
    to: version,
    text: `${JSON.stringify({ ...raw, version, packages }, null, 2)}\n`,
  };
}

// server.json's version and its nemo-qa package's, at `version`.
function serverJsonProblems(root: string, version: string): string[] {
  const file = path.join(root, SERVER_JSON);
  if (!fs.existsSync(file)) {
    return [`${SERVER_JSON} is missing (the MCP Registry's entry)`];
  }
  const entry = serverJsonSchema.parse(
    JSON.parse(fs.readFileSync(file, "utf8"))
  );
  const engine = entry.packages.find(
    (candidate) => candidate.identifier === ENGINE_PACKAGE
  );
  return [
    ...(entry.version === version
      ? []
      : [`${SERVER_JSON}: ${entry.version}, not ${version}`]),
    ...(engine === undefined
      ? [`${SERVER_JSON}: no ${ENGINE_PACKAGE} package`]
      : engine.version === version
      ? []
      : [
          `${SERVER_JSON}: ${ENGINE_PACKAGE} package ${engine.version}, not ${version}`,
        ]),
  ];
}

function readManifest(
  root: string,
  file: string
): z.infer<typeof manifestSchema> {
  return manifestSchema.parse(
    JSON.parse(fs.readFileSync(path.join(root, file), "utf8"))
  );
}

// The console's dependency on nemo-qa stays a link here; null: it is (or this is not the console).
function linkProblem(
  file: string,
  manifest: z.infer<typeof manifestSchema>
): string | null {
  const dependency = manifest.dependencies?.[CONSOLE_DEPENDENCY];
  if (
    manifest.name !== "nemo-qa-console" ||
    (dependency !== undefined && dependency.startsWith("link:"))
  ) {
    return null;
  }
  return `${file}: ${CONSOLE_DEPENDENCY} is "${String(
    dependency
  )}", keep "link:../.." (pnpm pack:packages writes the exact version)`;
}

// The version a manifest has, and the console's dependency on nemo-qa when it is the console's.
function manifestProblems(
  root: string,
  file: string,
  version: string
): string[] {
  const manifest = readManifest(root, file);
  const problems =
    manifest.version === version
      ? []
      : [`${file}: ${manifest.version}, not ${version}`];
  const link = linkProblem(file, manifest);
  return link === null ? problems : [...problems, link];
}

/**
 * What disagrees with `version` in the files under `root` as they are now: both manifests, the
 * Dockerfile, the action's default nemo-qa and server.json at that version, and the console's dependency on
 * nemo-qa a link (the exact version is pnpm pack:packages's to write).
 */
export function versionProblems(root: string, version: string): string[] {
  const problems = MANIFESTS.flatMap((file) =>
    manifestProblems(root, file, version)
  );
  const dockerfile = fs.readFileSync(path.join(root, DOCKERFILE), "utf8");
  const current = dockerfile.match(NEMO_VERSION_PATTERN)?.[1];
  if (current === undefined) {
    problems.push(`${DOCKERFILE}: no \`ARG NEMO_VERSION=<version>\` line`);
  } else if (current !== version) {
    problems.push(`${DOCKERFILE}: ${current}, not ${version}`);
  }
  const action = fs
    .readFileSync(path.join(root, ACTION), "utf8")
    .match(ACTION_VERSION_PATTERN)?.[2];
  if (action === undefined) {
    problems.push(
      `${ACTION}: no \`default: "<version>" ${ACTION_VERSION_COMMENT}\` line`
    );
  } else if (action !== version) {
    problems.push(`${ACTION}: ${action}, not ${version}`);
  }
  return [...problems, ...serverJsonProblems(root, version)];
}

function main(argv: string[]): number {
  const dry = argv.includes("--dry");
  const version = argv.find((argument) => !argument.startsWith("--"));
  if (version === undefined || !VERSION_PATTERN.test(version)) {
    console.error("Usage: pnpm release <version> [--dry]   (e.g. 0.2.0)");
    return 2;
  }
  const changes = [
    ...MANIFESTS.map((file) => manifestChange(file, version)),
    dockerfileChange(version),
    actionChange(version),
    serverJsonChange(version),
  ];
  const notLinked = MANIFESTS.flatMap(
    (file) => linkProblem(file, readManifest(ROOT, file)) ?? []
  );
  if (notLinked.length > 0) {
    console.error(`✗ ${notLinked.join("\n✗ ")}`);
    return 1;
  }
  for (const change of changes) {
    console.log(
      change.from === change.to
        ? `  ${change.file}: ${change.to} (unchanged)`
        : `  ${change.file}: ${change.from} → ${change.to}`
    );
  }
  if (dry) {
    console.log("--dry: nothing written");
    return 0;
  }
  for (const change of changes) {
    fs.writeFileSync(path.join(ROOT, change.file), change.text);
  }
  // Read back: what was written is what a release tags.
  const problems = versionProblems(ROOT, version);
  if (problems.length > 0) {
    console.error(`✗ ${problems.join("\n✗ ")}`);
    return 1;
  }
  const major = `v${version.split(".")[0] ?? ""}`;
  console.log(
    [
      `Both packages are ${version}. Next:`,
      `  git add ${changes.map((change) => change.file).join(" ")}`,
      `  git commit -m "Release ${version}"`,
      `  git tag v${version} && git push origin v${version}`,
      `  git tag -f ${major} && git push -f origin ${major}   (the action's tag: check@${major})`,
      `  pnpm action:repo ../nemo-check   (the action for GitHub Marketplace: it prints its tags)`,
    ].join("\n")
  );
  return 0;
}

// Run as `pnpm release`, not when a test imports it.
if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = main(process.argv.slice(2));
}
