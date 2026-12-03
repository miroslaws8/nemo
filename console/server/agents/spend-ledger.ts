import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

// What the console's AI spent: agent checks (one line per finished check) and runs' model calls
// through the proxy (a line per call, the run's total so far), in the console's own state folder
// (<state dir>/agent-spend.ndjson: no runner writes there). A run's last line is its total. Run
// folders go after a while; this stays, so a day's spend counts every run of the day.

const lineSchema = z.object({
  day: z.string(),
  runId: z.string(),
  usd: z.number().min(0),
});

/** The UTC day of a moment, as YYYY-MM-DD. */
function dayOf(moment: Date): string {
  return moment.toISOString().slice(0, 10);
}

export class SpendLedger {
  private readonly file: string;
  // What each run spent each day (the last line for a run and day), read once, then kept.
  private byDay: Map<string, Map<string, number>> | null = null;

  constructor(stateDir: string) {
    this.file = path.join(stateDir, "agent-spend.ndjson");
  }

  /** A run's total for `at`'s day (an agent check writes its total once it ends). */
  add(runId: string, usd: number, at: Date = new Date()): void {
    const day = dayOf(at);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.appendFileSync(this.file, `${JSON.stringify({ day, runId, usd })}\n`);
    this.days().set(day, this.dayMap(day).set(runId, usd));
  }

  /** Adds `usd` to what a run spent on `at`'s day; the run's new total, every day. */
  addTo(runId: string, usd: number, at: Date = new Date()): number {
    const day = dayOf(at);
    this.add(runId, (this.dayMap(day).get(runId) ?? 0) + usd, at);
    return this.spentBy(runId);
  }

  /** What a run spent so far, every day together. */
  spentBy(runId: string): number {
    let total = 0;
    for (const runs of this.days().values()) {
      total += runs.get(runId) ?? 0;
    }
    return total;
  }

  /** Dollars spent on `at`'s UTC day (each run counted once for that day). */
  spentOn(at: Date = new Date()): number {
    return [...this.dayMap(dayOf(at)).values()].reduce(
      (total, usd) => total + usd,
      0
    );
  }

  private dayMap(day: string): Map<string, number> {
    const days = this.days();
    const runs = days.get(day) ?? new Map<string, number>();
    days.set(day, runs);
    return runs;
  }

  private days(): Map<string, Map<string, number>> {
    if (this.byDay !== null) {
      return this.byDay;
    }
    const days = new Map<string, Map<string, number>>();
    let text = "";
    try {
      text = fs.readFileSync(this.file, "utf8");
    } catch {
      text = "";
    }
    for (const line of text.split("\n")) {
      try {
        const entry = lineSchema.safeParse(JSON.parse(line));
        if (entry.success) {
          const runs = days.get(entry.data.day) ?? new Map<string, number>();
          runs.set(entry.data.runId, entry.data.usd);
          days.set(entry.data.day, runs);
        }
      } catch {
        continue;
      }
    }
    this.byDay = days;
    return days;
  }
}
