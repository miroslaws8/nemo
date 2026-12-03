import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  readFakeCalls,
  writeFakeHermes,
} from "../../../engine/hermes/fake-hermes.ts";
import type { IFakeHermesScenario } from "../../../engine/hermes/fake-hermes.ts";
import type { IAgentRunConfig } from "../types.ts";

// One agent check end to end, with a fake `hermes`: agent-run.mts runs under plain node as the
// console starts it (agents/agent-runs.ts), and its events, files and calls to Hermes are read back.

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const AGENT_RUN = path.join(import.meta.dirname, "agent-run.mts");
const KEY_VARIABLE = "QA_FAKE_MODEL_KEY";
const MODEL_KEY = "sk-fake-model-key-123";
const SKILL = "qa-fake-skill";
const QUESTION = "Is the menu whole?";
const SKILL_MD = [
  "---",
  `name: ${SKILL}`,
  "---",
  "",
  "## Checks",
  "",
  `1. On \`01-home.png\`: ${QUESTION}`,
  "",
].join("\n");

function chatLines(resultText: string): unknown[] {
  return [
    { type: "system", subtype: "init", model: "fake-model" },
    {
      type: "tool_use",
      tool_call_id: "call-1",
      name: "terminal",
      input: { command: 'echo "VERDICT 1 · yes · 0.9 · fine"' },
    },
    {
      type: "tool_result",
      tool_call_id: "call-1",
      output: '{"output": "VERDICT 1 · yes · 0.9 · fine", "exit_code": 0}',
      is_error: false,
      duration_ms: 12,
    },
    {
      type: "result",
      session_id: "session-1",
      exit_code: 0,
      text: resultText,
      tokens: { input: 1000, output: 200, cache_read: 300, cache_write: 100 },
    },
  ];
}

interface ICheckRun {
  dir: string;
  fakeDir: string;
  config: IAgentRunConfig;
  status: number | null;
  output: string;
  events: Record<string, unknown>[];
}

function runCheck(scenario: IFakeHermesScenario): ICheckRun {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-run-"));
  const fakeDir = path.join(dir, "fake");
  const hermesSource = path.join(dir, "hermes");
  fs.mkdirSync(path.join(hermesSource, "skills", SKILL), { recursive: true });
  fs.writeFileSync(
    path.join(hermesSource, "skills", SKILL, "SKILL.md"),
    SKILL_MD
  );
  fs.writeFileSync(path.join(hermesSource, "qa-shared.md"), "# Shared\n");
  const home = path.join(dir, "home");
  const config: IAgentRunConfig = {
    runId: "run-1",
    runDir: path.join(dir, "run"),
    env: "staging",
    skill: SKILL,
    arguments: "",
    model: "fake-model",
    provider: "anthropic",
    keyVariable: KEY_VARIABLE,
    cacheWrites: true,
    dataPrefix: "e2e-",
    hermes: writeFakeHermes(fakeDir, scenario),
    home,
    hermesHome: path.join(home, ".hermes"),
    hermesSource,
    storedSkill: null,
    maxTurns: 30,
    runBudgetSeconds: 600,
    toolsets: ["browser", "terminal"],
    windowSize: "390,844",
    baseUrl: { variable: "QA_STAGING_URL", url: "https://app.example.test" },
    usdPerMillion: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
    login: null,
  };
  fs.mkdirSync(config.runDir, { recursive: true });
  const configFile = path.join(config.runDir, "agent.json");
  fs.writeFileSync(configFile, JSON.stringify(config));
  const result = spawnSync(process.execPath, [AGENT_RUN, configFile], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH ?? "",
      // Where Playwright's Chromium is (the CI image keeps it there).
      ...(process.env.PLAYWRIGHT_BROWSERS_PATH === undefined
        ? {}
        : { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }),
      [KEY_VARIABLE]: MODEL_KEY,
    },
    encoding: "utf8",
    timeout: 60_000,
  });
  const eventsFile = path.join(config.runDir, "events.ndjson");
  const events = fs.existsSync(eventsFile)
    ? fs
        .readFileSync(eventsFile, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line): Record<string, unknown> => JSON.parse(line))
    : [];
  return {
    dir,
    fakeDir,
    config,
    status: result.status,
    output: `${result.stdout}\n${result.stderr}`,
    events,
  };
}

function eventsOf(run: ICheckRun, type: string): Record<string, unknown>[] {
  return run.events.filter((event) => event.type === type);
}

function stepEnd(run: ICheckRun, title: string): Record<string, unknown> {
  const begin = eventsOf(run, "step.begin").find(
    (event) => event.title === title
  );
  assert.ok(begin, `no step titled ${title}: ${run.output}`);
  const end = eventsOf(run, "step.end").find(
    (event) => event.stepId === begin.stepId
  );
  assert.ok(end, `step ${title} never ended`);
  return end;
}

