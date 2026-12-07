import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { checkReportSchema } from "../check/report";
import type {
  IAgentCmdOptions,
  IAgentOutcome,
  IAgentRun,
  ICheckOptions,
  ICheckRun,
  IMcpRunners,
  IMcpServerDeps,
  IMcpTestInput,
  IMcpTestList,
  IMcpTestRun,
} from "../types";
import { createMcpServer } from "./server";

// nemo mcp's server through the SDK's in-memory transport and a real client, with fake runners:
// no browser, no model, no Hermes. Each test builds its own server.

const KEY = "sk-test-0123456789abcdef";

const REPORT = checkReportSchema.parse({
  version: "0.0.0-test",
  url: "https://example.com",
  baseUrl: "https://example.com",
  ok: false,
  error: null,
  devices: ["desktop", "phone"],
  phoneDevice: "Pixel 7",
  pages: [
    { path: "/", device: "desktop", ok: true, problems: [] },
    {
      path: "/",
      device: "phone",
      ok: false,
      problems: [
        {
          kind: "layout",
          message: "the page is wider than the phone's screen",
        },
      ],
    },
  ],
  skipped: [],
  counts: { pages: 1, checks: 2, passed: 1, problems: 1 },
  reportDirs: ["nemo-check-report/desktop", "nemo-check-report/phone"],
  reportUrl: null,
});

const OUTCOME: IAgentOutcome = {
  verdict: "pass",
  reason: "nothing in fail_if happened",
  checks: [
    {
      question: "Is every price readable?",
      verdict: "pass",
      confidence: 0.9,
      reason: "all four are",
      image: null,
    },
  ],
  notes: [`the key ${KEY} showed up in a note`],
  report: "RESULT: PASS",
  model: "gpt-6-luna",
  spendUsd: 0.02,
  screenshots: [
    { name: "01-start.png", file: "/tmp/shots/01-start.png" },
    { name: "02-pricing.png", file: "/tmp/shots/02-pricing.png" },
    { name: "02-pricing-marked.png", file: "/tmp/shots/02-pricing-marked.png" },
    { name: "03-footer.png", file: "/tmp/shots/03-footer.png" },
  ],
};

const LIST: IMcpTestList = {
  project: "/p",
  defaultEnvironment: "demo",
  defaultProfile: "smoke",
  environments: [
    {
      name: "demo",
      baseUrl: "https://example.com",
      guarded: false,
      device: null,
    },
  ],
  profiles: [{ name: "smoke", tiers: ["smoke"] }],
  suites: [
    {
      file: "tests/landing.test.yaml",
      suite: "Landing",
      tier: "smoke",
      tags: ["demo"],
      environments: null,
      tests: [{ title: "opens", skip: false }],
    },
  ],
  problems: [],
};

const TEST_RUN: IMcpTestRun = {
  exitCode: 1,
  summary: {
    counts: { passed: 9, failed: 1, flaky: 0, skipped: 0 },
    failed: [
      {
        project: "demo:smoke",
        file: "tests/landing.test.yaml",
        suite: "Landing",
        title: "opens",
        location: "tests/landing.test.yaml:9",
        step: '02 expect role "heading" visible',
        error: "expect(locator).toBeVisible() failed",
      },
    ],
    errors: [],
  },
  htmlReport: "/p/reports/html/index.html",
  outputTail: "",
};

interface ICalls {
  check: ICheckOptions[];
  agent: IAgentCmdOptions[];
  test: IMcpTestInput[];
  aborted: string[];
}

function checkRun(outputDir: string): ICheckRun {
  return {
    exitCode: 1,
    report: REPORT,
    results: [],
    reportFolder: path.join(outputDir, "nemo-check-report"),
    reportFile: path.join(outputDir, "nemo-check.html"),
    files: {},
    keptProject: null,
  };
}

function agentRun(outcome: IAgentOutcome): IAgentRun {
  return {
    exitCode: 0,
    outcome,
    error: null,
    reportFile: "/tmp/out/nemo-agent.html",
    files: {},
    hermes: "/bin/hermes",
    choice: null,
    spentUsd: outcome.spendUsd ?? 0,
    keptProject: null,
    crystallized: null,
  };
}

