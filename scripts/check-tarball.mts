import { execFileSync } from "node:child_process";
import path from "node:path";
import { z } from "zod";

// tsx scripts/check-tarball.mts <tarball>…: what npm would publish (ci/pack-smoke.sh runs it on
// packed/). Each tarball must hold what its package needs to run and nothing private or from a
// session: no docs/superpowers, .env (bar .env.example), .auth, reports, test-results,
// node_modules, unit tests, this repository's bitbucket-pipelines.yml or the GitHub Action
// (check/, served from GitHub). nemo-qa-console must name nemo-qa at exactly its own version,
// never a link.

const PREFIX = "package/";

interface IPackageRules {
  required: string[];
}

const RULES: Record<string, IPackageRules> = {
  "nemo-qa": {
    required: [
      "package.json",
      "README.md",
      "LICENSE",
      "NOTICE",
      "dist/engine/cli.js",
      "dist/engine/index.js",
      "dist/engine/index.d.ts",
      "dist/engine/playwright.config.js",
      "dist/engine/yaml.spec.js",
      "engine/console-protocol.json",
      "hermes/qa-shared.md",
      "hermes/skill-template.md",
      "examples/demo/nemo.config.yaml",
    ],
  },
  "nemo-qa-console": {
    required: [
      "package.json",
      "README.md",
      "LICENSE",
      "NOTICE",
      "dist/main.js",
      "public/index.html",
    ],
  },
};

// Folder names that never ship, wherever they are.
const FORBIDDEN_FOLDERS = new Set([
  ".auth",
  "reports",
  "test-results",
  "node_modules",
  ".nemo",
  ".superpowers",
]);

function forbiddenReason(file: string): string | null {
  const segments = file.split("/");
  const name = segments[segments.length - 1] ?? "";
  const folder = segments
    .slice(0, -1)
    .find((segment) => FORBIDDEN_FOLDERS.has(segment));
  if (folder !== undefined) {
    return `inside ${folder}/`;
  }
  if (
    file.startsWith("docs/superpowers/") ||
    file.includes("/docs/superpowers/")
  ) {
    return "a superpowers spec or plan";
  }
  if (name.startsWith(".env") && name !== ".env.example") {
    return "an .env file";
  }
  if (file.startsWith("check/")) {
    return "the GitHub Action (served from GitHub, not npm)";
  }
  if (name === "bitbucket-pipelines.yml") {
    return "this repository's Bitbucket pipelines";
  }
  if (/\.unit\.m?[jt]s$/.test(name)) {
    return "a unit test";
  }
  return null;
}

const manifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  dependencies: z.record(z.string(), z.string()).optional(),
});

function filesOf(tarball: string): string[] {
  return execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.startsWith(PREFIX) && !line.endsWith("/"))
    .map((line) => line.slice(PREFIX.length));
}

function manifestOf(tarball: string): z.infer<typeof manifestSchema> {
  return manifestSchema.parse(
    JSON.parse(
      execFileSync("tar", ["-xzOf", tarball, `${PREFIX}package.json`], {
        encoding: "utf8",
      })
    )
  );
}

function problemsOf(tarball: string): string[] {
  const label = path.basename(tarball);
  const files = filesOf(tarball);
  const manifest = manifestOf(tarball);
  const rules = RULES[manifest.name];
  if (rules === undefined) {
    return [`${label}: unknown package ${manifest.name}`];
  }
  const present = new Set(files);
  const problems = [
    ...rules.required
      .filter((file) => !present.has(file))
      .map((file) => `${label}: missing ${file}`),
    ...files.flatMap((file) => {
      const reason = forbiddenReason(file);
      return reason === null ? [] : [`${label}: ${file} (${reason})`];
    }),
  ];
  if (manifest.name === "nemo-qa-console") {
    const engine = manifest.dependencies?.["nemo-qa"];
    if (engine !== manifest.version) {
      problems.push(
        `${label}: depends on nemo-qa "${engine}", not its own version ${manifest.version}`
      );
    }
  }
  const folders = new Map<string, number>();
  for (const file of files) {
    const top = file.includes("/") ? `${file.split("/")[0]}/` : file;
    folders.set(top, (folders.get(top) ?? 0) + 1);
  }
  console.log(
    `${label}: ${files.length} files — ${[...folders]
      .map(([folder, count]) => `${folder} ${count}`)
      .join(", ")}`
  );
  return problems;
}

const tarballs = process.argv.slice(2);
if (tarballs.length === 0) {
  console.error("Usage: tsx scripts/check-tarball.mts <tarball>…");
  process.exitCode = 2;
} else {
  const problems = tarballs.flatMap(problemsOf);
  if (problems.length > 0) {
    console.error(`✗ ${problems.join("\n✗ ")}`);
    process.exitCode = 1;
  } else {
    console.log("The tarballs hold what they need and nothing private.");
  }
}