function testEnd(run: ICheckRun): Record<string, unknown> {
  const [end] = eventsOf(run, "test.end");
  assert.ok(end, `no test.end: ${run.output}`);
  return end;
}

describe("agent-run", () => {
  it("an agent check with a fake hermes: its steps, verdict and usage", () => {
    const run = runCheck({ lines: chatLines("RESULT: PASS\nAll good.") });
    try {
      assert.equal(run.status, 0, run.output);
      assert.equal(eventsOf(run, "run.begin").length, 1);
      const prepared = stepEnd(
        run,
        "Prepare Hermes: skills, config, the QA account's login"
      );
      assert.equal(prepared.error, null);
      const check = stepEnd(run, `Check 1: ${QUESTION}`);
      assert.ok(typeof check.ai === "object" && check.ai !== null);
      assert.deepEqual(check.ai, {
        question: QUESTION,
        image: "01-home.png",
        verdict: "pass",
        confidence: 0.9,
        reason: "fine",
      });
      assert.equal(testEnd(run).status, "passed");
      assert.deepEqual(eventsOf(run, "run.end")[0]?.status, "passed");

      const usage: unknown = JSON.parse(
        fs.readFileSync(
          path.join(run.config.runDir, "agent-usage.json"),
          "utf8"
        )
      );
      assert.deepEqual(usage, {
        inputTokens: 1000,
        outputTokens: 200,
        cacheReadTokens: 300,
        cacheWriteTokens: 100,
        estimatedUsd: 0.0053,
      });
      assert.ok(
        fs.existsSync(path.join(run.config.runDir, "html", "index.html"))
      );
      assert.equal(
        fs.existsSync(path.join(run.config.hermesHome, ".env")),
        false
      );

      const calls = readFakeCalls(run.fakeDir);
      const chat = calls.find((call) => call.argv[0] === "chat");
      assert.ok(chat, "hermes chat never ran");
      assert.deepEqual(chat.argv, [
        "chat",
        "-q",
        `/${SKILL} staging`,
        "-Q",
        "--format",
        "stream-json",
        "--provider",
        "anthropic",
        "-m",
        "fake-model",
        "--max-turns",
        "30",
        "-t",
        "browser,terminal",
        "--ignore-rules",
      ]);
      // The key only in the Hermes home's .env, while the chat ran.
      assert.equal(chat.envFile, `${KEY_VARIABLE}=${MODEL_KEY}\n`);
      assert.equal(chat.env[KEY_VARIABLE], undefined);
      assert.equal(chat.home, run.config.home);
      assert.equal(chat.hermesHome, run.config.hermesHome);
      assert.equal(chat.env.QA_STAGING_URL, "https://app.example.test");
      assert.equal(chat.env.QA_DATA_PREFIX, "e2e-");
      assert.ok(chat.config !== null);
      const settings: unknown = JSON.parse(chat.config);
      assert.ok(typeof settings === "object" && settings !== null);
      assert.ok("browser" in settings);
      const { browser, ...rest } = settings;
      assert.deepEqual(rest, {
        model: { provider: "anthropic", default: "fake-model" },
        toolsets: ["browser", "terminal"],
        agent: { max_turns: 30, run_budget_seconds: 600 },
        approvals: {
          mode: "manual",
          single_query_mode: "deny",
          unattended_mode: "deny",
        },
      });
      assert.ok(typeof browser === "object" && browser !== null);
      assert.deepEqual(Object.keys(browser), [
        "executable_path",
        "chromium_args",
      ]);
      assert.ok("chromium_args" in browser);
      assert.deepEqual(browser.chromium_args, [
        "--window-size=390,844",
        ...(process.platform === "linux" ? ["--no-sandbox"] : []),
      ]);
      assert.ok(
        fs
          .lstatSync(path.join(run.config.hermesHome, "skills", SKILL))
          .isSymbolicLink()
      );
      assert.ok(
        fs
          .lstatSync(path.join(run.config.hermesHome, "qa-shared.md"))
          .isSymbolicLink()
      );
      assert.ok(
        calls.some((call) => call.argv.join(" ") === "gateway stop --yes")
      );
    } finally {
      fs.rmSync(run.dir, { recursive: true, force: true });
    }
  });

  it("RESULT: FAIL fails the check with that line", () => {
    const run = runCheck({
      lines: chatLines("RESULT: FAIL the menu is cut off\nMore."),
    });
    try {
      assert.equal(run.status, 1, run.output);
      const end = testEnd(run);
      assert.equal(end.status, "failed");
      assert.deepEqual(end.errors, [
        { message: "RESULT: FAIL the menu is cut off", yaml: null },
      ]);
    } finally {
      fs.rmSync(run.dir, { recursive: true, force: true });
    }
  });
});