function fakeRunners(
  calls: ICalls,
  overrides: Partial<IMcpRunners> = {}
): IMcpRunners {
  return {
    check: async (options, context) => {
      calls.check.push(options);
      context.progress("checking 1 page on desktop…");
      return checkRun(context.outputDir);
    },
    agent: async (options) => {
      calls.agent.push(options);
      return agentRun(OUTCOME);
    },
    target: async (_root, environment, profile) => ({
      environment: environment ?? "demo",
      profile: profile ?? "smoke",
      baseUrl: "https://example.com",
      tiers: ["smoke"],
      guarded: environment === "prod",
    }),
    test: async (input) => {
      calls.test.push(input);
      return TEST_RUN;
    },
    listTests: async () => LIST,
    validate: async () => ({
      lines: ["demo × smoke: smoke 3"],
      problems: ['tests/broken.test.yaml:4: unknown step "clik"'],
    }),
    images: async (files) =>
      new Map(
        [...files.keys()].map((name) => [
          name,
          `data:image/jpeg;base64,${Buffer.from(name).toString("base64")}`,
        ])
      ),
    ...overrides,
  };
}

function tempFolder(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function projectFolder(): string {
  const folder = tempFolder("nemo-mcp-project-");
  fs.writeFileSync(path.join(folder, "nemo.config.yaml"), "environments: {}\n");
  return folder;
}

async function connect(
  overrides: Partial<IMcpServerDeps> = {},
  runnerOverrides: Partial<IMcpRunners> = {}
): Promise<{ client: Client; calls: ICalls; close: () => Promise<void> }> {
  const calls: ICalls = { check: [], agent: [], test: [], aborted: [] };
  const server = createMcpServer({
    runners: fakeRunners(calls, runnerOverrides),
    env: {},
    cwd: tempFolder("nemo-mcp-cwd-"),
    outputRoot: tempFolder("nemo-mcp-out-"),
    maxSpendUsd: 2,
    queueWaitMs: 60_000,
    version: "0.0.0-test",
    log: () => undefined,
    ...overrides,
  });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "unit", version: "0" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return {
    client,
    calls,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

type ICallResult = Awaited<ReturnType<Client["callTool"]>>;

function textOf(result: ICallResult): string {
  const content = Array.isArray(result.content) ? result.content : [];
  return content
    .flatMap((part: unknown) =>
      typeof part === "object" &&
      part !== null &&
      "type" in part &&
      part.type === "text" &&
      "text" in part &&
      typeof part.text === "string"
        ? [part.text]
        : []
    )
    .join("\n");
}

function structuredOf(result: ICallResult): Record<string, unknown> {
  return z.record(z.string(), z.unknown()).parse(result.structuredContent);
}

function imagesOf(result: ICallResult): string[] {
  const content = Array.isArray(result.content) ? result.content : [];
  return content.flatMap((part: unknown) =>
    typeof part === "object" &&
    part !== null &&
    "type" in part &&
    part.type === "image" &&
    "data" in part &&
    typeof part.data === "string"
      ? [Buffer.from(part.data, "base64").toString("utf8")]
      : []
  );
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("tools/list: the five tools, in order, with input and output schemas", async () => {
  const { client, close } = await connect();
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    [
      "nemo_check",
      "nemo_agent",
      "nemo_test",
      "nemo_list_tests",
      "nemo_validate",
    ]
  );
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  assert.deepEqual(byName.get("nemo_check")?.inputSchema.required, ["url"]);
  assert.deepEqual(byName.get("nemo_agent")?.inputSchema.required, [
    "url",
    "task",
  ]);
  assert.deepEqual(
    Object.keys(byName.get("nemo_test")?.inputSchema.properties ?? {}),
    ["grep", "env", "profile", "project", "allow_prod"]
  );
  assert.deepEqual(
    Object.keys(byName.get("nemo_agent")?.inputSchema.properties ?? {}),
    [
      "url",
      "task",
      "path",
      "device",
      "desktop",
      "fail_if",
      "checks",
      "budget_usd",
      "max_turns",
      "crystallize",
    ]
  );
  for (const tool of tools) {
    assert.equal(tool.outputSchema?.type, "object", tool.name);
    assert.ok((tool.description ?? "").includes("Costs"), tool.name);
  }
  assert.equal(byName.get("nemo_check")?.annotations?.readOnlyHint, true);
  await close();
});

test("nemo_check: runs the check with the defaults and answers its Markdown, JSON and report", async () => {
  const { client, calls, close } = await connect();
  const result = await client.callTool({
    name: "nemo_check",
    arguments: { url: "example.com", pages: 3 },
  });
  assert.equal(result.isError, undefined);
  const [options] = calls.check;
  assert.equal(options?.url, "https://example.com");
  assert.equal(options?.pages, 3);
  assert.deepEqual(options?.devices, ["desktop", "phone"]);
  assert.equal(options?.phoneDevice, "Pixel 7");
  assert.match(textOf(result), /nemo check/);
  assert.match(textOf(result), /wider than the phone's screen/);
  assert.match(textOf(result), /One-file HTML report .*nemo-check\.html/);
  const structured = structuredOf(result);
  assert.equal(structured.ok, false);
  assert.match(String(structured.htmlReport), /nemo-check\.html$/);
  const dirs = structured.reportDirs;
  assert.ok(Array.isArray(dirs));
  for (const folder of dirs) {
    assert.ok(path.isAbsolute(String(folder)), String(folder));
  }
  await close();
});

test("nemo_check: phone only, another phone", async () => {
  const { client, calls, close } = await connect();
  await client.callTool({
    name: "nemo_check",
    arguments: {
      url: "http://localhost:3000",
      desktop: false,
      device: "Galaxy S24",
    },
  });
  assert.deepEqual(calls.check[0]?.devices, ["phone"]);
  assert.equal(calls.check[0]?.phoneDevice, "Galaxy S24");
  assert.equal(calls.check[0]?.url, "http://localhost:3000");
  await close();
});

test("nemo_check: a bad URL, credentials in the URL, no device and an unknown phone are refused", async () => {
  const { client, calls, close } = await connect();
  const bad = await client.callTool({
    name: "nemo_check",
    arguments: { url: "ftp://example.com" },
  });
  assert.equal(bad.isError, true);
  assert.match(textOf(bad), /not a web address/);

  const credentials = await client.callTool({
    name: "nemo_check",
    arguments: { url: "https://user:secret@example.com" },
  });
  assert.equal(credentials.isError, true);
  assert.match(textOf(credentials), /credentials in the URL are refused/);

  const nothing = await client.callTool({
    name: "nemo_check",
    arguments: { url: "https://example.com", desktop: false, phone: false },
  });
  assert.equal(nothing.isError, true);
  assert.match(textOf(nothing), /desktop: false and phone: false/);

  const iphone = await client.callTool({
    name: "nemo_check",
    arguments: { url: "https://example.com", device: "iPhone 15" },
  });
  assert.equal(iphone.isError, true);
  assert.match(textOf(iphone), /^device: /m);
  assert.equal(calls.check.length, 0);
  await close();
});

test("nemo_check: a start page that does not load is an error in words", async () => {
  const { client, close } = await connect(
    {},
    {
      check: async (_options, context) => ({
        ...checkRun(context.outputDir),
        exitCode: 2,
        report: { ...REPORT, error: "https://example.com did not load: 503" },
      }),
    }
  );
  const result = await client.callTool({
    name: "nemo_check",
    arguments: { url: "https://example.com" },
  });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /could not run: .*503/);
  await close();
});

test("nemo_check: progress lines reach a client that asked for them", async () => {
  const { client, close } = await connect();
  const messages: string[] = [];
  await client.callTool(
    { name: "nemo_check", arguments: { url: "https://example.com" } },
    undefined,
    { onprogress: (progress) => messages.push(progress.message ?? "") }
  );
  assert.deepEqual(messages, ["checking 1 page on desktop…"]);
  await close();
});

test("nemo_agent: without a model key it says how to set one in the client's config", async () => {
  const { client, calls, close } = await connect({ env: {} });
  const result = await client.callTool({
    name: "nemo_agent",
    arguments: { url: "https://example.com", task: "check the pricing" },
  });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /OPENAI_API_KEY or ANTHROPIC_API_KEY/);
  assert.match(textOf(result), /claude mcp add nemo -e OPENAI_API_KEY=/);
  assert.equal(calls.agent.length, 0);
  await close();
});

test("nemo_agent: the verdict, checks, notes, spend and three images, marked first, no key anywhere", async () => {
  const { client, calls, close } = await connect({
    env: { OPENAI_API_KEY: KEY },
  });
  const result = await client.callTool({
    name: "nemo_agent",
    arguments: {
      url: "https://example.com/pricing",
      task: "check the pricing",
      fail_if: ["a price is missing"],
      checks: ["Is every price readable?"],
      budget_usd: 0.25,
    },
  });
  assert.equal(result.isError, undefined);
  const [options] = calls.agent;
  assert.equal(options?.baseUrl, "https://example.com");
  assert.equal(options?.path, "/pricing");
  assert.equal(options?.device, "Pixel 7");
  assert.deepEqual(options?.failIf, ["a price is missing"]);
  assert.equal(options?.budgetUsd, 0.25);
  const text = textOf(result);
  assert.match(text, /PASS: nothing in fail_if happened/);
  assert.match(text, /✓ Is every price readable\? — all four are/);
  assert.match(text, /Spent about \$0\.02 on gpt-6-luna/);
  assert.match(text, /may spend \$1\.98 more/);
  assert.deepEqual(imagesOf(result), [
    "02-pricing-marked.png",
    "01-start.png",
    "02-pricing.png",
  ]);
  assert.equal(structuredOf(result).verdict, "pass");
  assert.equal(structuredOf(result).serverSpendUsd, 0.02);
  assert.ok(!JSON.stringify(result).includes(KEY), "the key leaked");
  assert.match(JSON.stringify(result), /•••/);
  await close();
});

test("nemo_agent: desktop with a device, a bad path and a bad budget are refused", async () => {
  const { client, calls, close } = await connect({
    env: { QA_AI_ANTHROPIC_KEY: KEY },
  });
  const both = await client.callTool({
    name: "nemo_agent",
    arguments: {
      url: "https://example.com",
      task: "look",
      desktop: true,
      device: "Pixel 7",
    },
  });
  assert.equal(both.isError, true);
  assert.match(textOf(both), /device or desktop/);
  const badPath = await client.callTool({
    name: "nemo_agent",
    arguments: { url: "https://example.com", task: "look", path: "pricing" },
  });
  assert.equal(badPath.isError, true);
  const budget = await client.callTool({
    name: "nemo_agent",
    arguments: { url: "https://example.com", task: "look", budget_usd: 50 },
  });
  assert.equal(budget.isError, true);
  assert.equal(calls.agent.length, 0);
  await close();
});

test("nemo_agent: the server's spend limit caps each call's budget, then refuses", async () => {
  const spends = [0.04, 0.009];
  const { client, calls, close } = await connect(
    { env: { OPENAI_API_KEY: KEY }, maxSpendUsd: 0.05 },
    {
      agent: async (options) => {
        calls.agent.push(options);
        return agentRun({ ...OUTCOME, spendUsd: spends.shift() ?? 0 });
      },
    }
  );
  const call = () =>
    client.callTool({
      name: "nemo_agent",
      arguments: { url: "https://example.com", task: "look" },
    });
  const first = await call();
  assert.equal(first.isError, undefined);
  assert.equal(calls.agent[0]?.budgetUsd, 0.05);
  const second = await call();
  assert.equal(second.isError, undefined);
  assert.ok(Math.abs((calls.agent[1]?.budgetUsd ?? 0) - 0.01) < 1e-9);
  const third = await call();
  assert.equal(third.isError, true);
  assert.match(textOf(third), /spend limit is reached/);
  assert.match(textOf(third), /--max-spend/);
  assert.equal(calls.agent.length, 2);
  await close();
});

test("nemo_agent: what a cancelled or failed call spent counts against --max-spend", async () => {
  const started = deferred();
  const runs: ((context: { signal: AbortSignal }) => Promise<IAgentRun>)[] = [
    // Cancelled while the agent ran: what it spent so far comes back with it.
    (context) =>
      new Promise((resolve) => {
        started.resolve();
        context.signal.addEventListener("abort", () =>
          resolve({
            ...agentRun(OUTCOME),
            exitCode: 3,
            outcome: null,
            error: "nemo agent was cancelled",
            spentUsd: 0.3,
          })
        );
      }),
    // Hermes failed after spending.
    async () => ({
      ...agentRun(OUTCOME),
      exitCode: 3,
      outcome: null,
      error: "the test did not run",
      spentUsd: 0.2,
    }),
    async () => agentRun({ ...OUTCOME, spendUsd: 0.01 }),
  ];
  const { client, calls, close } = await connect(
    { env: { OPENAI_API_KEY: KEY }, maxSpendUsd: 0.6 },
    {
      agent: (options, context) => {
        calls.agent.push(options);
        const run = runs.shift();
        return run === undefined
          ? Promise.reject(new Error("no run"))
          : run(context);
      },
    }
  );
  const controller = new AbortController();
  const cancelled = client.callTool(
    {
      name: "nemo_agent",
      arguments: { url: "https://example.com", task: "look" },
    },
    undefined,
    { signal: controller.signal }
  );
  await started.promise;
  controller.abort("stop");
  await assert.rejects(cancelled);
  // The server has counted it once the call ended there.
  await new Promise((resolve) => setTimeout(resolve, 50));
  const failed = await client.callTool({
    name: "nemo_agent",
    arguments: { url: "https://example.com", task: "look" },
  });
  assert.equal(failed.isError, true);
  // $0.60 less the cancelled call's $0.30.
  assert.ok(Math.abs((calls.agent[1]?.budgetUsd ?? 0) - 0.3) < 1e-9);
  const third = await client.callTool({
    name: "nemo_agent",
    arguments: { url: "https://example.com", task: "look" },
  });
  // Less the failed call's $0.20 too.
  assert.ok(Math.abs((calls.agent[2]?.budgetUsd ?? 0) - 0.1) < 1e-9);
  const structured = third.structuredContent;
  assert.ok(typeof structured === "object" && structured !== null);
  assert.ok(
    "serverSpendUsd" in structured &&
      typeof structured.serverSpendUsd === "number" &&
      Math.abs(structured.serverSpendUsd - 0.51) < 1e-9
  );
  await close();
});

test("nemo_agent: a run that did not start says why", async () => {
  const { client, close } = await connect(
    { env: { OPENAI_API_KEY: KEY } },
    {
      agent: async () => ({
        ...agentRun(OUTCOME),
        exitCode: 2,
        outcome: null,
        error: "Hermes Agent runs on Linux and macOS",
      }),
    }
  );
  const result = await client.callTool({
    name: "nemo_agent",
    arguments: { url: "https://example.com", task: "look" },
  });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /Hermes Agent runs on Linux and macOS/);
  await close();
});

test("nemo_agent: crystallize asks the run for it and returns the test's file and text", async () => {
  const yaml = "# Crystallized by nemo…\nsuite: The agent on example.com\n";
  const { client, calls, close } = await connect(
    { env: { OPENAI_API_KEY: KEY } },
    {
      agent: async (options) => {
        calls.agent.push(options);
        return {
          ...agentRun(OUTCOME),
          crystallized: {
            verified: true,
            file: "/tmp/out/nemo-crystallized/check-the-pricing.test.yaml",
            yaml,
            summary:
              "Crystallized: nemo-crystallized/check-the-pricing.test.yaml (2 steps, 3 checks), verified: passed",
          },
        };
      },
    }
  );
  const result = await client.callTool({
    name: "nemo_agent",
    arguments: {
      url: "https://example.com/pricing",
      task: "check the pricing",
      crystallize: true,
    },
  });
  assert.equal(result.isError, undefined);
  assert.equal(calls.agent[0]?.crystallize, true);
  assert.equal(calls.agent[0]?.crystallizeFile, null);
  // Into the call's own folder, whatever project the server's environment or a folder above
  // names; that folder for its caller only.
  const into = calls.agent[0]?.crystallizeFolder ?? "";
  assert.match(path.basename(into), /-agent-\d+$/);
  assert.equal(fs.statSync(into).mode & 0o777, 0o700);
  const text = textOf(result);
  assert.match(text, /Crystallized: .*verified: passed/);
  assert.match(text, /suite: The agent on example\.com/);
  assert.deepEqual(structuredOf(result).crystallized, {
    verified: true,
    file: "/tmp/out/nemo-crystallized/check-the-pricing.test.yaml",
    yaml,
    summary:
      "Crystallized: nemo-crystallized/check-the-pricing.test.yaml (2 steps, 3 checks), verified: passed",
  });
  await close();
});

test("nemo_test: no project is refused with what to do", async () => {
  const { client, calls, close } = await connect();
  const result = await client.callTool({ name: "nemo_test", arguments: {} });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /no nemo project in .*npx nemo init/s);
  const missing = await client.callTool({
    name: "nemo_test",
    arguments: { project: "/no/such/folder" },
  });
  assert.equal(missing.isError, true);
  assert.match(textOf(missing), /does not exist/);
  assert.equal(calls.test.length, 0);
  await close();
});

