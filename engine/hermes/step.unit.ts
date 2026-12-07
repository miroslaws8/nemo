import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { IAgentStepPlan, IAiModelSettings } from "../types";
import { readFakeCalls, writeFakeHermes } from "./fake-hermes";
import { spentInTracked, trackedHermesIn } from "./tracked";
import type { IFakeHermesScenario } from "./fake-hermes";
import {
  AGENT_KEY_VARIABLE,
  agentStepModel,
  HermesProcesses,
  runHermesInStep,
} from "./step";

// The agent step's Hermes, run against the fake `hermes` (engine/hermes/fake-hermes.ts): no real
// Hermes, no model, no browser.

const SKILL = "qa-demo";
const TOKEN = "run-token-0123456789";

const SKILL_MD = [
  "---",
  `name: ${SKILL}`,
  "description: A demo skill.",
  "---",
  "",
  "# Demo (attached)",
  "",
  "## Checks",
  "",
  "1. On `01-home.png`: Is the headline visible?",
  "2. On `02-menu.png`: Is the menu open?",
  "",
].join("\n");

function line(event: unknown): string {
  return JSON.stringify(event);
}

function verdictCall(callId: string, command: string): string[] {
  return [
    line({
      type: "tool_use",
      tool_call_id: callId,
      name: "terminal",
      input: { command },
    }),
    line({
      type: "tool_result",
      tool_call_id: callId,
      output: '{"output": "ok", "exit_code": 0}',
    }),
  ];
}

function resultLine(text: string): string {
  return line({
    type: "result",
    session_id: "",
    exit_code: 0,
    text,
    tokens: { input: 1000, output: 200, cache_read: 0, cache_write: 0 },
  });
}

interface IFixture {
  root: string;
  plan: IAgentStepPlan;
  fakeDir: string;
}

// A Hermes source (hermes/ of the repo) with the step's skill and another, and the step's plan.
function fixture(
  scenario: IFakeHermesScenario,
  overrides: Partial<IAgentStepPlan> = {}
): IFixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agent-step-"));
  const sharedFolder = path.join(root, "nemo-qa", "hermes");
  const skillsFolder = path.join(root, "hermes", "skills");
  const skillFolder = path.join(skillsFolder, SKILL);
  fs.mkdirSync(path.join(skillFolder, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(skillFolder, "SKILL.md"), "the check rendering");
  fs.writeFileSync(path.join(skillFolder, "skill.yaml"), "title: Demo\n");
  fs.writeFileSync(path.join(skillFolder, "scripts", "helper.py"), "pass\n");
  fs.mkdirSync(path.join(skillsFolder, "qa-other"));
  fs.mkdirSync(sharedFolder, { recursive: true });
  fs.writeFileSync(path.join(sharedFolder, "qa-shared.md"), "# shared\n");
  fs.writeFileSync(path.join(sharedFolder, "qa-mark.js"), "(() => 1)()\n");
  const fakeDir = path.join(root, "fake");
  const hermes = writeFakeHermes(fakeDir, scenario);
  const plan: IAgentStepPlan = {
    hermes,
    dir: path.join(root, "run", "agent-steps", "t1-r0-1"),
    skill: {
      name: SKILL,
      origin: "repo",
      version: null,
      yaml: "title: Demo\n",
      folder: skillFolder,
    },
    skillMd: SKILL_MD,
    query: `/${SKILL} demo`,
    model: {
      provider: "custom",
      model: "gpt-test",
      baseUrl: "http://127.0.0.1:7999/api/ai/v1",
      keyEnv: AGENT_KEY_VARIABLE,
      streaming: false,
    },
    key: TOKEN,
    cdpUrl: "http://127.0.0.1:9333",
    maxTurns: 30,
    timeCapMs: 60_000,
    graceMs: 60_000,
    variables: {
      QA_DEMO_URL: "https://demo.example.com",
      QA_DATA_PREFIX: "[SMOKE] E2E r1 ",
    },
    skillsFolder,
    sharedFolder,
    usdPerMillion: { input: 1, output: 10 },
    chatEnded: async () => undefined,
    budgetUsd: null,
    tracking: null,
    meterEveryMs: 50,
    ...overrides,
  };
  return { root, plan, fakeDir };
}

function cleanUp(root: string): void {
  fs.rmSync(root, { recursive: true, force: true });
}

