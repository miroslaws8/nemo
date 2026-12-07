import { z } from "zod";
import { DEFAULT_PHONE_DEVICE } from "../check/devices";
import { chromiumDeviceSchema, startUrlSchema } from "../check/options";
import type { IAgentCmdOptions } from "../types";

// `nemo agent <url> "<what to check>" [options]`: the command line, read into IAgentCmdOptions and
// checked with zod. A bad one is the person's input to fix (exit 2), never a run.

export const AGENT_USAGE = [
  'Usage: nemo agent <url> "<what to check>" [--path /pricing] [--device "Pixel 7" | --desktop]',
  '                  [--fail-if "…" ...] [--check "a yes/no question" ...] [--model <id>] [--budget 0.50] [--max-turns 60]',
  "                  [--report <file.html>] [--save <dir>] [--keep] [--crystallize [file.test.yaml]]",
].join("\n");

/** What one run may spend on the model unless --budget says otherwise, and the most. */
export const DEFAULT_AGENT_BUDGET_USD = 0.5;
export const MAX_AGENT_BUDGET_USD = 10;
/** Hermes's turns unless --max-turns says otherwise (ai.agent.max_turns: 5 to 200). */
export const DEFAULT_AGENT_MAX_TURNS = 60;
const MAX_TURNS_TEXT = "--max-turns: a whole number from 5 to 200";

const VALUE_OPTIONS = [
  "--path",
  "--device",
  "--model",
  "--budget",
  "--max-turns",
  "--report",
  "--save",
] as const;
// Options that may be given more than once, each adding an item.
const LIST_OPTIONS = ["--fail-if", "--check"] as const;
const FLAG_OPTIONS = ["--desktop", "--keep"] as const;
// Takes the next argument as its file only when it names a YAML file.
const CRYSTALLIZE_OPTION = "--crystallize";
const YAML_FILE = /\.ya?ml$/i;
const TEST_FILE = /\.test\.ya?ml$/;

type IValueOption = (typeof VALUE_OPTIONS)[number];
type IListOption = (typeof LIST_OPTIONS)[number];
type IFlagOption = (typeof FLAG_OPTIONS)[number];

const EXAMPLE =
  'e.g. nemo agent https://example.com "check the pricing page reads well on a phone"';

const agentOptionsSchema = z.strictObject({
  url: startUrlSchema,
  path: z
    .string()
    .trim()
    .startsWith("/", "--path: a path on the site, e.g. /pricing")
    .nullable(),
  task: z
    .string()
    .trim()
    .min(1, `the task is empty: say what the agent should check, ${EXAMPLE}`),
  device: chromiumDeviceSchema.nullable(),
  failIf: z.array(z.string().trim().min(1, "--fail-if takes a text")),
  checks: z.array(
    z
      .string()
      .trim()
      .min(
        5,
        '--check takes a yes/no question, e.g. "Is every price readable?"'
      )
  ),
  model: z.string().trim().min(1, "--model takes a model id").nullable(),
  budgetUsd: z.coerce
    .number({ error: "--budget takes a number of dollars, e.g. 0.50" })
    .positive("--budget: more than 0")
    .max(MAX_AGENT_BUDGET_USD, `--budget: at most ${MAX_AGENT_BUDGET_USD}`),
  maxTurns: z.coerce
    .number({ error: MAX_TURNS_TEXT })
    .int(MAX_TURNS_TEXT)
    .min(5, MAX_TURNS_TEXT)
    .max(200, MAX_TURNS_TEXT)
    .default(DEFAULT_AGENT_MAX_TURNS),
  report: z.string().trim().min(1, "--report takes a file").nullable(),
  save: z.string().trim().min(1, "--save takes a folder").nullable(),
  keep: z.boolean(),
  crystallize: z.boolean().default(false),
  crystallizeFile: z
    .string()
    .trim()
    .regex(
      TEST_FILE,
      "--crystallize takes a .test.yaml file (nemo runs tests/**/*.test.yaml)"
    )
    .nullable()
    .default(null),
  // nemo mcp: the call's folder, the test goes into its nemo-crystallized/ (no project is looked
  // for); null: the command line's rules.
  crystallizeFolder: z.string().min(1).nullable().default(null),
});

