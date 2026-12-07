import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { ITrackedHermes } from "../types";

// The Hermes a run's agent steps start, as the process that started the run (nemo agent, nemo
// mcp) sees them. A step's `hermes chat` runs in a process group of its own, a grandchild of that
// process: when the run is stopped hard (its Playwright killed, the server exiting) nothing in
// the run is left to stop it, and Hermes would go on calling the model with its key file on disk.
// So each step lists its chat in the run's tracking folder (E2E_HERMES_TRACKING): its process
// group, its Hermes home and what it has spent, marked ended once it ends. The parent reads what
// was spent (a cancelled run's too) and ends what is still there: SIGINT to the group, the key
// file removed, the home's gateway stopped, SIGKILL after a grace. Synchronous: it runs as the
// process exits. A process is signalled only while its command is still a Hermes one.

/** The variable that names a run's tracking folder. */
export const HERMES_TRACKING_VARIABLE = "E2E_HERMES_TRACKING";
/** How long a Hermes has to end on SIGINT before it is killed. */
export const END_GRACE_MS = 1_500;

const POLL_MS = 50;
const HERMES_COMMAND = /hermes/i;

const trackedSchema = z.strictObject({
  pid: z.number().int().positive(),
  hermesHome: z.string().min(1),
  spentUsd: z.number().min(0),
  ended: z.boolean(),
});

const gatewayLockSchema = z.object({
  pid: z.number().int().positive(),
});

const watched = new Set<string>();

/** Lists (or updates) one step's chat in `folder`, replaced at once (never half written). */
export function writeTrackedHermes(
  folder: string,
  id: string,
  record: ITrackedHermes
): void {
  const file = path.join(folder, `${id}.json`);
  const partial = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(partial, JSON.stringify(trackedSchema.parse(record)), {
    mode: 0o600,
  });
  fs.renameSync(partial, file);
}

/** What `folder` lists, with each record's file; what does not read is passed over. */
export function trackedHermesIn(
  folder: string
): (ITrackedHermes & { file: string })[] {
  let names: string[];
  try {
    names = fs.readdirSync(folder);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.endsWith(".json"))
    .flatMap((name) => {
      const file = path.join(folder, name);
      try {
        const parsed = trackedSchema.safeParse(
          JSON.parse(fs.readFileSync(file, "utf8"))
        );
        return parsed.success ? [{ ...parsed.data, file }] : [];
      } catch {
        return [];
      }
    });
}

/** What the chats `folder` lists spent, in US dollars (those stopped half way too). */
export function spentInTracked(folder: string): number {
  return trackedHermesIn(folder).reduce(
    (total, record) => total + record.spentUsd,
    0
  );
}

/** A tracking folder in `parent`, readable by this user only. */
export function makeTrackingFolder(parent: string): string {
  const folder = path.join(parent, "hermes-running");
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

/** Ends the folder's chats when the process exits early (endAllTrackedHermes); call to forget it. */
export function watchTracking(folder: string): () => void {
  watched.add(folder);
  return () => {
    watched.delete(folder);
  };
}

// The command a process runs; null when there is none (gone).
function commandOf(pid: number): string | null {
  const shown = spawnSync("ps", ["-o", "command=", "-p", String(pid)], {
    encoding: "utf8",
  });
  const command = (shown.stdout ?? "").trim();
  return shown.status === 0 && command !== "" ? command : null;
}

function isHermes(pid: number): boolean {
  return HERMES_COMMAND.test(commandOf(pid) ?? "");
}

function signal(pid: number, name: NodeJS.Signals, group: boolean): void {
  try {
    process.kill(group ? -pid : pid, name);
  } catch {
    // Gone already.
  }
}

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

// The home's gateway (it carries on what the chat hands it): its pid from gateway.lock, while it
// is still a Hermes process.
function gatewayOf(hermesHome: string): number | null {
  try {
    const lock = gatewayLockSchema.safeParse(
      JSON.parse(fs.readFileSync(path.join(hermesHome, "gateway.lock"), "utf8"))
    );
    return lock.success && isHermes(lock.data.pid) ? lock.data.pid : null;
  } catch {
    return null;
  }
}

// Waits without giving up the thread (it runs while the process exits).
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Ends every chat the folders list that has not ended: SIGINT to its group (and SIGTERM to its
 * gateway), its key file removed at once; SIGKILL to what is left after `graceMs`. Marks each
 * ended. Synchronous, for a process about to exit.
 */
export function endTrackedHermes(
  folders: readonly string[],
  graceMs: number = END_GRACE_MS
): void {
  const running = folders
    .flatMap((folder) => trackedHermesIn(folder))
    .filter((record) => !record.ended);
  const stopping: { pid: number; gateway: number | null }[] = [];
  for (const record of running) {
    fs.rmSync(path.join(record.hermesHome, ".env"), { force: true });
    const gateway = gatewayOf(record.hermesHome);
    // A group whose leader is gone but whose members are not is still the chat's: a process
    // group's id is not given to another while it has members.
    if (
      groupAlive(record.pid) &&
      (isHermes(record.pid) || commandOf(record.pid) === null)
    ) {
      signal(record.pid, "SIGINT", true);
      stopping.push({ pid: record.pid, gateway });
    } else if (gateway !== null) {
      stopping.push({ pid: record.pid, gateway });
    }
    if (gateway !== null) {
      signal(gateway, "SIGTERM", false);
    }
    try {
      writeTrackedHermes(
        path.dirname(record.file),
        path.basename(record.file, ".json"),
        {
          pid: record.pid,
          hermesHome: record.hermesHome,
          spentUsd: record.spentUsd,
          ended: true,
        }
      );
    } catch {
      // Its folder is gone: nothing more to say there.
    }
  }
  const deadline = Date.now() + graceMs;
  while (
    stopping.some((entry) => groupAlive(entry.pid)) &&
    Date.now() < deadline
  ) {
    sleepSync(POLL_MS);
  }
  for (const entry of stopping) {
    if (groupAlive(entry.pid)) {
      signal(entry.pid, "SIGKILL", true);
    }
    if (entry.gateway !== null && isHermes(entry.gateway)) {
      signal(entry.gateway, "SIGKILL", false);
    }
  }
}

/** Ends what every watched folder lists (the process is exiting). */
export function endAllTrackedHermes(graceMs: number = END_GRACE_MS): void {
  endTrackedHermes([...watched], graceMs);
}