const keyFileOf = (plan: IAgentStepPlan): string =>
  path.join(plan.dir, "home", ".hermes", ".env");

describe("runHermesInStep", () => {
  it("RESULT: PASS passes and each VERDICT is a check with its screenshot", async () => {
    const { root, plan } = fixture({
      writes: { "nemo-output/landing/01-home.png": "png" },
      lines: [
        ...verdictCall(
          "a",
          'echo "VERDICT 1 · yes · 0.9 · the headline shows"'
        ),
        ...verdictCall("b", 'echo "VERDICT 2 · no · 0.8 · it stays shut"'),
        resultLine("Report: fine.\nRESULT: PASS all good"),
      ],
    });
    try {
      const result = await runHermesInStep(plan, new HermesProcesses());
      assert.equal(result.ending, "passed");
      assert.deepEqual(result.errors, []);
      assert.match(result.report, /RESULT: PASS all good/);
      assert.deepEqual(
        result.checks.map((check) => [
          check.question,
          check.verdict,
          check.image,
        ]),
        [
          ["Is the headline visible?", "pass", "01-home.png"],
          ["Is the menu open?", "fail", "02-menu.png"],
        ]
      );
      assert.deepEqual(result.screenshots, [
        path.join(plan.dir, "home", "nemo-output", "landing", "01-home.png"),
      ]);
      // 1000 input at $1 and 200 output at $10 per million.
      assert.equal(result.usage?.estimatedUsd, 0.003);
    } finally {
      cleanUp(root);
    }
  });

  it("every check of the skill is listed: chained verdicts read, the latest by number, the missing ones 'no verdict recorded'", async () => {
    const skillMd = SKILL_MD.replace(
      "2. On `02-menu.png`: Is the menu open?",
      [
        "2. On `02-menu.png`: Is the menu open?",
        "3. On `03-footer.png`: Is the headline visible?",
      ].join("\n")
    );
    const { root, plan } = fixture(
      {
        lines: [
          ...verdictCall(
            "a",
            'echo "VERDICT 1 · no · 0.5 · hm" && echo "VERDICT 3 · yes · 0.9 · the footer is fine"'
          ),
          ...verdictCall("b", 'echo "VERDICT 1 · yes · 0.9 · now whole"'),
          resultLine("RESULT: PASS"),
        ],
      },
      { skillMd }
    );
    try {
      const result = await runHermesInStep(plan, new HermesProcesses());
      assert.deepEqual(
        result.checks.map((check) => [
          check.question,
          check.verdict,
          check.image,
          check.reason,
        ]),
        [
          ["Is the headline visible?", "pass", "01-home.png", "now whole"],
          ["Is the menu open?", null, "02-menu.png", "no verdict recorded"],
          [
            "Is the headline visible?",
            "pass",
            "03-footer.png",
            "the footer is fine",
          ],
        ]
      );
    } finally {
      cleanUp(root);
    }
  });

  it("RESULT: FAIL fails with that line", async () => {
    const { root, plan } = fixture({
      lines: [resultLine("RESULT: FAIL — the menu does not open")],
    });
    try {
      const result = await runHermesInStep(plan, new HermesProcesses());
      assert.equal(result.ending, "failed");
      assert.equal(result.errors[0], "RESULT: FAIL — the menu does not open");
    } finally {
      cleanUp(root);
    }
  });

  it("a Hermes that never finishes is stopped at the time cap and grace: timedout, 'did not finish within', its key file gone", async () => {
    const { root, plan, fakeDir } = fixture(
      { lines: [], hangMs: 60_000 },
      { timeCapMs: 500, graceMs: 500 }
    );
    try {
      const started = Date.now();
      const result = await runHermesInStep(plan, new HermesProcesses());
      assert.ok(Date.now() - started < 30_000);
      assert.equal(result.ending, "timedout");
      assert.match(result.errors[0] ?? "", /^the agent did not finish within /);
      assert.equal(fs.existsSync(keyFileOf(plan)), false);
      const calls = readFakeCalls(fakeDir);
      assert.ok(
        calls.some(
          (call) => call.argv[0] === "gateway" && call.argv[1] === "stop"
        )
      );
    } finally {
      cleanUp(root);
    }
  });

  it("a Hermes that reaches its budget while it runs is interrupted: failed, 'stopped at the budget', its key file gone, the spend counted", async () => {
    // $0.003 every 100 ms (2,000 input tokens at $1, 100 output at $10 a million).
    const { root, plan, fakeDir } = fixture(
      {
        lines: [],
        hangMs: 60_000,
        spend: { everyMs: 100, input: 2000, output: 100 },
        onInterrupt: [
          line({ type: "tool_use", tool_call_id: "x", name: "interrupted" }),
          line({
            type: "result",
            session_id: "",
            exit_code: 130,
            text: "",
            tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0 },
          }),
        ],
        exitCode: 130,
      },
      { budgetUsd: 0.01 }
    );
    try {
      const started = Date.now();
      const result = await runHermesInStep(plan, new HermesProcesses());
      assert.ok(Date.now() - started < 10_000);
      assert.equal(result.ending, "failed");
      assert.match(
        result.errors[0] ?? "",
        /^stopped at the budget of \$0\.010: the agent spent about \$0\.01\d by then$/
      );
      const spent = result.usage?.estimatedUsd ?? 0;
      assert.ok(spent >= 0.01 && spent < 0.02, String(spent));
      assert.equal(fs.existsSync(keyFileOf(plan)), false);
      // SIGINT first (Hermes ends its chat), then its gateway.
      assert.match(fs.readFileSync(result.streamFile, "utf8"), /interrupted/);
      assert.ok(
        readFakeCalls(fakeDir).some(
          (call) => call.argv[0] === "gateway" && call.argv[1] === "stop"
        )
      );
    } finally {
      cleanUp(root);
    }
  });

  it("a Hermes within its budget runs to its end", async () => {
    const { root, plan } = fixture(
      {
        lines: [resultLine("RESULT: PASS")],
        hangMs: 400,
        spend: { everyMs: 100, input: 100, output: 10 },
      },
      { budgetUsd: 0.5 }
    );
    try {
      const result = await runHermesInStep(plan, new HermesProcesses());
      assert.equal(result.ending, "passed");
    } finally {
      cleanUp(root);
    }
  });

  it("the step lists its running Hermes for the process that started the run, then marks it ended with what it spent", async () => {
    const tracking = fs.mkdtempSync(path.join(os.tmpdir(), "tracking-"));
    const { root, plan } = fixture(
      {
        lines: [resultLine("RESULT: PASS")],
        hangMs: 600,
        spend: { everyMs: 100, input: 1000, output: 0 },
      },
      { tracking }
    );
    try {
      const running = runHermesInStep(plan, new HermesProcesses());
      let seen: ReturnType<typeof trackedHermesIn> = [];
      const deadline = Date.now() + 10_000;
      while (seen.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        seen = trackedHermesIn(tracking);
      }
      assert.equal(seen.length, 1);
      assert.equal(seen[0]?.ended, false);
      assert.equal(seen[0]?.hermesHome, path.join(plan.dir, "home", ".hermes"));
      assert.ok((seen[0]?.pid ?? 0) > 0);
      await running;
      const [after] = trackedHermesIn(tracking);
      assert.equal(after?.ended, true);
      assert.ok((after?.spentUsd ?? 0) > 0);
      assert.equal(spentInTracked(tracking), after?.spentUsd);
    } finally {
      cleanUp(root);
      fs.rmSync(tracking, { recursive: true, force: true });
    }
  });

  it("a step folder used by an earlier run keeps none of its screenshots or stream", async () => {
    const { root, plan } = fixture({ lines: [resultLine("RESULT: PASS")] });
    try {
      const stale = path.join(plan.dir, "home", "nemo-output", "old", "x.png");
      fs.mkdirSync(path.dirname(stale), { recursive: true });
      fs.writeFileSync(stale, "png");
      fs.writeFileSync(path.join(plan.dir, "stream.ndjson"), "earlier run\n");
      const result = await runHermesInStep(plan, new HermesProcesses());
      assert.deepEqual(result.screenshots, []);
      assert.doesNotMatch(
        fs.readFileSync(result.streamFile, "utf8"),
        /earlier run/
      );
    } finally {
      cleanUp(root);
    }
  });

  it("killAll stops a running chat and removes its key file", async () => {
    const { root, plan, fakeDir } = fixture({ lines: [], hangMs: 60_000 });
    try {
      const processes = new HermesProcesses();
      const running = runHermesInStep(plan, processes);
      // The chat has started once the fake recorded it.
      const deadline = Date.now() + 10_000;
      while (
        !readFakeCalls(fakeDir).some((call) => call.argv[0] === "chat") &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(fs.existsSync(keyFileOf(plan)), true);
      processes.killAll();
      assert.equal(fs.existsSync(keyFileOf(plan)), false);
      const result = await running;
      assert.notEqual(result.ending, "passed");
    } finally {
      cleanUp(root);
    }
  });

  it("the run token reaches Hermes only through .hermes/.env", async () => {
    const { root, plan, fakeDir } = fixture({
      lines: [
        line({ type: "system", subtype: "init", model: "m", key: TOKEN }),
        resultLine(`RESULT: PASS ${TOKEN}`),
      ],
    });
    // The test's own environment holds it too (a server console's run): Hermes's still must not.
    const parentToken = process.env.QA_AI_PROXY_TOKEN;
    process.env.QA_AI_PROXY_TOKEN = TOKEN;
    try {
      const result = await runHermesInStep(plan, new HermesProcesses());
      const chat = readFakeCalls(fakeDir).find(
        (call) => call.argv[0] === "chat"
      );
      assert.ok(chat !== undefined);
      assert.equal(chat.envFile, `${AGENT_KEY_VARIABLE}=${TOKEN}\n`);
      assert.match(chat.config ?? "", /"key_env": "QA_AGENT_STEP_KEY"/);
      assert.doesNotMatch(chat.config ?? "", new RegExp(TOKEN));
      assert.equal(
        Object.values(chat.env).some((value) => value.includes(TOKEN)),
        false
      );
      assert.equal(
        chat.argv.some((arg) => arg.includes(TOKEN)),
        false
      );
      assert.equal(fs.existsSync(keyFileOf(plan)), false);
      assert.doesNotMatch(
        fs.readFileSync(result.streamFile, "utf8"),
        new RegExp(TOKEN)
      );
      assert.doesNotMatch(result.report, new RegExp(TOKEN));
      assert.equal(chat.env.QA_AI_PROXY_TOKEN, undefined);
    } finally {
      if (parentToken === undefined) {
        delete process.env.QA_AI_PROXY_TOKEN;
      } else {
        process.env.QA_AI_PROXY_TOKEN = parentToken;
      }
      cleanUp(root);
    }
  });

  it("chatEnded runs once the chat ended and before the gateway stops; the exported session is not kept", async () => {
    const { root, plan, fakeDir } = fixture({
      lines: [
        line({
          type: "result",
          session_id: "s-1",
          exit_code: 0,
          text: "RESULT: PASS",
        }),
      ],
      session: { input_tokens: 10, output_tokens: 2 },
    });
    const seenAtEnd: string[][] = [];
    plan.chatEnded = async () => {
      seenAtEnd.push(readFakeCalls(fakeDir).map((call) => call.argv[0] ?? ""));
    };
    try {
      await runHermesInStep(plan, new HermesProcesses());
      assert.deepEqual(seenAtEnd, [["chat"]]);
      const commands = readFakeCalls(fakeDir).map((call) =>
        call.argv.slice(0, 2).join(" ")
      );
      assert.ok(commands.includes("gateway stop"), commands.join(", "));
      assert.ok(commands.includes("sessions export"), commands.join(", "));
      assert.equal(fs.existsSync(path.join(plan.dir, "session.jsonl")), false);
    } finally {
      cleanUp(root);
    }
  });

  it("a chatEnded that throws still stops the gateway", async () => {
    const { root, plan, fakeDir } = fixture({
      lines: [resultLine("RESULT: PASS")],
    });
    plan.chatEnded = async () => {
      throw new Error("the page is gone");
    };
    try {
      await assert.rejects(
        runHermesInStep(plan, new HermesProcesses()),
        /the page is gone/
      );
      assert.ok(
        readFakeCalls(fakeDir).some(
          (call) => call.argv[0] === "gateway" && call.argv[1] === "stop"
        )
      );
    } finally {
      cleanUp(root);
    }
  });

  it("Hermes reads the attached SKILL.md and the config attaches over CDP (no executable_path, no vault call)", async () => {
    const { root, plan, fakeDir } = fixture({
      lines: [resultLine("RESULT: PASS")],
    });
    try {
      await runHermesInStep(plan, new HermesProcesses());
      const calls = readFakeCalls(fakeDir);
      const home = path.join(plan.dir, "home");
      const hermesHome = path.join(home, ".hermes");
      // Every call runs in the step's own home, never the user's.
      for (const call of calls) {
        assert.equal(call.home, home);
        assert.equal(call.hermesHome, hermesHome);
      }
      assert.equal(
        calls.some((call) => call.argv[0] === "vault"),
        false
      );
      const chat = calls.find((call) => call.argv[0] === "chat");
      assert.ok(chat !== undefined);
      assert.equal(chat.argv[chat.argv.indexOf("-q") + 1], `/${SKILL} demo`);
      assert.equal(
        chat.argv[chat.argv.indexOf("--base-url") + 1],
        "http://127.0.0.1:7999/api/ai/v1"
      );
      assert.equal(chat.env.QA_DEMO_URL, "https://demo.example.com");
      const config: unknown = JSON.parse(chat.config ?? "null");
      assert.deepEqual(
        config !== null && typeof config === "object" && "browser" in config
          ? config.browser
          : null,
        { cdp_url: "http://127.0.0.1:9333", allow_private_urls: true }
      );
      assert.doesNotMatch(chat.config ?? "", /executable_path/);
      const linked = path.join(hermesHome, "skills", SKILL);
      assert.equal(
        fs.readFileSync(path.join(linked, "SKILL.md"), "utf8"),
        SKILL_MD
      );
      assert.equal(
        fs.readFileSync(path.join(linked, "scripts", "helper.py"), "utf8"),
        "pass\n"
      );
      assert.ok(fs.existsSync(path.join(hermesHome, "skills", "qa-other")));
      assert.ok(fs.existsSync(path.join(hermesHome, "qa-shared.md")));
    } finally {
      cleanUp(root);
    }
  });
});

