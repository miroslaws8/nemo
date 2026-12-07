import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { parse } from "yaml";
import { foundSkillProblem } from "../agent-skills";
import { e2eConfigSchema } from "../config";
import {
  DEFAULT_INLINE_FAIL_IF,
  inlineAgentOf,
  inlineSkill,
} from "../inline-agent";
import { writeGeneratedProject } from "../init/project";
import { testFileSchema } from "../schema";
import { stepByKeyword } from "../steps";
import type { IAgentCmdOptions, IAgentProjectInput } from "../types";
import { AGENT_PROVIDERS } from "./models";
import { AGENT_TEST_FILE, agentProjectFiles, agentTestName } from "./project";

const OPTIONS: IAgentCmdOptions = {
  url: "https://www.example.com/pricing",
  baseUrl: "https://www.example.com",
  path: "/pricing",
  task: "check the pricing page reads well on a phone: #1 & *all* prices",
  device: "Pixel 7",
  failIf: [],
  checks: [],
  model: null,
  budgetUsd: 0.5,
  maxTurns: 25,
  report: null,
  save: null,
  keep: false,
  crystallize: false,
  crystallizeFile: null,
  crystallizeFolder: null,
};

function input(overrides: Partial<IAgentCmdOptions> = {}): IAgentProjectInput {
  const [openai] = AGENT_PROVIDERS;
  assert.ok(openai !== undefined);
  return {
    options: { ...OPTIONS, ...overrides },
    provider: openai,
    model: "gpt-6-luna",
    usdPerMillion: { input: 0.1, output: 0.5 },
  };
}

const folders: string[] = [];
after(() => {
  for (const folder of folders) {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

function config(files: Record<string, string>) {
  const parsed = e2eConfigSchema.safeParse(
    parse(files["nemo.config.yaml"] ?? "")
  );
  assert.ok(parsed.success, parsed.error?.message);
  return parsed.data;
}

// The test file as the engine reads it: the file's schema, then each step's own.
function testFile(files: Record<string, string>) {
  const parsed = testFileSchema.safeParse(parse(files[AGENT_TEST_FILE] ?? ""));
  assert.ok(parsed.success, parsed.error?.message);
  for (const testCase of parsed.data.tests) {
    for (const step of testCase.steps) {
      for (const [keyword, args] of Object.entries(step)) {
        const registered = stepByKeyword(keyword);
        assert.ok(registered !== undefined, `no step ${keyword}`);
        const checked = registered.schema.safeParse(args);
        assert.ok(checked.success, `${keyword}: ${checked.error?.message}`);
      }
    }
  }
  return parsed.data;
}

test("the generated config validates: one environment with the phone, the ai tier with agent: true, the model and the budget", () => {
  const files = agentProjectFiles(input());
  assert.deepEqual(
    Object.keys(files).sort(),
    [AGENT_TEST_FILE, "nemo.config.yaml"].sort()
  );
  const settings = config(files);
  assert.deepEqual(Object.keys(settings.environments), ["site"]);
  assert.equal(settings.environments.site?.base_url, "https://www.example.com");
  assert.equal(settings.environments.site?.device, "Pixel 7");
  assert.equal(settings.environments.site?.credentials, undefined);
  assert.deepEqual(settings.tiers.ai, {
    description: settings.tiers.ai?.description,
    read_only: true,
    agent: true,
    workers: 1,
    retries: 0,
    needs: [],
  });
  assert.equal(settings.default_profile, "agent");
  assert.deepEqual(settings.profiles.agent?.tiers, ["ai"]);
  assert.equal(settings.error_monitor.auto_check, true);
  const ai = settings.ai;
  assert.ok(ai !== undefined);
  assert.equal(ai.agent?.model, "agent");
  assert.equal(ai.judge.model, "agent");
  assert.deepEqual(ai.models.agent, {
    protocol: "openai",
    model: "gpt-6-luna",
    key: "QA_AI_OPENAI_KEY",
    vision: true,
    params: {},
    usd_per_million: { input: 0.1, output: 0.5 },
  });
  assert.equal(ai.budget_usd_per_run, 0.5);
  assert.equal(ai.agent?.max_turns, 25);
  // The key itself is never written: only the variable's name.
  assert.doesNotMatch(files["nemo.config.yaml"] ?? "", /sk-/);

  const desktop = config(agentProjectFiles(input({ device: null })));
  assert.equal(desktop.environments.site?.device, undefined);
});

test("the generated test validates: goto the start path, then the inline agent step, read_only, the engine's fail_if by default", () => {
  const read = testFile(agentProjectFiles(input()));
  assert.equal(read.tier, "ai");
  assert.equal(read.tests.length, 1);
  const [only] = read.tests;
  assert.ok(only !== undefined);
  assert.equal(only.name, OPTIONS.task);
  assert.deepEqual(only.steps, [
    { goto: "/pricing" },
    { agent: { do: OPTIONS.task, safety: "read_only" } },
  ]);
  const agent = inlineAgentOf({ do: OPTIONS.task, safety: "read_only" });
  assert.ok(agent !== null);
  const skill = inlineSkill(agent, only.name);
  // The skill it builds is one an agent step runs (as the loader checks it).
  assert.equal(foundSkillProblem(skill), null);
  assert.deepEqual(parse(skill.yaml).fail_if, [DEFAULT_INLINE_FAIL_IF]);
});

test("--fail-if and --check become the step's fail_if and checks", () => {
  const read = testFile(
    agentProjectFiles(
      input({
        failIf: ["a price is cut off", "the page scrolls sideways"],
        checks: ["Is every price readable?"],
      })
    )
  );
  assert.deepEqual(read.tests[0]?.steps[1], {
    agent: {
      do: OPTIONS.task,
      fail_if: ["a price is cut off", "the page scrolls sideways"],
      checks: ["Is every price readable?"],
      safety: "read_only",
    },
  });
});

test("a long or multi-line task makes a test name on one line, shortened", () => {
  assert.equal(agentTestName("  look\n at   the page "), "look at the page");
  const long = agentTestName("word ".repeat(40));
  assert.ok(long.length <= 100);
  assert.ok(long.endsWith("…"));
});

test("--save writes the project and never overwrites a file", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-agent-save-"));
  folders.push(folder);
  const files = agentProjectFiles(input());
  const first = writeGeneratedProject(folder, files, "1.2.3");
  assert.ok(first.written.includes(AGENT_TEST_FILE));
  assert.ok(first.written.includes("nemo.config.yaml"));
  fs.writeFileSync(path.join(folder, AGENT_TEST_FILE), "# mine\n");
  const second = writeGeneratedProject(
    folder,
    agentProjectFiles(input({ task: "another task" })),
    "1.2.3"
  );
  assert.deepEqual(second.written, []);
  assert.ok(second.skipped.includes(AGENT_TEST_FILE));
  assert.equal(
    fs.readFileSync(path.join(folder, AGENT_TEST_FILE), "utf8"),
    "# mine\n"
  );
});
