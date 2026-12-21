import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// pnpm action:repo <folder>: writes the GitHub Action check/ into <folder>, a checkout of
// miroslaws8/nemo-check, the repository GitHub Marketplace lists it from (Marketplace lists only
// an action.yml at a repository's root). check/ stays the source: its tests and formatting live
// here, and nemo-check gets the files the action runs, its README (uses: and links rewritten for
// a repository of its own) and the licence. Files of its own that the action no longer has are
// deleted; .git and anything else not listed are left alone. Then, in <folder>: commit, tag
// v<version> and move v0 (the tag users pin), push both.

const ROOT = path.resolve(import.meta.dirname, "..");
const ACTION_FOLDER = "check";
// What the action runs, from check/ (action.yml names its scripts by $GITHUB_ACTION_PATH).
const ACTION_FILES = ["action.yml", "comment.mjs", "badge.mjs", "github.mjs"];
const README = "README.md";
const LICENSE = "LICENSE";
const MONOREPO_USES = "miroslaws8/nemo/check@";
const ACTION_REPO_USES = "miroslaws8/nemo-check@";
// A README link up out of check/ points into nemo's repository on GitHub.
const RELATIVE_LINK = /\]\(\.\.\/([^)\s]+)\)/g;
const MONOREPO_BLOB = "https://github.com/miroslaws8/nemo/blob/main/";
const SOURCE_NOTE =
  "<!-- Written by `pnpm action:repo` from check/ in https://github.com/miroslaws8/nemo: change it there. -->";
// Under the README's title: what a visitor from Marketplace sees first, that this is a part of nemo.
const PART_OF_NEMO = [
  "> This is the GitHub Action of **[nemo](https://github.com/miroslaws8/nemo)**, QA automation for",
  "> web apps: it runs the npm package [`nemo-qa`](https://www.npmjs.com/package/nemo-qa). nemo's",
  "> code, docs and issues live in [miroslaws8/nemo](https://github.com/miroslaws8/nemo); this",
  "> repository is a copy of its `check/` folder, published for GitHub Marketplace.",
].join("\n");
const TITLE = /^(# [^\n]+\n)/;

interface IActionRepoFile {
  name: string;
  text: string;
}

/**
 * check/'s README as nemo-check's: a note under its title that the action is a part of nemo, its
 * own uses: line, and links into nemo made absolute.
 */
export function actionRepoReadme(readme: string): string {
  const rewritten = readme
    .replaceAll(MONOREPO_USES, ACTION_REPO_USES)
    .replace(RELATIVE_LINK, `](${MONOREPO_BLOB}$1)`);
  if (!TITLE.test(rewritten)) {
    throw new Error("check/README.md: no `# title` on its first line");
  }
  return `${SOURCE_NOTE}\n${rewritten.replace(TITLE, `$1\n${PART_OF_NEMO}\n`)}`;
}

/** Every file nemo-check holds, read from the repository at `root`. */
export function actionRepoFiles(root: string): IActionRepoFile[] {
  const read = (...parts: string[]): string =>
    fs.readFileSync(path.join(root, ...parts), "utf8");
  return [
    ...ACTION_FILES.map((name) => ({
      name,
      text: read(ACTION_FOLDER, name),
    })),
    { name: README, text: actionRepoReadme(read(ACTION_FOLDER, README)) },
    { name: LICENSE, text: read(LICENSE) },
  ];
}

// The files a previous run wrote that this one does not (a script the action dropped).
function staleFiles(folder: string, names: string[]): string[] {
  const kept = new Set(names);
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        (entry.name.endsWith(".mjs") || entry.name.endsWith(".yml")) &&
        !kept.has(entry.name)
    )
    .map((entry) => entry.name);
}

function main(argv: string[]): number {
  const folder = argv.find((argument) => !argument.startsWith("--"));
  if (folder === undefined) {
    console.error(
      "Usage: pnpm action:repo <folder>   (a checkout of miroslaws8/nemo-check)"
    );
    return 2;
  }
  const target = path.resolve(folder);
  if (!fs.existsSync(path.join(target, ".git"))) {
    console.error(
      `✗ ${target} is not a git checkout (git init it, or clone nemo-check)`
    );
    return 1;
  }
  const files = actionRepoFiles(ROOT);
  for (const stale of staleFiles(
    target,
    files.map((file) => file.name)
  )) {
    fs.rmSync(path.join(target, stale));
    console.log(`  - ${stale}`);
  }
  for (const file of files) {
    fs.writeFileSync(path.join(target, file.name), file.text);
    console.log(`  ${file.name}`);
  }
  const version = packageVersion(ROOT);
  console.log(
    [
      `nemo-check is check/ of nemo-qa ${version}. Next, in ${target}:`,
      `  git add -A && git commit -m "nemo check ${version}"`,
      `  git tag v${version} && git tag -f v0`,
      `  git push origin HEAD v${version} && git push -f origin v0`,
    ].join("\n")
  );
  return 0;
}

// nemo-qa's version (the action's default nemo-qa equals it: pnpm release sets both).
function packageVersion(root: string): string {
  return z
    .object({ version: z.string() })
    .parse(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")))
    .version;
}

// Run as `pnpm action:repo`, not when a test imports it.
if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = main(process.argv.slice(2));
}