const OPENAI_ROLE: IAiModelSettings = {
  protocol: "openai",
  model: "gpt-test",
  baseUrl: null,
  keyVariable: "QA_AI_STEP_TEST_OPENAI_KEY",
  vision: true,
  usdPerMillion: { input: 1, output: 2 },
  params: {},
};

const ANTHROPIC_ROLE: IAiModelSettings = {
  ...OPENAI_ROLE,
  protocol: "anthropic",
  model: "claude-test",
  keyVariable: "QA_AI_STEP_TEST_ANTHROPIC_KEY",
};

describe("agentStepModel", () => {
  it("openai role direct", () => {
    assert.deepEqual(
      agentStepModel("tools", OPENAI_ROLE, {
        QA_AI_STEP_TEST_OPENAI_KEY: "sk-openai",
      }),
      {
        model: {
          provider: "custom",
          model: "gpt-test",
          baseUrl: "https://api.openai.com/v1",
          keyEnv: AGENT_KEY_VARIABLE,
          streaming: false,
        },
        key: "sk-openai",
      }
    );
    assert.equal(
      agentStepModel("tools", OPENAI_ROLE, {}),
      "QA_AI_STEP_TEST_OPENAI_KEY is not set"
    );
  });

  it("anthropic role direct", () => {
    assert.deepEqual(
      agentStepModel("strong", ANTHROPIC_ROLE, {
        QA_AI_STEP_TEST_ANTHROPIC_KEY: "sk-ant",
      }),
      {
        model: {
          provider: "anthropic",
          model: "claude-test",
          baseUrl: null,
          keyEnv: "ANTHROPIC_API_KEY",
          streaming: true,
        },
        key: "sk-ant",
      }
    );
  });

  it("proxy → custom at <url>/api/ai/v1 with the token", () => {
    assert.deepEqual(
      agentStepModel("tools", OPENAI_ROLE, {
        QA_AI_PROXY_URL: "http://127.0.0.1:7357/",
        QA_AI_PROXY_TOKEN: "tok-1",
        QA_AI_STEP_TEST_OPENAI_KEY: "sk-openai",
      }),
      {
        model: {
          provider: "custom",
          model: "gpt-test",
          baseUrl: "http://127.0.0.1:7357/api/ai/v1",
          keyEnv: AGENT_KEY_VARIABLE,
          streaming: false,
        },
        key: "tok-1",
      }
    );
  });

  it("anthropic through the proxy is refused", () => {
    assert.equal(
      agentStepModel("strong", ANTHROPIC_ROLE, {
        QA_AI_PROXY_URL: "http://127.0.0.1:7357",
        QA_AI_PROXY_TOKEN: "tok-1",
      }),
      "through the console's model proxy the agent step takes an OpenAI model (ai.agent.model is strong)"
    );
  });
});
