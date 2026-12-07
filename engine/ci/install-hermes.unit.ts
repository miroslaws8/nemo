import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { HERMES_COMMIT } from "../hermes/version";
import {
  hermesHomeFor,
  installEnvironment,
  installHermes,
} from "./install-hermes";

// Installing Hermes (its own install script, from the network) never runs here: a stand-in script
// takes its place, run the way the install is.

const KEY = "sk-test-0123456789abcdef";

function cache(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "nemo-hermes-cache-"));
}

describe("installing Hermes", () => {
  it("the install script gets the machine's basics and proxies, never a key", () => {
    const env = installEnvironment(
      {
        PATH: "/usr/bin",
        HOME: "/home/qa",
        TMPDIR: "/tmp",
        LANG: "en_US.UTF-8",
        LC_ALL: "en_US.UTF-8",
        HTTPS_PROXY: "http://proxy:3128",
        no_proxy: "localhost",
        OPENAI_API_KEY: KEY,
        QA_AI_OPENAI_KEY: KEY,
        ANTHROPIC_API_KEY: KEY,
        AWS_SECRET_ACCESS_KEY: KEY,
        GITHUB_TOKEN: KEY,
        NEMO_ROOT: "/project",
      },
      "/cache/abc"
    );
    assert.deepEqual(env, {
      PATH: "/usr/bin",
      HOME: "/home/qa",
      TMPDIR: "/tmp",
      LANG: "en_US.UTF-8",
      LC_ALL: "en_US.UTF-8",
      HTTPS_PROXY: "http://proxy:3128",
      no_proxy: "localhost",
      NEMO_HERMES_COMMIT: HERMES_COMMIT,
      NEMO_HERMES_HOME: "/cache/abc",
    });
  });

  it("runs without blocking: its lines as they come, the binary at the end, no key in its environment", async () => {
    const folder = cache();
    try {
      const env = {
        ...process.env,
        QA_HERMES_CACHE: folder,
        OPENAI_API_KEY: KEY,
      };
      const lines: string[] = [];
      let ticks = 0;
      const ticker = setInterval(() => {
        ticks += 1;
      }, 20);
      const binary = await installHermes(env, {
        onLine: (line) => lines.push(line),
        signal: null,
        script: `echo "cloning"; sleep 0.3; env | grep -c sk-test- || true; mkdir -p "$NEMO_HERMES_HOME/bin"; printf '#!/bin/sh\\n' > "$NEMO_HERMES_HOME/bin/hermes"; chmod +x "$NEMO_HERMES_HOME/bin/hermes"; echo done`,
      });
      clearInterval(ticker);
      assert.equal(
        binary,
        path.join(hermesHomeFor(HERMES_COMMIT, env), "bin", "hermes")
      );
      assert.ok(ticks >= 5, `the event loop ran meanwhile (${ticks} ticks)`);
      assert.deepEqual(lines.slice(0, 3), ["cloning", "0", "done"]);
      // Installed: the next call finds it (never the real install here).
      assert.equal(fs.existsSync(binary), true);
      assert.equal(
        await installHermes(env, { onLine: () => undefined, signal: null }),
        binary
      );
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it("stops when it is cancelled, and leaves no binary", async () => {
    const folder = cache();
    try {
      const env = { ...process.env, QA_HERMES_CACHE: folder };
      const controller = new AbortController();
      const started = Date.now();
      const install = installHermes(env, {
        onLine: () => undefined,
        signal: controller.signal,
        script: `mkdir -p "$NEMO_HERMES_HOME/bin"; sleep 30; touch "$NEMO_HERMES_HOME/bin/hermes"`,
      });
      setTimeout(() => controller.abort(), 200);
      await assert.rejects(install, /cancelled/);
      assert.ok(Date.now() - started < 10_000);
      assert.equal(
        fs.existsSync(
          path.join(hermesHomeFor(HERMES_COMMIT, env), "bin", "hermes")
        ),
        false
      );
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it("a script that fails says so", async () => {
    const folder = cache();
    try {
      await assert.rejects(
        installHermes(
          { ...process.env, QA_HERMES_CACHE: folder },
          { onLine: () => undefined, signal: null, script: "exit 3" }
        ),
        /install failed/
      );
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
