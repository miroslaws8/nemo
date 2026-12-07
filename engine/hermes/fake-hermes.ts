import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

// A stand-in for the `hermes` command in unit tests (real Hermes is never called there): a node
// script that answers `chat` with the scenario's stream-json lines (after writing its files, as the
// agent saves screenshots), `sessions export` by writing
// the file it is asked for, `gateway stop` and `vault` with exit 0, and appends every call to
// <dir>/calls.ndjson (its arguments, HOME, HERMES_HOME, environment, and the Hermes home's .env
// and config.yaml as they were at the call).

export interface IFakeHermesScenario {
  // What `chat` prints, one line each: a string as it is, anything else as JSON.
  lines: unknown[];
  // `chat`'s exit code (default 0).
  exitCode?: number;
  // How long `chat` waits after its lines before it exits (default 0).
  hangMs?: number;
  // What `chat` prints when it gets SIGINT, before it exits with exitCode (default: SIGINT
  // ends it as it would any process, printing nothing).
  onInterrupt?: unknown[];
  // The first line of a `sessions export --format jsonl` (default {}).
  session?: unknown;
  // Files `chat` writes before its lines, by their path under HOME (e.g. a screenshot).
  writes?: Record<string, string>;
  // The tokens `chat` spends while it runs, as Hermes keeps them (HERMES_HOME/state.db's
  // sessions): this many more every `everyMs`.
  spend?: { everyMs: number; input: number; output: number };
  // `chat` takes no notice of SIGINT (only SIGTERM or SIGKILL end it).
  ignoreInterrupt?: boolean;
}

const CALLS_FILE = "calls.ndjson";

const fakeCallSchema = z.object({
  argv: z.array(z.string()),
  home: z.string().nullable(),
  hermesHome: z.string().nullable(),
  env: z.record(z.string(), z.string()),
  envFile: z.string().nullable(),
  config: z.string().nullable(),
});

export type IFakeHermesCall = z.infer<typeof fakeCallSchema>;

// CommonJS (the file is .cjs): it runs the same whatever package.json is above it.
const SCRIPT = `
const fs = require("node:fs");
const path = require("node:path");
const scenario = JSON.parse(SCENARIO);
const args = process.argv.slice(2);
const hermesHome = process.env.HERMES_HOME ?? null;
function readOrNull(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}
const env = {};
for (const [key, value] of Object.entries(process.env)) {
  if (typeof value === "string") {
    env[key] = value;
  }
}
fs.appendFileSync(
  CALLS,
  JSON.stringify({
    argv: args,
    home: process.env.HOME ?? null,
    hermesHome,
    env,
    envFile: hermesHome === null ? null : readOrNull(path.join(hermesHome, ".env")),
    config: hermesHome === null ? null : readOrNull(path.join(hermesHome, "config.yaml")),
  }) + "\\n"
);
const command = args[0];
function printed(lines) {
  return lines
    .map((line) => (typeof line === "string" ? line : JSON.stringify(line)) + "\\n")
    .join("");
}
if (command === "chat") {
  for (const [file, text] of Object.entries(scenario.writes ?? {})) {
    const target = path.join(process.env.HOME ?? ".", file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  if (Array.isArray(scenario.onInterrupt)) {
    process.on("SIGINT", () => {
      process.stdout.write(printed(scenario.onInterrupt), () =>
        process.exit(scenario.exitCode ?? 0)
      );
    });
  } else if (scenario.ignoreInterrupt === true) {
    process.on("SIGINT", () => undefined);
  }
  if (scenario.spend !== undefined && hermesHome !== null) {
    // node:sqlite says once that it is experimental: not here.
    const emit = process.emitWarning;
    process.emitWarning = () => undefined;
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    process.emitWarning = emit;
    const db = new DatabaseSync(path.join(hermesHome, "state.db"));
    db.exec("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0)");
    const id = "fake-" + process.pid;
    db.prepare("INSERT INTO sessions (id) VALUES (?)").run(id);
    setInterval(() => {
      db.prepare("UPDATE sessions SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ? WHERE id = ?").run(scenario.spend.input, scenario.spend.output, id);
    }, scenario.spend.everyMs);
  }
  process.stdout.write(printed(scenario.lines));
  setTimeout(() => process.exit(scenario.exitCode ?? 0), scenario.hangMs ?? 0);
} else if (command === "sessions" && args[1] === "export") {
  const format = args[args.indexOf("--format") + 1];
  fs.writeFileSync(
    args[2],
    format === "jsonl"
      ? JSON.stringify(scenario.session ?? {}) + "\\n"
      : "<!doctype html><title>fake transcript</title>"
  );
} else if (command === "vault" && args[1] === "add") {
  process.stdout.write("Stored. handle=fake-handle\\n");
}
`;

/** Writes the fake `hermes` into `dir` (with its scenario); returns its path. */
export function writeFakeHermes(
  dir: string,
  scenario: IFakeHermesScenario
): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "hermes.cjs");
  const source = [
    `#!${process.execPath}`,
    `const SCENARIO = ${JSON.stringify(JSON.stringify(scenario))};`,
    `const CALLS = ${JSON.stringify(path.join(dir, CALLS_FILE))};`,
    SCRIPT,
  ].join("\n");
  fs.writeFileSync(file, source, { mode: 0o755 });
  fs.chmodSync(file, 0o755);
  return file;
}

/** The calls the fake in `dir` answered, in order. */
export function readFakeCalls(dir: string): IFakeHermesCall[] {
  const file = path.join(dir, CALLS_FILE);
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, index) => {
      const parsed = fakeCallSchema.safeParse(JSON.parse(line));
      if (!parsed.success) {
        throw new Error(
          `${file}:${index + 1}: not a fake hermes call (${
            parsed.error.message
          })`
        );
      }
      return parsed.data;
    });
}
