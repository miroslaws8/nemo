import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { hermesConfig } from "./home.mts";
import type { IHermesSettings } from "./home.mts";
import { chatArguments, HermesStreamReader, runHermesChat } from "./stream.mts";
import type { IChatResult, IHermesListener, IStepOutcome } from "./stream.mts";
import { endingOf } from "./verdict.mts";
import { ScreenshotWatcher } from "./screenshots.mts";
import { billed, usageOf } from "./spend.mts";
import { writeFakeHermes } from "./fake-hermes.ts";

function settingsWith(browser: IHermesSettings["browser"]): IHermesSettings {
  return {
    model: {
      provider: "anthropic",
      model: "claude-test",
      baseUrl: null,
      keyEnv: null,
      streaming: true,
    },
    toolsets: ["browser", "terminal"],
    maxTurns: 30,
    runBudgetSeconds: 600,
    browser,
  };
}

const LAUNCH = {
  kind: "launch",
  executablePath: "/opt/chromium/chrome",
  windowSize: "390,844",
} as const;

function emptyResult(): IChatResult {
  return { sessionId: null, exitCode: null, text: "", tokens: null };
}

interface IHeard {
  started: { callId: string; title: string }[];
  ended: { callId: string; outcome: IStepOutcome; ms: number }[];
  answered: IChatResult[];
}

function listening(): { heard: IHeard; listener: IHermesListener } {
  const heard: IHeard = { started: [], ended: [], answered: [] };
  return {
    heard,
    listener: {
      toolStarted: (callId, title) => heard.started.push({ callId, title }),
      toolEnded: (callId, outcome, ms) =>
        heard.ended.push({ callId, outcome, ms }),
      system: () => undefined,
      answered: (result) => heard.answered.push(result),
      unparsed: () => undefined,
    },
  };
}

function line(event: unknown): string {
  return JSON.stringify(event);
}

describe("hermesConfig", () => {
  it("attach config has cdp_url and allow_private_urls, no executable_path", () => {
    const config = hermesConfig(
      settingsWith({ kind: "attach", cdpUrl: "http://127.0.0.1:9333" }),
      "linux"
    );
    assert.deepEqual(config.browser, {
      cdp_url: "http://127.0.0.1:9333",
      allow_private_urls: true,
    });
  });

  it("launch config adds --no-sandbox on linux only", () => {
    assert.deepEqual(hermesConfig(settingsWith(LAUNCH), "darwin").browser, {
      executable_path: "/opt/chromium/chrome",
      chromium_args: ["--window-size=390,844"],
    });
    assert.deepEqual(hermesConfig(settingsWith(LAUNCH), "linux").browser, {
      executable_path: "/opt/chromium/chrome",
      chromium_args: ["--window-size=390,844", "--no-sandbox"],
    });
    const config = hermesConfig(settingsWith(LAUNCH), "darwin");
    assert.deepEqual(config.model, {
      provider: "anthropic",
      default: "claude-test",
    });
    assert.deepEqual(config.agent, { max_turns: 30, run_budget_seconds: 600 });
    assert.deepEqual(config.approvals, {
      mode: "manual",
      single_query_mode: "deny",
      unattended_mode: "deny",
    });
  });

  it("a custom provider carries base_url, key_env and streaming false, never a key", () => {
    const settings = settingsWith(LAUNCH);
    const config = hermesConfig(
      {
        ...settings,
        model: {
          provider: "custom",
          model: "proxy-model",
          baseUrl: "http://127.0.0.1:7357/api/ai/v1",
          keyEnv: "QA_AI_PROXY_TOKEN",
          streaming: false,
        },
      },
      "darwin"
    );
    assert.deepEqual(config.model, {
      provider: "custom",
      default: "proxy-model",
      base_url: "http://127.0.0.1:7357/api/ai/v1",
      key_env: "QA_AI_PROXY_TOKEN",
      streaming: false,
    });
    assert.doesNotMatch(JSON.stringify(config), /api_key|"key"/);
  });
});

describe("chatArguments", () => {
  it("chatArguments adds --base-url only when the model has one", () => {
    const input = {
      query: "/qa-home staging",
      provider: "anthropic",
      model: "claude-test",
      baseUrl: null,
      maxTurns: 30,
      toolsets: ["browser", "terminal"],
    };
    assert.deepEqual(chatArguments(input), [
      "chat",
      "-q",
      "/qa-home staging",
      "-Q",
      "--format",
      "stream-json",
      "--provider",
      "anthropic",
      "-m",
      "claude-test",
      "--max-turns",
      "30",
      "-t",
      "browser,terminal",
      "--ignore-rules",
    ]);
    const custom = chatArguments({ ...input, baseUrl: "http://proxy/v1" });
    assert.deepEqual(custom.slice(8, 12), [
      "-m",
      "claude-test",
      "--base-url",
      "http://proxy/v1",
    ]);
    assert.equal(custom.length, 17);
  });
});