/** The arguments read, or why they cannot be. */
export type IAgentOptionsResult =
  | { ok: true; options: IAgentCmdOptions }
  | { ok: false; error: string };

// The option a field comes from, for a message that does not name it itself.
const FIELD_OPTIONS = new Map<PropertyKey, string>([["device", "--device"]]);

function issueText(issue: z.core.$ZodIssue): string {
  const option = FIELD_OPTIONS.get(issue.path[0] ?? "");
  return option === undefined || issue.message.startsWith("--")
    ? issue.message
    : `${option}: ${issue.message}`;
}

function isOneOf<T extends string>(
  options: readonly T[],
  arg: string
): arg is T {
  return options.some((option) => option === arg);
}

/** Reads `nemo agent`'s arguments (after `agent`). */
export function parseAgentOptions(
  argv: readonly string[]
): IAgentOptionsResult {
  const values = new Map<IValueOption, string>();
  const lists: Record<IListOption, string[]> = {
    "--fail-if": [],
    "--check": [],
  };
  const flags = new Set<IFlagOption>();
  const positional: string[] = [];
  let crystallize = false;
  let crystallizeFile: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === CRYSTALLIZE_OPTION) {
      crystallize = true;
      const next = argv[index + 1];
      if (next !== undefined && YAML_FILE.test(next)) {
        crystallizeFile = next;
        index += 1;
      }
      continue;
    }
    const takesValue =
      isOneOf(VALUE_OPTIONS, arg) || isOneOf(LIST_OPTIONS, arg);
    if (takesValue) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        return { ok: false, error: `${arg} needs a value` };
      }
      if (isOneOf(LIST_OPTIONS, arg)) {
        lists[arg].push(value);
      } else if (isOneOf(VALUE_OPTIONS, arg)) {
        values.set(arg, value);
      }
      index += 1;
    } else if (isOneOf(FLAG_OPTIONS, arg)) {
      flags.add(arg);
    } else if (arg.startsWith("-")) {
      return { ok: false, error: `unknown option ${arg}` };
    } else {
      positional.push(arg);
    }
  }
  if (positional.length === 0) {
    return { ok: false, error: `which site, and what to check? ${EXAMPLE}` };
  }
  if (positional.length === 1) {
    return {
      ok: false,
      error: `what should the agent check? Quote it after the address, ${EXAMPLE}`,
    };
  }
  if (positional.length > 2) {
    return {
      ok: false,
      error: `one site and one task, the task in quotes (got ${
        positional.length
      } words: ${positional.join(" ")})`,
    };
  }
  if (flags.has("--desktop") && values.has("--device")) {
    return {
      ok: false,
      error: "--device or --desktop: a phone, or the desktop screen",
    };
  }
  return readAgentOptions({
    url: positional[0],
    path: values.get("--path") ?? null,
    task: positional[1],
    device: flags.has("--desktop")
      ? null
      : values.get("--device") ?? DEFAULT_PHONE_DEVICE,
    failIf: lists["--fail-if"],
    checks: lists["--check"],
    model: values.get("--model") ?? null,
    budgetUsd: values.get("--budget") ?? DEFAULT_AGENT_BUDGET_USD,
    maxTurns: values.get("--max-turns") ?? DEFAULT_AGENT_MAX_TURNS,
    report: values.get("--report") ?? null,
    save: values.get("--save") ?? null,
    keep: flags.has("--keep"),
    crystallize,
    crystallizeFile,
  });
}

/** Options given as values (nemo mcp's nemo_agent), checked like the command line's. */
export function readAgentOptions(
  input: z.input<typeof agentOptionsSchema>
): IAgentOptionsResult {
  const parsed = agentOptionsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map(issueText).join("; "),
    };
  }
  const { url, path: givenPath, ...rest } = parsed.data;
  const start = new URL(url);
  return {
    ok: true,
    options: {
      ...rest,
      url,
      baseUrl: start.origin,
      path: givenPath ?? `${start.pathname}${start.search}`,
    },
  };
}
