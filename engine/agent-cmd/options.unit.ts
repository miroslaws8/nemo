import assert from "node:assert/strict";
import { test } from "node:test";
import { agentRunCommand, agentRunEnvironment, main } from "../scripts/agent";
import type { IHermesProbes, IProcessCommand } from "../types";
import { AGENT_PROVIDERS, chooseAgentModel } from "./models";
import { parseAgentOptions } from "./options";

const TASK = "check the pricing page reads well on a phone";

function options(argv: string[]) {
  const read = parseAgentOptions(argv);
  assert.ok(read.ok, read.ok ? "" : read.error);
  return read.options;
}

function error(argv: string[]): string {
  const read = parseAgentOptions(argv);
  assert.ok(!read.ok, "expected the arguments to be refused");
  return read.error;
}

test("the defaults: the URL's own path, a Pixel 7, the engine's fail_if, $0.50, nothing written", () => {
  assert.deepEqual(options(["example.com/pricing?plan=pro", TASK]), {
    url: "https://example.com/pricing?plan=pro",
    baseUrl: "https://example.com",
    path: "/pricing?plan=pro",
    task: TASK,
    device: "Pixel 7",
    failIf: [],
    checks: [],
    model: null,
    budgetUsd: 0.5,
    maxTurns: 60,
    report: null,
    save: null,
    keep: false,
    crystallize: false,
    crystallizeFile: null,
    crystallizeFolder: null,
  });
});

test("every option: --path wins over the URL's path, --fail-if and --check add up in order", () => {
  const read = options([
    "https://www.example.com/blog",
    TASK,
    "--path",
    "/pricing",
    "--desktop",
    "--fail-if",
    "a price is cut off",
    "--check",
    "Is every price readable?",
    "--fail-if",
    "the page scrolls sideways",
    "--model",
    "claude-haiku-5-5",
    "--budget",
    "0.2",
    "--max-turns",
    "20",
    "--report",
    "agent.html",
    "--save",
    "my-agent",
    "--keep",
  ]);
  assert.equal(read.baseUrl, "https://www.example.com");
  assert.equal(read.path, "/pricing");
  assert.equal(read.device, null);
  assert.deepEqual(read.failIf, [
    "a price is cut off",
    "the page scrolls sideways",
  ]);
  assert.deepEqual(read.checks, ["Is every price readable?"]);
  assert.equal(read.model, "claude-haiku-5-5");
  assert.equal(read.budgetUsd, 0.2);
  assert.equal(read.maxTurns, 20);
  assert.equal(read.report, "agent.html");
  assert.equal(read.save, "my-agent");
  assert.equal(read.keep, true);
  assert.equal(
    options(["https://example.com", TASK, "--device", "Galaxy S24"]).device,
    "Galaxy S24"
  );
});

test("bad input is refused with what to fix", () => {
  assert.match(error(["ftp://example.com", TASK]), /not a web address/);
  assert.match(
    error(["https://user:pw@example.com", TASK]),
    /not a web address/
  );
  assert.match(error(["https://example.com", "   "]), /the task is empty/);
  assert.match(error(["https://example.com"]), /what should the agent check\?/);
  assert.match(error([]), /which site, and what to check\?/);
  assert.match(
    error(["https://example.com", "check", "the", "page"]),
    /the task in quotes/
  );
  assert.match(
    error(["https://example.com", TASK, "--path", "pricing"]),
    /--path: a path on the site/
  );
  assert.match(
    error(["https://example.com", TASK, "--device", "iPhone 15", "--desktop"]),
    /--device or --desktop/
  );
  assert.match(
    error(["https://example.com", TASK, "--device", "iPhone 15"]),
    /--device: .*WebKit/
  );
  assert.match(
    error(["https://example.com", TASK, "--check", "ok?"]),
    /--check takes a yes\/no question/
  );
  assert.match(
    error(["https://example.com", TASK, "--budget", "lots"]),
    /--budget takes a number/
  );
  assert.match(
    error(["https://example.com", TASK, "--budget", "0"]),
    /--budget: more than 0/
  );
  assert.match(
    error(["https://example.com", TASK, "--budget", "50"]),
    /--budget: at most 10/
  );
  assert.match(
    error(["https://example.com", TASK, "--max-turns", "3"]),
    /--max-turns: a whole number from 5 to 200/
  );
  assert.match(
    error(["https://example.com", TASK, "--max-turns", "many"]),
    /--max-turns: a whole number from 5 to 200/
  );
  assert.match(
    error(["https://example.com", TASK, "--fail-if"]),
    /--fail-if needs a value/
  );
  assert.match(
    error(["https://example.com", TASK, "--allow-writes"]),
    /unknown option --allow-writes/
  );
});

