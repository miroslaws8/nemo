import os from "node:os";
import path from "node:path";
import { messageOf } from "../hermes/text.mts";
import { DEFAULT_QUEUE_WAIT_MS } from "../mcp/queue";
import { MCP_USAGE, parseMcpOptions } from "../mcp/options";
import { packageVersion } from "../package-info";
import { runWhenMain } from "./cli-options";

// nemo mcp: nemo as an MCP server on stdio for coding agents (Claude Code, Cursor, VS Code,
// Windsurf): nemo_check, nemo_agent, nemo_test, nemo_list_tests, nemo_validate (engine/mcp/).
// stdout carries the protocol's messages only: everything else this process or its children say
// goes to stderr. It ends when the client closes stdin (or on SIGTERM / SIGINT), stopping every
// run still going: first the Hermes its runs' agent steps started (their own process groups,
// which stopping Playwright does not reach: engine/hermes/tracked.ts), then every child.

const BAD_INPUT_EXIT_CODE = 2;
const EXIT_GRACE_MS = 3_000;

/**
 * Where each call's reports go: a folder per call inside (kept, for the coding agent to open),
 * the user's own (on a shared machine's /tmp, another's is never used).
 */
export function mcpOutputRoot(): string {
  const uid = process.getuid?.();
  return path.join(
    os.tmpdir(),
    uid === undefined ? "nemo-mcp" : `nemo-mcp-${uid}`
  );
}

// Anything the engine prints while it runs in this process goes to stderr, never to stdout.
function keepStdoutForTheProtocol(): void {
  const toStderr = (...parts: unknown[]): void => console.error(...parts);
  console.log = toStderr;
  console.info = toStderr;
  console.debug = toStderr;
  console.warn = toStderr;
}

export async function main(argv: string[]): Promise<number> {
  const read = parseMcpOptions(argv);
  if (!read.ok) {
    console.error(`${read.error}\n\n${MCP_USAGE}`);
    return BAD_INPUT_EXIT_CODE;
  }
  keepStdoutForTheProtocol();
  const { StdioServerTransport } = await import(
    "@modelcontextprotocol/sdk/server/stdio.js"
  );
  const { createMcpServer } = await import("../mcp/server.ts");
  const { machineRunners } = await import("../mcp/runners.ts");
  const { stopAllChildren } = await import("../mcp/spawn.ts");
  const { endAllTrackedHermes } = await import("../hermes/tracked.ts");

  const server = createMcpServer({
    runners: machineRunners(process.env),
    env: process.env,
    cwd: process.cwd(),
    outputRoot: mcpOutputRoot(),
    maxSpendUsd: read.options.maxSpendUsd,
    queueWaitMs: DEFAULT_QUEUE_WAIT_MS,
    version: packageVersion(),
    log: (line) => process.stderr.write(`${line}\n`),
  });

  return new Promise<number>((resolve) => {
    let ended = false;
    const end = (): void => {
      if (ended) {
        return;
      }
      ended = true;
      endAllTrackedHermes();
      stopAllChildren();
      // A run still going in this process (a browser) must not keep it alive.
      setTimeout(() => process.exit(0), EXIT_GRACE_MS).unref();
      server.close().then(
        () => resolve(0),
        () => resolve(0)
      );
    };
    process.stdin.on("end", end);
    process.stdin.on("close", end);
    process.once("SIGTERM", end);
    process.once("SIGINT", end);
    server.connect(new StdioServerTransport()).then(
      () =>
        console.error(
          `nemo mcp ${packageVersion()}: serving nemo_check, nemo_agent, nemo_test, nemo_list_tests and nemo_validate on stdio (nemo_agent may spend $${read.options.maxSpendUsd.toFixed(
            2
          )})`
        ),
      (error: unknown) => {
        console.error(`nemo mcp could not start: ${messageOf(error)}`);
        resolve(1);
      }
    );
  });
}

runWhenMain(__filename, main);
