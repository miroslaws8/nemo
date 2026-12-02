import { TRACKER_KINDS } from "@shared/api";
import type { ITrackerInfo, ITrackerKind } from "@shared/types";
import type { IGlyph, ITone } from "@/types";

// What the Trackers pages say about a tracker: the console settings it takes, one line on what it
// files into, and how far it is set up on this console.

/** The console settings each tracker takes (console/server/config.ts). */
export const TRACKER_SETTINGS: Record<ITrackerKind, string[]> = {
  jira: [
    "QA_CONSOLE_JIRA_URL",
    "QA_CONSOLE_JIRA_EMAIL",
    "QA_CONSOLE_JIRA_TOKEN",
  ],
  clickup: ["QA_CONSOLE_CLICKUP_TOKEN"],
};

/** What a tracker's issues are and where they go, in one line. */
export const TRACKER_ABOUT: Record<ITrackerKind, string> = {
  jira: "Issues in a Jira Cloud project, created by the console's bot account.",
  clickup: "Tasks in a ClickUp list, created by the console's bot user.",
};

export interface ITrackerState {
  glyph: IGlyph;
  tone: ITone;
  label: string;
}

/** How far a tracker is set up: not at all, connected without a format, or ready to file. */
export function trackerState(tracker: ITrackerInfo): ITrackerState {
  if (!tracker.configured) {
    return { glyph: "dashed", tone: "idle", label: "Not set up" };
  }
  if (tracker.template === null) {
    return { glyph: "bang", tone: "flaky", label: "Connected · no format yet" };
  }
  return {
    glyph: "check",
    tone: "pass",
    label: `Ready · files to ${tracker.template.project}`,
  };
}

/** The page of one tracker. */
export function trackerPath(kind: ITrackerKind): string {
  return `/trackers/${kind}`;
}

/** The tracker a route names (its path only matches a known kind; Jira otherwise). */
export function trackerKindOf(value: unknown): ITrackerKind {
  return TRACKER_KINDS.find((kind) => kind === value) ?? "jira";
}