test("the model: OpenAI first, the provider's own variable or the QA_* one, --model picks the provider", () => {
  const both = chooseAgentModel(
    { OPENAI_API_KEY: "sk-open", ANTHROPIC_API_KEY: "sk-ant" },
    null
  );
  assert.ok(typeof both !== "string");
  assert.equal(both.provider.protocol, "openai");
  assert.equal(both.model, "gpt-6-luna");
  assert.equal(both.key, "sk-open");

  const qa = chooseAgentModel({ QA_AI_ANTHROPIC_KEY: "sk-qa" }, null);
  assert.ok(typeof qa !== "string");
  assert.equal(qa.provider.protocol, "anthropic");
  assert.equal(qa.model, "claude-haiku-5-5");
  assert.equal(qa.key, "sk-qa");

  const sonnet = chooseAgentModel(
    { OPENAI_API_KEY: "sk-open", ANTHROPIC_API_KEY: "sk-ant" },
    "claude-sonnet-5-5"
  );
  assert.ok(typeof sonnet !== "string");
  assert.equal(sonnet.provider.protocol, "anthropic");
  assert.deepEqual(sonnet.usdPerMillion, { input: 2, output: 10 });

  assert.match(
    String(chooseAgentModel({ OPENAI_API_KEY: "sk" }, "gpt-unknown")),
    /--model gpt-unknown: nemo agent knows the prices of gpt-6-luna, claude-haiku-5-5, claude-sonnet-5-5/
  );
  assert.match(
    String(chooseAgentModel({ OPENAI_API_KEY: "sk" }, "claude-haiku-5-5")),
    /no model key: export ANTHROPIC_API_KEY=… \(QA_AI_ANTHROPIC_KEY work too\)/
  );
  assert.match(
    String(chooseAgentModel({ OPENAI_API_KEY: "  " }, null)),
    /no model key: export OPENAI_API_KEY=…  or  export ANTHROPIC_API_KEY=…/
  );
});

// Hermes is found at once: main never installs anything in a unit test.
const FOUND_HERMES: IHermesProbes = {
  platform: "linux",
  runnable: (command) => (command === "/opt/hermes" ? command : null),
  pythonVersion: () => null,
};

async function quietly<T>(
  work: () => Promise<T>
): Promise<{ value: T; errors: string }> {
  const lines: string[] = [];
  const original = console.error;
  console.error = (text: string) => lines.push(text);
  try {
    return { value: await work(), errors: lines.join("\n") };
  } finally {
    console.error = original;
  }
}

test("no key, a bad address or no Hermes: exit 2 with the message, and nothing runs", async () => {
  const spawned: IProcessCommand[] = [];
  const spawner = async (command: IProcessCommand) => {
    spawned.push(command);
    return 0;
  };
  const noKey = await quietly(() =>
    main(
      ["https://example.com", TASK],
      spawner,
      { QA_HERMES: "/opt/hermes" },
      FOUND_HERMES
    )
  );
  assert.equal(noKey.value, 2);
  assert.match(noKey.errors, /no model key: export OPENAI_API_KEY=…/);

  const badUrl = await quietly(() =>
    main(
      ["mailto:me@example.com", TASK],
      spawner,
      { OPENAI_API_KEY: "sk" },
      FOUND_HERMES
    )
  );
  assert.equal(badUrl.value, 2);
  assert.match(badUrl.errors, /Usage: nemo agent <url>/);

  const noHermes = await quietly(() =>
    main(
      ["https://example.com", TASK],
      spawner,
      { OPENAI_API_KEY: "sk", PATH: "" },
      {
        platform: "win32",
        runnable: () => null,
        pythonVersion: () => null,
      }
    )
  );
  assert.equal(noHermes.value, 2);
  assert.match(
    noHermes.errors,
    /nemo cannot install it here: that needs Linux or macOS/
  );
  assert.match(
    noHermes.errors,
    /docker run --rm -e OPENAI_API_KEY ghcr\.io\/miroslaws8\/nemo-console:\S+ nemo agent https:\/\/example\.com "check the pricing page reads well on a phone"/
  );
  assert.equal(spawned.length, 0);
});

test("the key reaches the run only as the config's QA_* variable: never in argv, the provider's variable dropped", () => {
  const [openai] = AGENT_PROVIDERS;
  assert.ok(openai !== undefined);
  const key = "sk-very-secret-key";
  const env = agentRunEnvironment(
    {
      PATH: "/usr/bin",
      OPENAI_API_KEY: key,
      E2E_PROFILE: "post-deploy",
      NEMO_ROOT: "/elsewhere",
      QA_AI_PROXY_URL: "http://127.0.0.1:7357",
      QA_AI_PROXY_TOKEN: "run-token",
      QA_SITE_URL: "https://staging.example.com",
    },
    {
      provider: openai,
      model: "gpt-6-luna",
      usdPerMillion: { input: 0.1, output: 0.5 },
      key,
    },
    "/opt/hermes"
  );
  const command = agentRunCommand("/tmp/nemo-agent-x", env);
  assert.ok(!command.args.join(" ").includes(key));
  assert.equal(command.stdin, "ignore");
  assert.equal(command.cwd, "/tmp/nemo-agent-x");
  assert.deepEqual(
    Object.entries(command.env)
      .filter(([, value]) => value === key)
      .map(([name]) => name),
    ["QA_AI_OPENAI_KEY"]
  );
  assert.equal(command.env.QA_HERMES, "/opt/hermes");
  assert.equal(command.env.E2E_ENV, "site");
  assert.equal(command.env.E2E_PROFILE, "agent");
  assert.equal(command.env.E2E_QUIET, "1");
  assert.equal(command.env.NEMO_ROOT, "/tmp/nemo-agent-x");
  assert.equal(command.env.QA_AI_PROXY_URL, undefined);
  assert.equal(command.env.QA_AI_PROXY_TOKEN, undefined);
  assert.equal(command.env.QA_SITE_URL, undefined);
  assert.equal(command.env.PATH, "/usr/bin");
});
