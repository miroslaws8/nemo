import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { intro, log, note, outro } from "@clack/prompts";
import { z } from "zod";
import { playwrightCli } from "../cli/playwright";
import {
  detectPackageManager,
  PACKAGE_MANAGER_COMMANDS,
} from "../init/package-manager";
import { writeProject } from "../init/project";
import { askEnvironment } from "../onboard/environment-step";
import { OnboardCancelled } from "../onboard/prompts";
import { packageVersion } from "../package-info";
import type { IInitEnvironment, IInitOptions, IPackageManager } from "../types";
import { optionValue, runWhenMain } from "./cli-options";

// Makes the current folder a nemo project:
//   nemo init [--example] [--yes] [--no-install] [--ci github|bitbucket]
// In a terminal it asks for the app's first environment; --yes (or no terminal) writes a
// placeholder to edit. Then it adds nemo-qa to the folder's package.json with the folder's own
// package manager and installs Chromium (--no-install: neither).

const USAGE =
  "Usage: nemo init [--example] [--yes] [--no-install] [--ci github|bitbucket]";
const CI_KINDS = ["github", "bitbucket"] as const;
// The shell convention for a run ended by Ctrl+C (128 + SIGINT).
const CANCELLED_EXIT_CODE = 130;

const manifestSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

function ciOf(argv: readonly string[]): IInitOptions["ci"] | "invalid" {
  const value = optionValue(argv, "--ci");
  if (value === null) {
    return null;
  }
  return CI_KINDS.find((kind) => kind === value) ?? "invalid";
}

function run(program: string, args: string[], cwd: string): boolean {
  const result = spawnSync(program, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  return result.status === 0;
}

function dependsOnNemo(manifestFile: string): boolean {
  const manifest = manifestSchema.parse(
    JSON.parse(fs.readFileSync(manifestFile, "utf8"))
  );
  return (
    manifest.dependencies?.["nemo-qa"] !== undefined ||
    manifest.devDependencies?.["nemo-qa"] !== undefined
  );
}

// nemo-qa of this version in the project's package.json (a minimal one when there is none), then
// Chromium. Returns whether both went well.
function install(root: string, manager: IPackageManager): boolean {
  const version = packageVersion();
  const manifestFile = path.join(root, "package.json");
  const commands = PACKAGE_MANAGER_COMMANDS[manager];
  if (!fs.existsSync(manifestFile)) {
    const name =
      path
        .basename(root)
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "qa";
    fs.writeFileSync(
      manifestFile,
      `${JSON.stringify(
        { name, private: true, devDependencies: { "nemo-qa": version } },
        null,
        2
      )}\n`
    );
    log.success(`Wrote package.json (nemo-qa ${version})`);
    if (!run(manager, commands.install, root)) {
      return false;
    }
  } else if (!dependsOnNemo(manifestFile)) {
    if (!run(manager, commands.addDev(`nemo-qa@${version}`), root)) {
      return false;
    }
  }
  return run(process.execPath, [playwrightCli(), "install", "chromium"], root);
}

async function askForEnvironment(
  interactive: boolean
): Promise<IInitEnvironment | null> {
  if (!interactive) {
    return null;
  }
  log.info("Your app's first environment (more later: nemo env add).");
  return askEnvironment([]);
}

export async function main(argv: string[]): Promise<number> {
  const known = new Set(["--example", "--yes", "-y", "--no-install", "--ci"]);
  const unknown = argv.filter(
    (arg, index) => !known.has(arg) && argv[index - 1] !== "--ci"
  );
  const ci = ciOf(argv);
  if (unknown.length > 0 || ci === "invalid") {
    console.error(USAGE);
    return 2;
  }
  const root = process.cwd();
  const example = argv.includes("--example");
  const interactive =
    !example &&
    !argv.includes("--yes") &&
    !argv.includes("-y") &&
    process.stdin.isTTY === true &&
    process.stdout.isTTY === true;
  const packageManager = detectPackageManager(
    root,
    process.env.npm_config_user_agent
  );

  intro(`nemo init in ${root}`);
  let environment: IInitEnvironment | null;
  try {
    environment = await askForEnvironment(interactive);
  } catch (error) {
    if (error instanceof OnboardCancelled) {
      return CANCELLED_EXIT_CODE;
    }
    throw error;
  }
  const result = writeProject(root, {
    example,
    ci,
    packageManager,
    environment,
  });
  for (const file of result.written) {
    log.success(`Wrote ${file}`);
  }
  for (const file of result.skipped) {
    log.warn(`Kept ${file} (already there)`);
  }

  if (argv.includes("--no-install")) {
    note(
      `${packageManager} ${PACKAGE_MANAGER_COMMANDS[packageManager]
        .addDev(`nemo-qa@${packageVersion()}`)
        .join(" ")}\nnpx playwright install chromium`,
      "Not installed (--no-install)"
    );
  } else if (!install(root, packageManager)) {
    outro("The files are written; installing failed (see above).");
    return 1;
  }
  note(
    [
      "npx nemo validate     check the config and tests",
      "npx nemo test         run the tests",
      "npx nemo env add      add an environment",
    ].join("\n"),
    "Next steps"
  );
  outro("Done.");
  return 0;
}

runWhenMain(__filename, main);