describe("HermesStreamReader", () => {
  const checks = [
    { screenshot: "01-home.png", question: "Is the menu whole?" },
  ];

  it("the reader makes one step per tool call and the VERDICT command's IStepAi", () => {
    const { heard, listener } = listening();
    const reader = new HermesStreamReader({ checks }, listener);
    const result = emptyResult();
    reader.read(
      line({
        type: "tool_use",
        tool_call_id: "a",
        name: "browser_exec",
        input: { code: "# Open the home page\nawait page.goto('/')" },
      }),
      result
    );
    reader.read(
      line({
        type: "tool_use",
        tool_call_id: "b",
        name: "terminal",
        input: { command: 'echo "VERDICT 1 · no · 80% · cut off"' },
      }),
      result
    );
    reader.read(
      line({ type: "tool_result", tool_call_id: "a", duration_ms: 40 }),
      result
    );
    reader.read(
      line({
        type: "tool_result",
        tool_call_id: "b",
        output: '{"output": "VERDICT 1", "exit_code": 0}',
      }),
      result
    );
    reader.read(
      line({
        type: "result",
        session_id: "s-1",
        exit_code: 0,
        text: "RESULT: FAIL cut off",
        tokens: { input: 10, output: 2, cache_read: 3, cache_write: 1 },
      }),
      result
    );
    assert.deepEqual(heard.started, [
      { callId: "a", title: "Open the home page" },
      { callId: "b", title: "Check 1: Is the menu whole?" },
    ]);
    assert.equal(heard.ended.length, 2);
    assert.deepEqual(heard.ended[0], {
      callId: "a",
      outcome: { error: null, note: null, verdicts: [] },
      ms: 40,
    });
    assert.deepEqual(heard.ended[1]?.outcome.verdicts, [
      {
        number: 1,
        ai: {
          question: "Is the menu whole?",
          image: "01-home.png",
          verdict: "fail",
          confidence: 0.8,
          reason: "cut off",
        },
      },
    ]);
    assert.deepEqual(result, {
      sessionId: "s-1",
      exitCode: 0,
      text: "RESULT: FAIL cut off",
      tokens: { uncached: 6, output: 2, cacheRead: 3, cacheWrite: 1 },
    });
    assert.equal(heard.answered.length, 1);
    assert.deepEqual(reader.unanswered(), []);
  });

  it("a terminal command run through tool_call records its verdicts too", () => {
    const { heard, listener } = listening();
    const twoChecks = [
      ...checks,
      { screenshot: "02-menu.png", question: "Is the menu open?" },
    ];
    const reader = new HermesStreamReader({ checks: twoChecks }, listener);
    const result = emptyResult();
    reader.read(
      line({
        type: "tool_use",
        tool_call_id: "t",
        name: "tool_call",
        input: {
          calls: [
            {
              name: "terminal",
              arguments: {
                command:
                  'echo "VERDICT 1 · yes · 0.9 · whole" && echo "VERDICT 2 · no · 0.7 · shut"',
              },
            },
            {
              name: "terminal",
              arguments: JSON.stringify({ command: "ls ~/nemo-output" }),
            },
          ],
        },
      }),
      result
    );
    reader.read(
      line({ type: "tool_result", tool_call_id: "t", output: "ok" }),
      result
    );
    assert.deepEqual(heard.started, [
      {
        callId: "t",
        title: "Check 1: Is the menu whole?; $ ls ~/nemo-output",
      },
    ]);
    assert.deepEqual(
      heard.ended[0]?.outcome.verdicts.map((recorded) => [
        recorded.number,
        recorded.ai.verdict,
      ]),
      [
        [1, "pass"],
        [2, "fail"],
      ]
    );
  });

  it("a terminal command that exits non-zero is a note, not an error", () => {
    const { heard, listener } = listening();
    const reader = new HermesStreamReader({ checks }, listener);
    const result = emptyResult();
    reader.read(
      line({
        type: "tool_use",
        tool_call_id: "c",
        name: "terminal",
        input: { command: "ls ~/nemo-output/home" },
      }),
      result
    );
    reader.read(
      line({
        type: "tool_use",
        tool_call_id: "d",
        name: "terminal",
        input: { command: "never answered" },
      }),
      result
    );
    reader.read(
      line({
        type: "tool_result",
        tool_call_id: "c",
        is_error: true,
        output: '{"output": "No such file", "exit_code": 2, "error": null}',
      }),
      result
    );
    assert.deepEqual(heard.ended[0]?.outcome, {
      error: null,
      note: "exit 2",
      verdicts: [],
    });
    assert.deepEqual(reader.unanswered(), ["d"]);
    assert.deepEqual(reader.unanswered(), []);
  });
});

