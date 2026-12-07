import { z } from "zod";
import { chooseAgentModel } from "../../agent-cmd/models";
import {
  DEFAULT_AGENT_BUDGET_USD,
  DEFAULT_AGENT_MAX_TURNS,
  MAX_AGENT_BUDGET_USD,
  readAgentOptions,
} from "../../agent-cmd/options";
import { spendText } from "../../agent-cmd/outcome";
import { formatAgentSummary } from "../../agent-cmd/summary";
import { DEFAULT_PHONE_DEVICE } from "../../check/devices";
import type { IAgentScreenshot, IMcpToolResult } from "../../types";
import { defineMcpTool } from "../define-tool";
import { MIN_CALL_BUDGET_USD } from "../spend";
import { argumentWords, errorResult, siteUrlSchema } from "../results";

// nemo_agent: `nemo agent` on any URL. Its code path is the command's (runAgent): the generated
// project with one inline agent step, read_only, run through the engine; Hermes with the model
// key of the server's environment. Each call's budget is capped by what the server may still
// spend; the agent's screenshots come back as images, the marked ones first.

/** The one-file report's name in the call's folder. */
export const AGENT_REPORT_FILE = "nemo-agent.html";
/** At most this many screenshots come back as images. */
export const MAX_IMAGES = 3;

const MARKED = /-marked\.png$/;

/** What to say when the server has no model key: where the client's MCP config sets it. */
export const NO_KEY_HELP = [
  "nemo_agent needs a model key in the MCP server's environment: OPENAI_API_KEY or ANTHROPIC_API_KEY (QA_AI_OPENAI_KEY or QA_AI_ANTHROPIC_KEY work too). Add it to nemo's entry in the client's MCP config and restart the server:",
  "  Claude Code:  claude mcp add nemo -e OPENAI_API_KEY=sk-... -- npx -y nemo-qa mcp",
  '  Cursor (.cursor/mcp.json), VS Code (.vscode/mcp.json), Windsurf: "env": { "OPENAI_API_KEY": "sk-..." } in the nemo server\'s entry',
  "nemo_check needs no key.",
].join("\n");

const input = z.strictObject({
  url: siteUrlSchema,
  task: z
    .string()
    .trim()
    .min(1)
    .describe(
      'What the agent should do and look at, in plain words, e.g. "open the pricing page and check every plan shows a price and a sign-up button".'
    ),
  path: z
    .string()
    .trim()
    .regex(/^\//, "a path on the site, e.g. /pricing")
    .optional()
    .describe(
      "A path on the site to start on instead of the URL's own, e.g. /pricing."
    ),
  device: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      `The phone to emulate (a Playwright device Chromium runs; default "${DEFAULT_PHONE_DEVICE}"). Not with desktop.`
    ),
  desktop: z
    .boolean()
    .default(false)
    .describe("Run on a desktop screen instead of a phone."),
  fail_if: z
    .array(z.string().trim().min(1))
    .default([])
    .describe(
      'What makes it FAIL, each in plain words, e.g. "a price is missing". Only these fail; anything else it finds is a note.'
    ),
  checks: z
    .array(z.string().trim().min(5))
    .default([])
    .describe(
      'Yes/no questions the agent answers with a reason, e.g. "Is every price readable?".'
    ),
  budget_usd: z
    .number()
    .positive()
    .max(MAX_AGENT_BUDGET_USD)
    .default(DEFAULT_AGENT_BUDGET_USD)
    .describe(
      "The most this call may spend on the model, in US dollars: the agent is stopped once it has spent it (the result is then review). Capped by what the server may still spend (--max-spend)."
    ),
  max_turns: z
    .number()
    .int()
    .min(5)
    .max(200)
    .default(DEFAULT_AGENT_MAX_TURNS)
    .describe("The most turns the agent takes (Hermes's max_turns)."),
  crystallize: z
    .boolean()
    .default(false)
    .describe(
      "Once the agent passes, turn what it did and verified into a plain nemo YAML test, kept only if a run of its own passes: returned as text and as a file in the call's folder (nemo-crystallized/), to add to the project's tests/. It then runs on every deploy with no agent."
    ),
});

const output = z.strictObject({
  verdict: z.enum(["pass", "fail", "error", "review"]),
  reason: z.string(),
  checks: z.array(
    z.strictObject({
      question: z.string(),
      verdict: z.enum(["pass", "fail", "unsure"]).nullable(),
      reason: z.string().nullable(),
    })
  ),
  notes: z.array(z.string()),
  // What the agent itself said, its report.
  agentReport: z.string().nullable(),
  model: z.string().nullable(),
  spendUsd: z.number().nullable(),
  budgetUsd: z.number(),
  serverSpendUsd: z.number(),
  serverRemainingUsd: z.number(),
  screenshots: z.array(z.string()),
  htmlReport: z.string().nullable(),
  // crystallize: the YAML test it made (verified by a plain run), or why none; null: not asked.
  crystallized: z
    .strictObject({
      verified: z.boolean(),
      file: z.string().nullable(),
      yaml: z.string().nullable(),
      summary: z.string(),
    })
    .nullable(),
});

// The command line's words in its messages, as this tool's arguments.
const OPTION_ARGUMENTS: Record<string, string> = {
  "--device or --desktop": "device or desktop",
  "--device": "device",
  "--fail-if": "fail_if",
  "--check": "checks",
  "--budget": "budget_usd",
  "--max-turns": "max_turns",
  "--path": "path",
};

/** The screenshots to send as images: marked ones first, at most MAX_IMAGES. */
export function imageScreenshots(
  shots: readonly IAgentScreenshot[]
): IAgentScreenshot[] {
  const marked = shots.filter((shot) => MARKED.test(shot.name));
  const plain = shots.filter((shot) => !MARKED.test(shot.name));
  return [...marked, ...plain].slice(0, MAX_IMAGES);
}

