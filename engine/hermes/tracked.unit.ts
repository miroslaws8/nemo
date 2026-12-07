import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { writeFakeHermes } from "./fake-hermes";
import type { IFakeHermesScenario } from "./fake-hermes";
import {
  endAllTrackedHermes,
  endTrackedHermes,
  spentInTracked,
  trackedHermesIn,
  watchTracking,
  writeTrackedHermes,
} from "./tracked";

// What the process that started a run (nemo agent, nemo mcp) does with the Hermes its run's
// agent steps listed: a fake `hermes chat` in a process group of its own, as the step runs it.

function alive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

interface IRunning {
  root: string;
  tracking: string;
  hermesHome: string;
  child: ChildProcess;
}

async function startChat(scenario: IFakeHermesScenario): Promise<IRunning> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tracked-"));
  const tracking = path.join(root, "tracking");
  fs.mkdirSync(tracking);
  const hermesHome = path.join(root, "home", ".hermes");
  fs.mkdirSync(hermesHome, { recursive: true });
  fs.writeFileSync(path.join(hermesHome, ".env"), "KEY=secret\n");
  const hermes = writeFakeHermes(path.join(root, "fake"), scenario);
  const child = spawn(hermes, ["chat", "-q", "x"], {
    env: { ...process.env, HERMES_HOME: hermesHome },
    stdio: "ignore",
    detached: true,
  });
  child.unref();
  // Its SIGINT handler is in place once it has written its first call.
  const deadline = Date.now() + 10_000;
  while (
    !fs.existsSync(path.join(root, "fake", "calls.ndjson")) &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return { root, tracking, hermesHome, child };
}

describe("the Hermes a run's agent steps listed", () => {
  it("a chat still running is interrupted, its key file removed, and marked ended", async () => {
    const run = await startChat({ lines: [], hangMs: 60_000 });
    try {
      const pid = run.child.pid ?? 0;
      writeTrackedHermes(run.tracking, "t1-r0-1", {
        pid,
        hermesHome: run.hermesHome,
        spentUsd: 0.02,
        ended: false,
      });
      assert.equal(alive(pid), true);
      endTrackedHermes([run.tracking], 2_000);
      assert.equal(alive(pid), false);
      assert.equal(fs.existsSync(path.join(run.hermesHome, ".env")), false);
      assert.equal(trackedHermesIn(run.tracking)[0]?.ended, true);
      assert.equal(spentInTracked(run.tracking), 0.02);
    } finally {
      fs.rmSync(run.root, { recursive: true, force: true });
    }
  });

  it("one that takes no notice of SIGINT is killed after the grace", async () => {
    const run = await startChat({
      lines: [],
      hangMs: 60_000,
      ignoreInterrupt: true,
    });
    try {
      const pid = run.child.pid ?? 0;
      writeTrackedHermes(run.tracking, "t1-r0-1", {
        pid,
        hermesHome: run.hermesHome,
        spentUsd: 0,
        ended: false,
      });
      const started = Date.now();
      endTrackedHermes([run.tracking], 500);
      assert.ok(Date.now() - started < 3_000);
      assert.equal(alive(pid), false);
    } finally {
      fs.rmSync(run.root, { recursive: true, force: true });
    }
  });

  it("an ended one, or a process that is not Hermes, is left alone", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "tracked-"));
    const other = spawn("sleep", ["30"], { stdio: "ignore", detached: true });
    other.unref();
    try {
      const pid = other.pid ?? 0;
      writeTrackedHermes(root, "a", {
        pid,
        hermesHome: root,
        spentUsd: 0.01,
        ended: false,
      });
      writeTrackedHermes(root, "b", {
        pid,
        hermesHome: root,
        spentUsd: 0.03,
        ended: true,
      });
      endTrackedHermes([root], 200);
      assert.equal(alive(pid), true);
      assert.equal(spentInTracked(root), 0.04);
      assert.equal(spentInTracked(path.join(root, "none")), 0);
    } finally {
      process.kill(-(other.pid ?? 0), "SIGKILL");
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("every folder being watched ends at once (the server exits)", async () => {
    const run = await startChat({ lines: [], hangMs: 60_000 });
    const forget = watchTracking(run.tracking);
    try {
      const pid = run.child.pid ?? 0;
      writeTrackedHermes(run.tracking, "t1-r0-1", {
        pid,
        hermesHome: run.hermesHome,
        spentUsd: 0,
        ended: false,
      });
      endAllTrackedHermes(2_000);
      assert.equal(alive(pid), false);
      assert.equal(fs.existsSync(path.join(run.hermesHome, ".env")), false);
    } finally {
      forget();
      fs.rmSync(run.root, { recursive: true, force: true });
    }
  });
});
