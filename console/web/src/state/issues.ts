import { filedIssuesSchema, trackerListSchema } from "@shared/api";
import type { IFiledIssue, ITrackerInfo } from "@shared/types";
import { computed, ref } from "vue";
import { getJson } from "@/lib/api";

// The issue trackers a run's failures can be filed in, and the issues filed for the run its page
// shows (GET /api/runs/:id/issues): read once per page, again after filing. A run whose issues
// this person may not read (prod's take an operator) has none to show: its buttons are greyed.

const trackers = ref<ITrackerInfo[] | null>(null);
const shown = ref<{ runId: string; issues: IFiledIssue[] } | null>(null);
// The run the page shows; an answer for another one is dropped.
let followedRunId: string | null = null;

/** The trackers an issue may be filed in: set up on this console, with a saved format. */
export const fileableTrackers = computed<ITrackerInfo[]>(() =>
  (trackers.value ?? []).filter(
    (tracker) => tracker.configured && tracker.template !== null
  )
);

async function loadTrackers(): Promise<void> {
  try {
    trackers.value = await getJson("/api/trackers", trackerListSchema);
  } catch {
    // No answer: no button, as without a tracker.
    trackers.value = trackers.value ?? [];
  }
}

async function loadIssues(runId: string): Promise<void> {
  let issues: IFiledIssue[] = [];
  try {
    issues = await getJson(
      `/api/runs/${encodeURIComponent(runId)}/issues`,
      filedIssuesSchema
    );
  } catch {
    // Refused (the environment's files) or gone: none to show.
  }
  if (followedRunId === runId) {
    shown.value = { runId, issues };
  }
}

/** The trackers, and what was filed for this run (null: the page shows no run that is over). */
export async function followIssues(runId: string | null): Promise<void> {
  followedRunId = runId;
  if (shown.value?.runId !== runId) {
    shown.value = null;
  }
  if (runId === null) {
    return;
  }
  await Promise.all([loadTrackers(), loadIssues(runId)]);
}

/** An issue just filed shows at once; the list is read again to take in anyone else's. */
export async function issueFiled(issue: IFiledIssue): Promise<void> {
  if (shown.value?.runId === issue.runId) {
    shown.value = {
      runId: issue.runId,
      issues: [...shown.value.issues, issue],
    };
  }
  if (followedRunId === issue.runId) {
    await loadIssues(issue.runId);
  }
}

/** The run's issues read again (a filing refused: someone else may have filed it meanwhile). */
export async function refreshIssues(runId: string): Promise<void> {
  if (followedRunId === runId) {
    await loadIssues(runId);
  }
}

/** What was filed for a failure of a run, in any tracker: the newest of each tracker. */
export function issuesFiledFor(
  runId: string,
  fingerprint: string
): IFiledIssue[] {
  if (shown.value?.runId !== runId) {
    return [];
  }
  const newestByTracker = new Map<string, IFiledIssue>();
  for (const issue of shown.value.issues) {
    if (issue.fingerprint === fingerprint) {
      newestByTracker.set(issue.tracker, issue);
    }
  }
  return [...newestByTracker.values()];
}
