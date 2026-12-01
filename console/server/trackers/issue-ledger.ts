import fs from "node:fs";
import path from "node:path";
import { filedIssueSchema } from "../../shared/api";
import type { IFiledIssue, ITrackerKind } from "../../shared/types";

// The issues the console filed, one line each, in the console's own state folder
// (<state dir>/tracker-issues.ndjson: no runner writes there). Run folders go after a while;
// this stays, so a failure is never filed twice.

export class IssueLedger {
  private readonly file: string;

  constructor(stateDir: string) {
    this.file = path.join(stateDir, "tracker-issues.ndjson");
  }

  add(issue: IFiledIssue): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.appendFileSync(this.file, `${JSON.stringify(issue)}\n`);
  }

  private all(): IFiledIssue[] {
    let text: string;
    try {
      text = fs.readFileSync(this.file, "utf8");
    } catch {
      return [];
    }
    const issues: IFiledIssue[] = [];
    for (const line of text.split("\n")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      const issue = filedIssueSchema.safeParse(parsed);
      if (issue.success) {
        issues.push(issue.data);
      }
    }
    return issues;
  }

  /** Every issue filed for a run, oldest first. */
  forRun(runId: string): IFiledIssue[] {
    return this.all().filter((issue) => issue.runId === runId);
  }

  /** The issue created for a failure of a run in a tracker (a comment is not one), if any. */
  created(
    runId: string,
    fingerprint: string,
    kind: ITrackerKind
  ): IFiledIssue | null {
    return (
      this.forRun(runId).find(
        (issue) =>
          issue.action === "created" &&
          issue.fingerprint === fingerprint &&
          issue.tracker === kind
      ) ?? null
    );
  }
}
