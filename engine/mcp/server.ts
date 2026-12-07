import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  CallToolResult,
  ServerNotification,
  ServerRequest,
} from "@modelcontextprotocol/sdk/types.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import { z } from "zod";
import { messageOf } from "../hermes/text.mts";
import type { IMcpServerDeps, IMcpTool, IMcpToolResult } from "../types";
import { createQueue } from "./queue";
import { MCP_TOOLS } from "./registry";
import { errorResult } from "./results";
import { createSpend } from "./spend";

// nemo mcp's server: the registry's tools on an McpServer named "nemo". Every call is answered in
// words a coding agent acts on, never a thrown error; heavy calls (check, agent, test) run one at a
// time; a call's progress lines go to stderr and, when the client asked for progress, to it as
// notifications; no key of the server's environment ever leaves in a result.

/** The server's instructions to the client: when to reach for which tool. */
export const SERVER_INSTRUCTIONS = [
  "nemo checks web apps in a real browser.",
  "After changing a web app, run nemo_check on its dev server or preview URL (no key, no cost) to see what broke; nemo_agent when a flow or a layout needs an AI agent's eyes (a model key, a few cents).",
  "In a repository with a nemo project (nemo.config.yaml), nemo_list_tests, nemo_validate and nemo_test run its own tests.",
].join(" ");

// Variables whose values are secrets: never in a result, whatever a run printed.
const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD)$/i;
const MIN_SECRET_LENGTH = 8;
const BLANK = "•••";
const structuredSchema = z.record(z.string(), z.unknown());

/** The secret values of an environment (model keys, tokens, passwords). */
export function secretsOf(env: NodeJS.ProcessEnv): string[] {
  return Object.entries(env).flatMap(([name, value]) =>
    SECRET_NAME.test(name) &&
    value !== undefined &&
    value.trim().length >= MIN_SECRET_LENGTH
      ? [value.trim()]
      : []
  );
}

function blank(text: string, secrets: readonly string[]): string {
  return secrets.reduce(
    (blanked, secret) => blanked.replaceAll(secret, BLANK),
    text
  );
}

/** A result with every secret blanked out of its text and structured content. */
export function blankResult(
  result: IMcpToolResult,
  secrets: readonly string[]
): IMcpToolResult {
  if (secrets.length === 0) {
    return result;
  }
  const content = result.content.map((part) =>
    part.type === "text" ? { ...part, text: blank(part.text, secrets) } : part
  );
  const structured = result.structuredContent;
  return {
    ...result,
    content,
    ...(structured === undefined
      ? {}
      : {
          structuredContent: structuredSchema.parse(
            JSON.parse(blank(JSON.stringify(structured), secrets))
          ),
        }),
  };
}

type IExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

// A call's progress: each line to stderr, and to the client when it gave a progress token.
function progressOf(
  tool: IMcpTool,
  extra: IExtra,
  secrets: readonly string[],
  log: (line: string) => void
): (message: string) => void {
  const token = extra._meta?.progressToken;
  let count = 0;
  return (message) => {
    const text = blank(message, secrets);
    log(`[${tool.name}] ${text}`);
    if (token === undefined || text.trim() === "") {
      return;
    }
    count += 1;
    extra
      .sendNotification({
        method: "notifications/progress",
        params: { progressToken: token, progress: count, message: text },
      })
      .catch(() => undefined);
  };
}

const BUSY_TEXT =
  "nemo is busy: another check, agent or test run has been going for 10 minutes. Try again when it is done.";

/** The MCP server with the registry's tools (or `tools`, for a test). */
/**
 * `folder`, made for this user only (0700), or refused: one another user made (a shared /tmp) is
 * never written in.
 */
export function privateFolder(folder: string): string {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(folder);
  const uid = process.getuid?.() ?? null;
  if (!stat.isDirectory() || (uid !== null && stat.uid !== uid)) {
    throw new Error(
      `${folder} is not a folder of this user's: nemo mcp keeps its reports elsewhere`
    );
  }
  if ((stat.mode & 0o077) !== 0) {
    fs.chmodSync(folder, 0o700);
  }
  return folder;
}

export function createMcpServer(
  deps: IMcpServerDeps,
  tools: readonly IMcpTool[] = MCP_TOOLS
): McpServer {
  const server = new McpServer(
    { name: "nemo", version: deps.version },
    { instructions: SERVER_INSTRUCTIONS }
  );
  const queue = createQueue(deps.queueWaitMs);
  const spend = createSpend(deps.maxSpendUsd);
  const secrets = secretsOf(deps.env);
  let calls = 0;
  const outputDir = (tool: IMcpTool) => (): string => {
    calls += 1;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const folder = path.join(
      privateFolder(deps.outputRoot),
      `${stamp}-${tool.name.replace(/^nemo_/, "")}-${calls}`
    );
    // Reports hold what the site showed: for the server's user only.
    fs.mkdirSync(folder, { mode: 0o700 });
    return folder;
  };

  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        outputSchema: tool.output,
        annotations: { title: tool.title, ...tool.annotations },
      },
      async (args: unknown, extra: IExtra): Promise<CallToolResult> => {
        const context = {
          signal: extra.signal,
          progress: progressOf(tool, extra, secrets, deps.log),
          deps,
          spend,
          outputDir: outputDir(tool),
        };
        const call = (): Promise<IMcpToolResult> => tool.run(args, context);
        let result: IMcpToolResult;
        try {
          result = tool.heavy
            ? await queue.run(call, extra.signal, () => errorResult(BUSY_TEXT))
            : await call();
        } catch (error) {
          result = errorResult(
            extra.signal.aborted
              ? `${tool.name} was cancelled`
              : `${tool.name} failed: ${messageOf(error)}`
          );
        }
        return blankResult(result, secrets);
      }
    );
  }
  return server;
}