const DATA_URI = /^data:([^;]+);base64,(.*)$/s;

export const agentTool = defineMcpTool({
  name: "nemo_agent",
  title: "Let the AI agent try a site (nemo agent)",
  description: [
    "An AI agent (Hermes, with a vision model) opens the site in Chromium, does the task you describe like a visitor (clicks, scrolls, reads, looks at screenshots) and says PASS or FAIL against your fail_if, with each check's answer, its notes and its screenshots, the problems marked on them.",
    "Use it for what a fixed check cannot see: a flow that should work (open the menu, reach the pricing, read a plan), a layout that should read well on a phone, after changing a web app's code; on a local dev server or a preview URL.",
    "Costs: a model key in the server's environment (OPENAI_API_KEY or ANTHROPIC_API_KEY); usually a few cents a call. The agent is stopped once it has spent budget_usd ($0.50 unless set; the model call under way may end a little past it), and the result is then review, never pass. Every call's spend, a cancelled or failed one's too, counts towards the server's --max-spend ($2.00 unless set); each call's budget is what is left at most. One to a few minutes. Read-only: the agent's writes on the site are blocked.",
    "Returns: the verdict (pass, fail, review when it was not sure or did not finish, error when the start page failed) and why, the checks, the notes, the spend, the path of a one-file HTML report, and up to 3 screenshots as images.",
    "crystallize: true also turns what the agent did into a plain YAML test (verified by a run of its own; its file and text come back): the agent explores once, the test guards every deploy after, deterministic and free.",
  ].join("\n"),
  input,
  output,
  heavy: true,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: true,
  },
  run: async (args, context): Promise<IMcpToolResult> => {
    const { deps, spend } = context;
    if (typeof chooseAgentModel(deps.env, null) === "string") {
      return errorResult(NO_KEY_HELP);
    }
    const remaining = spend.remainingUsd();
    if (remaining < MIN_CALL_BUDGET_USD) {
      return errorResult(
        `nemo_agent's spend limit is reached: this server spent ${spendText(
          spend.spentUsd()
        )} of its $${deps.maxSpendUsd.toFixed(
          2
        )} (nemo mcp --max-spend). Restart the server, or start it with a higher --max-spend, to spend more.`
      );
    }
    if (args.desktop && args.device !== undefined) {
      return errorResult("device or desktop: a phone, or the desktop screen");
    }
    const budgetUsd = Math.min(args.budget_usd, remaining);
    const outputDir = context.outputDir();
    const read = readAgentOptions({
      url: args.url,
      path: args.path ?? null,
      task: args.task,
      device: args.desktop ? null : args.device ?? DEFAULT_PHONE_DEVICE,
      failIf: args.fail_if,
      checks: args.checks,
      model: null,
      budgetUsd,
      maxTurns: args.max_turns,
      report: AGENT_REPORT_FILE,
      save: null,
      keep: false,
      crystallize: args.crystallize,
      crystallizeFile: null,
      // The call's own folder: never the project the server's environment (NEMO_ROOT) or a
      // folder above it names.
      crystallizeFolder: outputDir,
    });
    if (!read.ok) {
      return errorResult(argumentWords(read.error, OPTION_ARGUMENTS));
    }
    const run = await deps.runners.agent(read.options, {
      signal: context.signal,
      progress: context.progress,
      outputDir,
    });
    // What it spent counts, a cancelled or failed call's too.
    spend.record(run.spentUsd);
    context.signal.throwIfAborted();
    if (run.outcome === null) {
      return errorResult(run.error ?? "nemo agent did not start");
    }
    const outcome = run.outcome;
    const shown = imageScreenshots(outcome.screenshots);
    const images = await deps.runners.images(
      new Map(shown.map((shot) => [shot.name, shot.file]))
    );
    const summary = formatAgentSummary(outcome, {
      screenshots: outcome.screenshots.map((shot) => shot.file),
      report: run.reportFile,
    })
      .join("\n")
      .trim();
    const left = `This server may spend $${spend
      .remainingUsd()
      .toFixed(2)} more on nemo_agent (--max-spend).`;
    const structured: z.output<typeof output> = {
      verdict: outcome.verdict,
      reason: outcome.reason,
      checks: outcome.checks.map((check) => ({
        question: check.question,
        verdict: check.verdict,
        reason: check.reason,
      })),
      notes: outcome.notes,
      agentReport: outcome.report,
      model: outcome.model,
      spendUsd: outcome.spendUsd,
      budgetUsd,
      serverSpendUsd: spend.spentUsd(),
      serverRemainingUsd: spend.remainingUsd(),
      screenshots: outcome.screenshots.map((shot) => shot.file),
      htmlReport: run.reportFile,
      crystallized: run.crystallized,
    };
    const crystallizedText =
      run.crystallized === null
        ? ""
        : `\n${run.crystallized.summary}${
            run.crystallized.yaml === null
              ? ""
              : `\n\nThe test (add it to the project's tests/, e.g. tests/agent/):\n${run.crystallized.yaml}`
          }`;
    return {
      content: [
        { type: "text", text: `${summary}${crystallizedText}\n${left}` },
        ...shown.flatMap((shot) => {
          const uri = DATA_URI.exec(images.get(shot.name) ?? "");
          return uri === null
            ? []
            : [
                { type: "text" as const, text: `Screenshot ${shot.name}:` },
                {
                  type: "image" as const,
                  data: uri[2] ?? "",
                  mimeType: uri[1] ?? "image/jpeg",
                },
              ];
        }),
      ],
      structuredContent: structured,
    };
  },
});
