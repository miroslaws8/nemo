import fs from "node:fs";
import path from "node:path";
import { issueTemplateSchema } from "../../shared/api";
import type { IIssueTemplate, ITrackerKind } from "../../shared/types";

// The issue template of each tracker, one file per tracker in the console's own state folder
// (<state dir>/trackers/<kind>.json). The console writes it; no runner does.

export class TemplateStore {
  private readonly folder: string;

  constructor(stateDir: string) {
    this.folder = path.join(stateDir, "trackers");
  }

  private fileOf(kind: ITrackerKind): string {
    return path.join(this.folder, `${kind}.json`);
  }

  /** The saved template, or null when there is none or its file is not a template. */
  get(kind: ITrackerKind): IIssueTemplate | null {
    let text: string;
    try {
      text = fs.readFileSync(this.fileOf(kind), "utf8");
    } catch {
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    const template = issueTemplateSchema.safeParse(parsed);
    if (!template.success) {
      // Never the file's content: a template may carry what its author typed.
      console.warn(`The ${kind} issue template file is broken; it is ignored.`);
      return null;
    }
    return template.data;
  }

  /** Writes the template to a temporary file and renames it over the old one. */
  save(kind: ITrackerKind, template: IIssueTemplate): void {
    fs.mkdirSync(this.folder, { recursive: true });
    const file = this.fileOf(kind);
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(template, null, 2)}\n`);
    fs.renameSync(temporary, file);
  }
}