describe("endingOf", () => {
  const turns = { used: 10, max: 60 };

  function chat(text: string, exitCode: number | null): IChatResult {
    return { sessionId: "s", exitCode, text, tokens: null };
  }

  it("endingOf: FAIL line → failed with the line; no RESULT → failed 'without a RESULT'; exit 2 → failed", () => {
    const failed: string[] = [];
    assert.equal(
      endingOf(
        chat("Saw it.\nRESULT: FAIL the menu is cut off\n", 0),
        null,
        failed,
        turns
      ),
      "failed"
    );
    assert.deepEqual(failed, ["RESULT: FAIL the menu is cut off"]);

    const silent: string[] = [];
    assert.equal(endingOf(chat("Done.", 0), null, silent, turns), "failed");
    assert.match(silent[0] ?? "", /without a RESULT/);

    const crashed: string[] = [];
    assert.equal(
      endingOf(chat("RESULT: PASS", 2), null, crashed, turns),
      "failed"
    );
    assert.match(crashed[0] ?? "", /exit code 2/);

    assert.equal(
      endingOf(chat("RESULT: PASS fine", 0), null, [], turns),
      "passed"
    );
    assert.equal(
      endingOf(chat("RESULT: PASS", 0), "timedout", [], turns),
      "timedout"
    );
  });
});

describe("endingOf at the turn limit", () => {
  const cut: IChatResult = {
    sessionId: "s",
    exitCode: 1,
    text: "RESULT: PASS mostly",
    tokens: null,
  };

  it("exit 1 with every turn used fails as out of turns, whatever the report says", () => {
    const errors: string[] = [];
    assert.equal(endingOf(cut, null, errors, { used: 61, max: 60 }), "failed");
    assert.match(errors[0] ?? "", /^Out of turns: the agent used all 60 /);
  });

  it("exit 1 with turns left, or not counted, keeps the exit code; the last turn may finish", () => {
    for (const used of [59, null]) {
      const errors: string[] = [];
      assert.equal(endingOf(cut, null, errors, { used, max: 60 }), "failed");
      assert.match(errors[0] ?? "", /exit code 1/);
    }
    assert.equal(
      endingOf({ ...cut, exitCode: 0 }, null, [], { used: 60, max: 60 }),
      "passed"
    );
  });
});

describe("spend", () => {
  it("usageOf prices cache reads apart; billed without cache writes counts them as input", () => {
    const tokens = {
      uncached: 600,
      output: 200,
      cacheRead: 300,
      cacheWrite: 100,
    };
    const prices = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };
    assert.deepEqual(usageOf(tokens, prices), {
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 300,
      cacheWriteTokens: 100,
      estimatedUsd: 0.0053,
    });
    assert.deepEqual(billed(tokens, false), {
      uncached: 700,
      output: 200,
      cacheRead: 300,
      cacheWrite: 0,
    });
    assert.deepEqual(billed(tokens, true), tokens);
    assert.equal(
      usageOf({ uncached: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, prices),
      null
    );
  });
});

describe("ScreenshotWatcher", () => {
  it("ScreenshotWatcher returns a file again after it changes", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "shots-"));
    try {
      const watcher = new ScreenshotWatcher(folder);
      assert.deepEqual(watcher.fresh(), []);
      fs.mkdirSync(path.join(folder, "home"));
      const shot = path.join(folder, "home", "01-home.png");
      fs.writeFileSync(shot, "png");
      fs.writeFileSync(path.join(folder, "notes.txt"), "not a shot");
      fs.utimesSync(shot, 1_000, 1_000);
      assert.deepEqual(watcher.fresh(), [path.join("home", "01-home.png")]);
      assert.deepEqual(watcher.fresh(), []);
      fs.utimesSync(shot, 2_000, 2_000);
      assert.deepEqual(watcher.fresh(), [path.join("home", "01-home.png")]);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("runHermesChat", () => {
  it("blanks the stream file and ends on kill", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hermes-chat-"));
    try {
      const hermes = writeFakeHermes(dir, {
        lines: [
          { type: "system", subtype: "init", model: "m", key: "sk-secret" },
          "not json sk-secret",
        ],
        hangMs: 60_000,
      });
      const streamFile = path.join(dir, "stream.ndjson");
      const { listener } = listening();
      const unparsed: string[] = [];
      const chat = runHermesChat(
        {
          hermes,
          args: ["chat"],
          env: { PATH: process.env.PATH ?? "" },
          cwd: dir,
          streamFile,
          blank: (text) => text.replaceAll("sk-secret", "•••"),
        },
        new HermesStreamReader(
          { checks: [] },
          { ...listener, unparsed: (text) => unparsed.push(text) }
        )
      );
      // Both lines are read before the chat is killed.
      const deadline = Date.now() + 10_000;
      while (unparsed.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      chat.kill();
      const result = await chat.done;
      assert.equal(result.exitCode, null);
      const stream = fs.readFileSync(streamFile, "utf8");
      assert.doesNotMatch(stream, /sk-secret/);
      assert.match(stream, /not json •••/);
      assert.equal(stream.trim().split("\n").length, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
