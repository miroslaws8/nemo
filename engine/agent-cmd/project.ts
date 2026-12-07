import path from "node:path";
import { stringify } from "yaml";
import { CHECK_ENVIRONMENT } from "../check/project";
import type { IAgentProjectInput } from "../types";
import { agentAiSettings } from "./models";

// The nemo project `nemo agent` runs (in a temporary folder) and `--save` writes: one environment
// `site` with no account (the phone as its device, or the engine's desktop screen), the tier `ai`
// with `agent: true`, a profile for it, the `ai` section, and one test: `goto` the start path, then
// the inline `agent` step (read_only) with the task, the --fail-if and --check items. It is the
// same inline step a YAML test has: Hermes runs it the one way it runs every agent step.

/** The tier and the profile of the generated project. */
export const AGENT_TIER = "ai";
export const AGENT_PROFILE = "agent";
/** The generated test file. */
export const AGENT_TEST_FILE = path.join("tests", "ai", "agent.test.yaml");

// A test's name quotes this much of the task.
const NAME_LENGTH = 100;
// The agent's own cap is 15 minutes and a minute's grace: the run has room for it, and no more.
const GLOBAL_TIMEOUT = "30m";
const YAML_OPTIONS = { aliasDuplicateObjects: false, lineWidth: 0 };

const CONFIG_HEADER = `# Made by \`nemo agent\`: the AI agent (Hermes) on one site, read-only, with the model in \`ai\`.
#   npx nemo test       runs it (QA_HERMES: Hermes's binary; the model's key in .env)
# docs/guide.md → Agent steps.

`;

/** The test's name: the task on one line, shortened. */
export function agentTestName(task: string): string {
  const line = task.replace(/\s+/g, " ").trim();
  return line.length > NAME_LENGTH
    ? `${line.slice(0, NAME_LENGTH - 1).trimEnd()}…`
    : line;
}

function configText(input: IAgentProjectInput): string {
  const { options } = input;
  const config = {
    environments: {
      [CHECK_ENVIRONMENT]: {
        base_url: options.baseUrl,
        ...(options.device === null ? {} : { device: options.device }),
      },
    },
    tiers: {
      [AGENT_TIER]: {
        description:
          "The AI agent looks at the site as a person would (read-only: the engine blocks its writes).",
        read_only: true,
        agent: true,
        workers: 1,
        // A retry would pay for the agent again.
        retries: 0,
      },
    },
    profiles: {
      [AGENT_PROFILE]: {
        description: "The agent's test.",
        tiers: [AGENT_TIER],
        global_timeout: GLOBAL_TIMEOUT,
      },
    },
    default_profile: AGENT_PROFILE,
    safety: { data_prefix: "[SMOKE] E2E ", protected_titles: [] },
    cleanup: { on_pass: "delete", on_fail: "keep", on_interrupt: "delete" },
    error_monitor: { auto_check: true, ignore: [] },
    sweeper: { older_than: "1d", max_deletes: 50 },
    ai: agentAiSettings(input),
  };
  return `${CONFIG_HEADER}${stringify(config, YAML_OPTIONS)}`;
}

function testText(input: IAgentProjectInput): string {
  const { options } = input;
  const agent = {
    do: options.task,
    ...(options.failIf.length === 0 ? {} : { fail_if: options.failIf }),
    ...(options.checks.length === 0 ? {} : { checks: options.checks }),
    safety: "read_only",
    // --crystallize: what the agent does becomes a YAML test, verified by a plain run.
    ...(options.crystallize ? { crystallize: true } : {}),
  };
  const suite = {
    suite: `The agent on ${new URL(options.baseUrl).host}`,
    tier: AGENT_TIER,
    tags: ["agent"],
    tests: [
      {
        name: agentTestName(options.task),
        steps: [{ goto: options.path }, { agent }],
      },
    ],
  };
  return `# Made by \`nemo agent\` on ${
    options.baseUrl
  }: the agent's part is written in the step (do, fail_if, checks).\n${stringify(
    suite,
    YAML_OPTIONS
  )}`;
}

/** The generated project's files: path → text. */
export function agentProjectFiles(
  input: IAgentProjectInput
): Record<string, string> {
  return {
    "nemo.config.yaml": configText(input),
    [AGENT_TEST_FILE]: testText(input),
  };
}