test("nemo_test: runs the project's tests and lists each failure with its file:line", async () => {
  const project = projectFolder();
  const { client, calls, close } = await connect({ cwd: project });
  const result = await client.callTool({
    name: "nemo_test",
    arguments: { grep: "@demo" },
  });
  assert.equal(result.isError, undefined);
  assert.deepEqual(calls.test[0], {
    root: project,
    environment: "demo",
    profile: "smoke",
    grep: "@demo",
  });
  const text = textOf(result);
  assert.match(text, /9 passed, 1 failed, 0 flaky, 0 skipped/);
  assert.match(text, /✗ tests\/landing\.test\.yaml:9 › Landing › opens/);
  assert.match(text, /step: 02 expect role "heading" visible/);
  assert.match(text, /HTML report: \/p\/reports\/html\/index\.html/);
  assert.equal(structuredOf(result).environment, "demo");
  await close();
});

test("nemo_test: prod runs only with allow_prod", async () => {
  const project = projectFolder();
  const { client, calls, close } = await connect();
  const refused = await client.callTool({
    name: "nemo_test",
    arguments: { project, env: "prod" },
  });
  assert.equal(refused.isError, true);
  assert.match(textOf(refused), /prod is a guarded .*allow_prod: true/s);
  assert.equal(calls.test.length, 0);
  const allowed = await client.callTool({
    name: "nemo_test",
    arguments: { project, env: "prod", allow_prod: true },
  });
  assert.equal(allowed.isError, undefined);
  assert.equal(calls.test[0]?.environment, "prod");
  await close();
});

