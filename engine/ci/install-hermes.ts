import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HERMES_COMMIT } from "../hermes/version";
import { runWhenMain } from "../scripts/cli-options";

// Installs Hermes Agent for a CI run whose tests use `agent` (`nemo ci run` does it only then;
// `nemo ci install-hermes` alone prints the binary's path for QA_HERMES). It is the console
// image's install, from the commit nemo-qa pins (HERMES_COMMIT), into a Hermes home of its own
// under the cache (never ~/.hermes): a CI cache of ~/.cache/nemo-hermes keeps it between runs.

const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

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

/** Installs Hermes at HERMES_COMMIT unless the cache has it; returns its binary. Its output goes to stderr. */
export function installHermes(env: NodeJS.ProcessEnv = process.env): string {
  if (!COMMIT_PATTERN.test(HERMES_COMMIT)) {
    throw new Error(`HERMES_COMMIT is not a 40-hex commit: ${HERMES_COMMIT}`);
  }
  const home = hermesHomeFor(HERMES_COMMIT, env);
  const binary = path.join(home, "bin", "hermes");
  if (fs.existsSync(binary)) {
    console.error(`hermes ${HERMES_COMMIT}: cached`);
    return binary;
  }
  const result = spawnSync("bash", ["-c", INSTALL_SCRIPT], {
    env: {
      ...env,
      NEMO_HERMES_COMMIT: HERMES_COMMIT,
      NEMO_HERMES_HOME: home,
    },
    stdio: ["ignore", 2, 2],
  });
  if (result.status !== 0) {
    fs.rmSync(binary, { force: true });
    throw new Error(`hermes ${HERMES_COMMIT}: install failed`);
  }
  console.error(`hermes ${HERMES_COMMIT}: installed`);
  return binary;
}

/** `nemo ci install-hermes`: installs (or finds) Hermes and prints its binary, for QA_HERMES. */
export async function main(): Promise<number> {
  console.log(installHermes());
  return 0;
}

runWhenMain(__filename, main);
