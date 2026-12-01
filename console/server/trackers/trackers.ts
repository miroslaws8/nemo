import { TRACKER_KINDS } from "../../shared/api";
import type { ITrackerKind } from "../../shared/types";
import type { ITracker, ITrackerFactory, ITrackerSettings } from "../types";
import { jiraTracker } from "./jira";

export { trackerHttp } from "./tracker-http";

/** Each tracker by kind; a factory answers null while the tracker's settings are missing. */
export const TRACKERS: Record<ITrackerKind, ITrackerFactory> = {
  jira: jiraTracker,
  // ClickUp comes with its own file (console/server/trackers/clickup.ts).
  clickup: () => null,
};

/** The trackers this console's settings set up. */
export function createTrackers(
  settings: ITrackerSettings,
  fetcher: typeof fetch = fetch
): Map<ITrackerKind, ITracker> {
  const trackers = new Map<ITrackerKind, ITracker>();
  for (const kind of TRACKER_KINDS) {
    const tracker = TRACKERS[kind](settings, fetcher);
    if (tracker !== null) {
      trackers.set(kind, tracker);
    }
  }
  return trackers;
}
