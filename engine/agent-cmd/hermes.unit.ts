import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { HERMES_COMMIT } from "../hermes/version";
import type { IHermesProbes } from "../types";
import {
  cachedHermes,
  hermesAlternatives,
  pythonIsRecent,
  resolveHermes,
} from "./hermes";

const CACHE = "/cache/nemo-hermes";
const CACHED = path.join(CACHE, HERMES_COMMIT, "bin", "hermes");

// A machine with these runnable files (absolute paths; a name resolves in /usr/bin), this Python
// and this platform.
function machine(
  files: string[],
  python: string | null = "Python 3.12.4",
  platform: NodeJS.Platform = "linux"
): IHermesProbes {
  const runnable = new Set(files);
  return {
    platform,
    runnable: (command) => {
      const full = command.includes("/")
        ? command
        : path.join("/usr/bin", command);
      return runnable.has(full) ? full : null;
    },
    pythonVersion: () => python,
  };
}

const TOOLS = ["/usr/bin/git", "/usr/bin/curl"];
const ENV = { QA_HERMES_CACHE: CACHE };

test("the order: QA_HERMES, QA_CONSOLE_HERMES, hermes and qa-hermes on the PATH, the cache", () => {
  const everything = machine([
    "/opt/qa",
    "/opt/console",
    "/usr/bin/hermes",
    "/usr/bin/qa-hermes",
    CACHED,
    ...TOOLS,
  ]);
  const both = {
    ...ENV,
    QA_HERMES: "/opt/qa",
    QA_CONSOLE_HERMES: "/opt/console",
  };
  assert.deepEqual(resolveHermes(both, everything), {
    kind: "found",
    binary: "/opt/qa",
    source: "QA_HERMES",
  });
  assert.deepEqual(
    resolveHermes({ ...ENV, QA_CONSOLE_HERMES: "/opt/console" }, everything),
    {
      kind: "found",
      binary: "/opt/console",
      source: "QA_CONSOLE_HERMES",
    }
  );
  assert.deepEqual(resolveHermes(ENV, everything), {
    kind: "found",
    binary: "/usr/bin/hermes",
    source: "hermes on the PATH",
  });
  assert.deepEqual(
    resolveHermes(ENV, machine(["/usr/bin/qa-hermes", CACHED])),
    {
      kind: "found",
      binary: "/usr/bin/qa-hermes",
      source: "qa-hermes on the PATH",
    }
  );
  assert.equal(cachedHermes(ENV), CACHED);
  assert.deepEqual(resolveHermes(ENV, machine([CACHED])), {
    kind: "found",
    binary: CACHED,
    source: "nemo's cache",
  });
});

test("a QA_HERMES that does not run is said, never passed over", () => {
  assert.deepEqual(
    resolveHermes({ ...ENV, QA_HERMES: "/nowhere/hermes" }, machine([CACHED])),
    {
      kind: "unavailable",
      reason: "QA_HERMES (/nowhere/hermes) is not a runnable file",
    }
  );
});

test("none found: installed into the cache when git, curl and Python 3.11+ are there", () => {
  assert.deepEqual(resolveHermes(ENV, machine(TOOLS)), {
    kind: "install",
    home: path.join(CACHE, HERMES_COMMIT),
  });
});

test("none found and no way to install: unavailable, naming what is missing", () => {
  const windows = resolveHermes(ENV, machine(TOOLS, "Python 3.12.1", "win32"));
  assert.deepEqual(windows, {
    kind: "unavailable",
    reason:
      "Hermes Agent is not installed, and nemo cannot install it here: that needs Linux or macOS",
  });
  const bare = resolveHermes(ENV, machine([], "Python 3.9.6"));
  assert.equal(bare.kind, "unavailable");
  assert.match(
    bare.kind === "unavailable" ? bare.reason : "",
    /that needs git, curl, Python 3\.11 or newer \(python3\)$/
  );
  assert.equal(resolveHermes(ENV, machine(TOOLS, null)).kind, "unavailable");
});

test("Python's version: 3.11 and newer", () => {
  assert.equal(pythonIsRecent("Python 3.11.0"), true);
  assert.equal(pythonIsRecent("Python 3.15.0\n"), true);
  assert.equal(pythonIsRecent("Python 4.0.1"), true);
  assert.equal(pythonIsRecent("Python 3.10.12"), false);
  assert.equal(pythonIsRecent("Python 2.7.18"), false);
  assert.equal(pythonIsRecent(null), false);
});

test("the way out without Hermes: QA_HERMES, or nemo's image with the key's variable", () => {
  assert.equal(
    hermesAlternatives({
      version: "0.4.0",
      keyVariable: "ANTHROPIC_API_KEY",
      url: "https://example.com",
      task: 'look at the "pricing" page',
    }),
    [
      "Set QA_HERMES to a hermes binary, or run nemo's image, which has Hermes:",
      '  docker run --rm -e ANTHROPIC_API_KEY ghcr.io/miroslaws8/nemo-console:0.4.0 nemo agent https://example.com "look at the \\"pricing\\" page"',
    ].join("\n")
  );
});