test("nemo_test: an unknown environment and a run without a summary are errors in words", async () => {
  const project = projectFolder();
  const { client, close } = await connect(
    { cwd: project },
    {
      target: async () => {
        throw new Error('Unknown environment "stagin" — defines: demo');
      },
    }
  );
  const unknown = await client.callTool({
    name: "nemo_test",
    arguments: { env: "stagin" },
  });
  assert.equal(unknown.isError, true);
  assert.match(textOf(unknown), /Unknown environment "stagin"/);
  await close();

  const broken = await connect(
    { cwd: project },
    {
      test: async () => ({
        exitCode: 1,
        summary: null,
        htmlReport: null,
        outputTail: "nemo.config.yaml: tiers: required",
      }),
    }
  );
  const result = await broken.client.callTool({
    name: "nemo_test",
    arguments: {},
  });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /did not run its tests.*\n.*tiers: required/s);
  await broken.close();
});

test("nemo_list_tests and nemo_validate: the project's tests and problems", async () => {
  const project = projectFolder();
  const { client, close } = await connect({ cwd: project });
  const list = await client.callTool({
    name: "nemo_list_tests",
    arguments: {},
  });
  assert.equal(list.isError, undefined);
  assert.match(
    textOf(list),
    /tests\/landing\.test\.yaml — Landing \[tier smoke\] @demo/
  );
  assert.match(textOf(list), /  - opens/);
  assert.deepEqual(list.structuredContent, LIST);

  const validation = await client.callTool({
    name: "nemo_validate",
    arguments: {},
  });
  assert.equal(validation.isError, undefined);
  assert.match(
    textOf(validation),
    /✗ tests\/broken\.test\.yaml:4: unknown step/
  );
  assert.equal(structuredOf(validation).valid, false);
  await close();
});

