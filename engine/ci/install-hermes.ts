import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { HERMES_COMMIT } from "../hermes/version";
import { runWhenMain } from "../scripts/cli-options";

// Installs Hermes Agent for a CI run whose tests use `agent` (`nemo ci run` does it only then;
// `nemo ci install-hermes` alone prints the binary's path for QA_HERMES), and for `nemo agent` /
// nemo mcp's nemo_agent when there is none. It is the console image's install, from the commit
// nemo-qa pins (HERMES_COMMIT), into a Hermes home of its own under the cache (never ~/.hermes):
// a CI cache of ~/.cache/nemo-hermes keeps it between runs. It runs without blocking (a server
// answers meanwhile), each line it prints handed on as it comes, and stops when it is cancelled.
// The install script is a third party's: it gets the machine's basics and proxies, never the
// caller's keys (INSTALL_VARIABLES).

const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
// How long a cancelled install has to end before it is killed.
const STOP_GRACE_MS = 3_000;

/** What the install script may see of the caller's environment (and LC_*). */
export const INSTALL_VARIABLES = [
  "PATH",
  "HOME",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LANGUAGE",
  "TERM",
  "USER",
  "LOGNAME",
  "SHELL",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "all_proxy",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "CURL_CA_BUNDLE",
  "REQUESTS_CA_BUNDLE",
  "GIT_SSL_CAINFO",
] as const;

// The install, as the Dockerfile's: Hermes's own script at the commit, the anthropic extra, and a
// stable bin/hermes link to the environment it made. NEMO_HERMES_COMMIT / NEMO_HERMES_HOME.
const INSTALL_SCRIPT = `set -euo pipefail
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$NEMO_HERMES_HOME/bin"
curl -fsSL "https://raw.githubusercontent.com/NousResearch/hermes-agent/$NEMO_HERMES_COMMIT/scripts/install.sh" -o "$tmp/install.sh"
bash "$tmp/install.sh" --commit "$NEMO_HERMES_COMMIT" --hermes-home "$NEMO_HERMES_HOME" \\
  --non-interactive --skip-browser --skip-computer-use
HERMES_HOME="$NEMO_HERMES_HOME" "$NEMO_HERMES_HOME/hermes-agent/.hermes/bin/hermes" pm install --extra anthropic
venv="$(python3 -c 'import glob, json, sys; print(json.load(open(glob.glob(sys.argv[1] + "/installs/*/facts.json")[0]))["packages"]["venv"]["environment"])' "$NEMO_HERMES_HOME")"
ln -sf "$venv/bin/hermes" "$NEMO_HERMES_HOME/bin/hermes"
"$NEMO_HERMES_HOME/bin/hermes" --version
`;

/** The Hermes home a commit is installed into: QA_HERMES_CACHE (default ~/.cache/nemo-hermes)/<commit>. */
export function hermesHomeFor(
  commit: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const cache =
    env.QA_HERMES_CACHE?.trim() ||
    path.join(os.homedir(), ".cache", "nemo-hermes");
  return path.join(cache, commit);
}

/** The install script's environment: INSTALL_VARIABLES and LC_* of `env`, the commit and the home. */
export function installEnvironment(
  env: NodeJS.ProcessEnv,
  home: string
): NodeJS.ProcessEnv {
  const allowed = new Set<string>(INSTALL_VARIABLES);
  const kept = Object.entries(env).filter(
    ([name, value]) =>
      value !== undefined && (allowed.has(name) || name.startsWith("LC_"))
  );
  return {
    ...Object.fromEntries(kept),
    NEMO_HERMES_COMMIT: HERMES_COMMIT,
    NEMO_HERMES_HOME: home,
  };
}

/** How an install is followed: its lines, and a signal that cancels it. */
export interface IInstallHermesOptions {
  onLine: (line: string) => void;
  signal: AbortSignal | null;
  // The script to run instead of Hermes's install (unit tests).
  script?: string;
}

const STDERR_LINES: IInstallHermesOptions = {
  onLine: (line) => process.stderr.write(`${line}\n`),
  signal: null,
};

function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) {
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    // Gone already.
  }
}

/**
 * Installs Hermes at HERMES_COMMIT unless the cache has it; resolves with its binary. Its lines go
 * to `onLine` (stderr unless said); an aborted signal stops it (SIGTERM to its process group, then
 * SIGKILL) and rejects.
 */
export async function installHermes(
  env: NodeJS.ProcessEnv = process.env,
  options: IInstallHermesOptions = STDERR_LINES
): Promise<string> {
  if (!COMMIT_PATTERN.test(HERMES_COMMIT)) {
    throw new Error(`HERMES_COMMIT is not a 40-hex commit: ${HERMES_COMMIT}`);
  }
  const home = hermesHomeFor(HERMES_COMMIT, env);
  const binary = path.join(home, "bin", "hermes");
  if (fs.existsSync(binary)) {
    options.onLine(`hermes ${HERMES_COMMIT}: cached`);
    return binary;
  }
  options.signal?.throwIfAborted();
  const code = await new Promise<number | null>((resolve, reject) => {
    const child = spawn("bash", ["-c", options.script ?? INSTALL_SCRIPT], {
      env: installEnvironment(env, home),
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    let cancelled = false;
    const cancel = (): void => {
      cancelled = true;
      signalGroup(child.pid, "SIGTERM");
      setTimeout(
        () => signalGroup(child.pid, "SIGKILL"),
        STOP_GRACE_MS
      ).unref();
    };
    options.signal?.addEventListener("abort", cancel, { once: true });
    for (const stream of [child.stdout, child.stderr]) {
      readline
        .createInterface({ input: stream })
        .on("line", (line) => options.onLine(line));
    }
    child.on("error", (error) => {
      options.signal?.removeEventListener("abort", cancel);
      reject(
        new Error(`hermes ${HERMES_COMMIT}: install failed: ${error.message}`)
      );
    });
    child.on("close", (exitCode) => {
      options.signal?.removeEventListener("abort", cancel);
      if (cancelled) {
        reject(new Error(`hermes ${HERMES_COMMIT}: the install was cancelled`));
        return;
      }
      resolve(exitCode);
    });
  }).catch((error: unknown) => {
    fs.rmSync(binary, { force: true });
    throw error;
  });
  if (code !== 0) {
    fs.rmSync(binary, { force: true });
    throw new Error(`hermes ${HERMES_COMMIT}: install failed`);
  }
  options.onLine(`hermes ${HERMES_COMMIT}: installed`);
  return binary;
}

/** `nemo ci install-hermes`: installs (or finds) Hermes and prints its binary, for QA_HERMES. */
export async function main(): Promise<number> {
  console.log(await installHermes());
  return 0;
}

runWhenMain(__filename, main);
