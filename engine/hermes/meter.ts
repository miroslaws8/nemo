import fs from "node:fs";
import path from "node:path";
import type { ITokens } from "./stream.mts";

// What a Hermes chat has spent while it is still running. Its stream says its tokens only in its
// last line (and a stopped chat's not even there); Hermes keeps each session's tokens in its
// home's state.db as each model call ends. Read here, read-only, with Node's own SQLite (none
// before Node 22.5: no reading, said by null). The sessions' tokens are counted apart, as a
// session's export counts them (spend.mts tokensOfSession).

type ISqlite = typeof import("node:sqlite");

let loaded: ISqlite | null | undefined;

// node:sqlite says once that it is experimental: not in the middle of a run's output.
function sqlite(): ISqlite | null {
  if (loaded !== undefined) {
    return loaded;
  }
  const emit = process.emitWarning;
  Reflect.set(
    process,
    "emitWarning",
    (warning: unknown, ...rest: unknown[]) => {
      const text = warning instanceof Error ? warning.message : String(warning);
      if (!/sqlite/i.test(text)) {
        Reflect.apply(emit, process, [warning, ...rest]);
      }
    }
  );
  try {
    loaded = process.getBuiltinModule("node:sqlite");
  } catch {
    loaded = null;
  } finally {
    Reflect.set(process, "emitWarning", emit);
  }
  return loaded ?? null;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** The tokens every session of a Hermes home has spent so far; null when they cannot be read. */
export function homeTokens(hermesHome: string): ITokens | null {
  const file = path.join(hermesHome, "state.db");
  const module = sqlite();
  if (module === null || !fs.existsSync(file)) {
    return null;
  }
  let db: InstanceType<ISqlite["DatabaseSync"]> | null = null;
  try {
    db = new module.DatabaseSync(file, { readOnly: true });
    const row = db
      .prepare(
        "SELECT SUM(input_tokens) AS input, SUM(output_tokens) AS output, SUM(cache_read_tokens) AS cache_read, SUM(cache_write_tokens) AS cache_write FROM sessions"
      )
      .get();
    if (row === undefined) {
      return null;
    }
    return {
      uncached: count(row.input),
      output: count(row.output),
      cacheRead: count(row.cache_read),
      cacheWrite: count(row.cache_write),
    };
  } catch {
    // Busy, or not made yet: the next reading tells.
    return null;
  } finally {
    db?.close();
  }
}

/** What was spent between two readings (a home kept between runs holds earlier sessions). */
export function tokensSince(now: ITokens, before: ITokens | null): ITokens {
  return {
    uncached: Math.max(0, now.uncached - (before?.uncached ?? 0)),
    output: Math.max(0, now.output - (before?.output ?? 0)),
    cacheRead: Math.max(0, now.cacheRead - (before?.cacheRead ?? 0)),
    cacheWrite: Math.max(0, now.cacheWrite - (before?.cacheWrite ?? 0)),
  };
}
