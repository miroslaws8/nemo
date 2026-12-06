import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

// pnpm release <version> [--dry]: one version for both packages. It sets `version` in package.json
// (nemo-qa) and console/server/package.json (nemo-qa-console) and the Dockerfile's NEMO_VERSION,
// then checks the three agree. The console's dependency on nemo-qa stays `link:../..` here (its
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
const CONSOLE_DEPENDENCY = "nemo-qa";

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

// What must hold after the change: one version everywhere, and the console's dependency on
// nemo-qa a link (the exact version is pnpm pack:packages's to write).
function problemsAfter(changes: IChange[]): string[] {
  const problems = changes
    .filter((change) => change.to !== changes[0]?.to)
    .map((change) => `${change.file}: ${change.to}`);
  const consoleChange = changes.find((change) =>
    change.file.startsWith("console")
  );
  const dependency =
    consoleChange === undefined
      ? undefined
      : manifestSchema.parse(JSON.parse(consoleChange.text)).dependencies?.[
          CONSOLE_DEPENDENCY
        ];
  if (dependency !== undefined && !dependency.startsWith("link:")) {
    problems.push(
      `console/server/package.json: ${CONSOLE_DEPENDENCY} is "${dependency}", keep "link:../.." (pnpm pack:packages writes the exact version)`
    );
  }
  return problems;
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
  ];
  const problems = problemsAfter(changes);
  if (problems.length > 0) {
    console.error(`✗ ${problems.join("\n✗ ")}`);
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
  console.log(
    [
      `Both packages are ${version}. Next:`,
      `  git add ${changes.map((change) => change.file).join(" ")}`,
      `  git commit -m "Release ${version}"`,
      `  git tag v${version} && git push origin v${version}`,
    ].join("\n")
  );
  return 0;
}

process.exitCode = main(process.argv.slice(2));