test("queue: a heavy call waits for the one before it", async () => {
  const gate = deferred();
  const order: string[] = [];
  const { client, close } = await connect(
    { env: { OPENAI_API_KEY: KEY } },
    {
      check: async (_options, context) => {
        order.push("check started");
        await gate.promise;
        order.push("check done");
        return checkRun(context.outputDir);
      },
      agent: async () => {
        order.push("agent ran");
        return agentRun(OUTCOME);
      },
    }
  );
  const check = client.callTool({
    name: "nemo_check",
    arguments: { url: "https://example.com" },
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const agent = client.callTool({
    name: "nemo_agent",
    arguments: { url: "https://example.com", task: "look" },
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(order, ["check started"]);
  gate.resolve();
  await Promise.all([check, agent]);
  assert.deepEqual(order, ["check started", "check done", "agent ran"]);
  await close();
});

test("queue: a call that waits too long says busy; a light call does not wait", async () => {
  const gate = deferred();
  const { client, close } = await connect(
    { queueWaitMs: 100 },
    {
      check: async (_options, context) => {
        await gate.promise;
        return checkRun(context.outputDir);
      },
    }
  );
  const first = client.callTool({
    name: "nemo_check",
    arguments: { url: "https://example.com" },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const second = await client.callTool({
    name: "nemo_check",
    arguments: { url: "https://example.org" },
  });
  assert.equal(second.isError, true);
  assert.match(textOf(second), /nemo is busy/);
  const project = projectFolder();
  const light = await client.callTool({
    name: "nemo_validate",
    arguments: { project },
  });
  assert.equal(light.isError, undefined);
  gate.resolve();
  assert.equal((await first).isError, undefined);
  await close();
});

test("cancellation: a cancelled call aborts its runner", async () => {
  const started = deferred();
  const stopped = deferred();
  let aborted = false;
  const { client, close } = await connect(
    {},
    {
      check: (_options, context) =>
        new Promise<ICheckRun>((_resolve, reject) => {
          started.resolve();
          context.signal.addEventListener("abort", () => {
            aborted = true;
            stopped.resolve();
            reject(new Error("stopped"));
          });
        }),
    }
  );
  const controller = new AbortController();
  const call = client.callTool(
    { name: "nemo_check", arguments: { url: "https://example.com" } },
    undefined,
    { signal: controller.signal }
  );
  await started.promise;
  controller.abort("the person changed their mind");
  await assert.rejects(call);
  await stopped.promise;
  assert.equal(aborted, true);
  await close();
});

test("cancellation: a call cancelled while it waits leaves the queue", async () => {
  const gate = deferred();
  let checks = 0;
  const { client, close } = await connect(
    {},
    {
      check: async (_options, context) => {
        checks += 1;
        if (checks === 1) {
          await gate.promise;
        }
        return checkRun(context.outputDir);
      },
    }
  );
  const first = client.callTool({
    name: "nemo_check",
    arguments: { url: "https://example.com" },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const controller = new AbortController();
  const waiting = client.callTool(
    { name: "nemo_check", arguments: { url: "https://example.org" } },
    undefined,
    { signal: controller.signal }
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  controller.abort();
  await assert.rejects(waiting);
  gate.resolve();
  await first;
  const third = await client.callTool({
    name: "nemo_check",
    arguments: { url: "https://example.net" },
  });
  assert.equal(third.isError, undefined);
  assert.equal(checks, 2);
  await close();
});
