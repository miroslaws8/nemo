import fs from "node:fs";
import path from "node:path";
import type { IPackageManager } from "../types";

// The project's package manager: its lockfile (here or in a folder above, up to the repository's
// root), else the one running `npx nemo init` (npm_config_user_agent: "pnpm/10.20.0 npm/? …"),
// else npm.

const LOCKFILES: readonly [string, IPackageManager][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];

const MANAGERS: readonly IPackageManager[] = ["pnpm", "yarn", "npm"];

/**
 * How each manager adds a dev dependency and installs a package.json's packages; in CI (the
 * workflows `nemo init --ci` writes), how it installs from the lockfile and runs a package's bin.
 */
export const PACKAGE_MANAGER_COMMANDS: Record<
  IPackageManager,
  {
    addDev: (spec: string) => string[];
    install: string[];
    ciInstall: string;
    exec: string;
  }
> = {
  npm: {
    addDev: (spec) => ["install", "--save-dev", spec],
    install: ["install"],
    ciInstall: "npm ci",
    exec: "npx",
  },
  pnpm: {
    addDev: (spec) => ["add", "--save-dev", spec],
    install: ["install"],
    ciInstall: "npm install -g pnpm@10 && pnpm install --frozen-lockfile",
    exec: "pnpm exec",
  },
  yarn: {
    addDev: (spec) => ["add", "--dev", spec],
    install: ["install"],
    ciInstall: "corepack enable && yarn install --frozen-lockfile",
    exec: "yarn",
  },
};

/** What --no-install leaves to the person: nemo-qa into the project, then Chromium through nemo. */
export function installHint(
  manager: IPackageManager,
  version: string
): string[] {
  const commands = PACKAGE_MANAGER_COMMANDS[manager];
  return [
    [manager, ...commands.addDev(`nemo-qa@${version}`)].join(" "),
    `${commands.exec} nemo install-browsers`,
  ];
}

function lockfileManager(root: string): IPackageManager | null {
  let folder = path.resolve(root);
  for (;;) {
    const found = LOCKFILES.find(([file]) =>
      fs.existsSync(path.join(folder, file))
    );
    if (found !== undefined) {
      return found[1];
    }
    const parent = path.dirname(folder);
    if (fs.existsSync(path.join(folder, ".git")) || parent === folder) {
      return null;
    }
    folder = parent;
  }
}

export function detectPackageManager(
  root: string,
  userAgent: string | undefined
): IPackageManager {
  const fromLockfile = lockfileManager(root);
  if (fromLockfile !== null) {
    return fromLockfile;
  }
  const agent = userAgent?.split("/")[0] ?? "";
  return MANAGERS.find((manager) => manager === agent) ?? "npm";
}
