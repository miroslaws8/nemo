import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { hermesHomeFor } from "../ci/install-hermes";
import { HERMES_COMMIT } from "../hermes/version";
import type { IHermesProbes, IHermesResolution } from "../types";

// Which Hermes `nemo agent` runs: the first of the rows below that has one (QA_HERMES, the console
// image's QA_CONSOLE_HERMES, `hermes` or the image's `qa-hermes` on the PATH, nemo's cache);
// else it installs one into the cache (`installHermes`, as `nemo ci install-hermes` does), which
// needs git, curl and Python 3.11+ on Linux or macOS; else it is unavailable, and says why.

const PYTHON_VERSION = /Python (\d+)\.(\d+)/;
const MIN_PYTHON: readonly [number, number] = [3, 11];

type IFound = { binary: string } | { problem: string } | null;

interface IHermesSource {
  source: string;
  find: (env: NodeJS.ProcessEnv, probes: IHermesProbes) => IFound;
}

// A variable that names Hermes: set to something that does not run is a mistake to say, not to
// pass over.
function fromVariable(variable: string): IHermesSource {
  return {
    source: variable,
    find: (env, probes) => {
      const configured = env[variable]?.trim() ?? "";
      if (configured === "") {
        return null;
      }
      const binary = probes.runnable(configured, env);
      return binary === null
        ? { problem: `${variable} (${configured}) is not a runnable file` }
        : { binary };
    },
  };
}

function onPath(command: string): IHermesSource {
  return {
    source: `${command} on the PATH`,
    find: (env, probes) => {
      const binary = probes.runnable(command, env);
      return binary === null ? null : { binary };
    },
  };
}

/** The binary nemo's cache holds for HERMES_COMMIT (there or not). */
export function cachedHermes(env: NodeJS.ProcessEnv): string {
  return path.join(hermesHomeFor(HERMES_COMMIT, env), "bin", "hermes");
}

const HERMES_SOURCES: readonly IHermesSource[] = [
  fromVariable("QA_HERMES"),
  fromVariable("QA_CONSOLE_HERMES"),
  onPath("hermes"),
  onPath("qa-hermes"),
  {
    source: "nemo's cache",
    find: (env, probes) => {
      const binary = probes.runnable(cachedHermes(env), env);
      return binary === null ? null : { binary };
    },
  },
];

/** Whether `python3 --version`'s output is at least 3.11. */
export function pythonIsRecent(version: string | null): boolean {
  const match = PYTHON_VERSION.exec(version ?? "");
  if (match === null) {
    return false;
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return (
    major > MIN_PYTHON[0] || (major === MIN_PYTHON[0] && minor >= MIN_PYTHON[1])
  );
}

// What installing Hermes needs: each row a thing the machine may lack.
const INSTALL_NEEDS: readonly {
  what: string;
  missing: (env: NodeJS.ProcessEnv, probes: IHermesProbes) => boolean;
}[] = [
  {
    what: "Linux or macOS",
    missing: (_env, probes) => probes.platform === "win32",
  },
  {
    what: "git",
    missing: (env, probes) => probes.runnable("git", env) === null,
  },
  {
    what: "curl",
    missing: (env, probes) => probes.runnable("curl", env) === null,
  },
  {
    what: "Python 3.11 or newer (python3)",
    missing: (env, probes) => !pythonIsRecent(probes.pythonVersion(env)),
  },
];

/** Where Hermes comes from: found, to install into the cache, or unavailable (and why). */
export function resolveHermes(
  env: NodeJS.ProcessEnv,
  probes: IHermesProbes
): IHermesResolution {
  for (const row of HERMES_SOURCES) {
    const found = row.find(env, probes);
    if (found === null) {
      continue;
    }
    if ("problem" in found) {
      return { kind: "unavailable", reason: found.problem };
    }
    return { kind: "found", binary: found.binary, source: row.source };
  }
  const missing = INSTALL_NEEDS.filter((need) => need.missing(env, probes));
  if (missing.length > 0) {
    return {
      kind: "unavailable",
      reason: `Hermes Agent is not installed, and nemo cannot install it here: that needs ${missing
        .map((need) => need.what)
        .join(", ")}`,
    };
  }
  return { kind: "install", home: hermesHomeFor(HERMES_COMMIT, env) };
}

/** What to do without Hermes: point QA_HERMES at one, or run nemo's image, which has it. */
export function hermesAlternatives(input: {
  version: string;
  keyVariable: string;
  url: string;
  task: string;
}): string {
  return [
    "Set QA_HERMES to a hermes binary, or run nemo's image, which has Hermes:",
    `  docker run --rm -e ${
      input.keyVariable
    } ghcr.io/miroslaws8/nemo-console:${input.version} nemo agent ${
      input.url
    } ${JSON.stringify(input.task)}`,
  ].join("\n");
}

function runnableFile(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The machine's probes. */
export const MACHINE_PROBES: IHermesProbes = {
  platform: process.platform,
  runnable: (command, env) => {
    const candidates = command.includes("/")
      ? [path.resolve(command)]
      : (env.PATH ?? "")
          .split(path.delimiter)
          .filter((folder) => folder !== "")
          .map((folder) => path.join(folder, command));
    return candidates.find(runnableFile) ?? null;
  },
  pythonVersion: (env) => {
    const result = spawnSync("python3", ["--version"], {
      env,
      encoding: "utf8",
      timeout: 10_000,
    });
    return result.status === 0 ? `${result.stdout}${result.stderr}` : null;
  },
};
