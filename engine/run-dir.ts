import path from "node:path";
import { projectPath, projectRoot } from "./paths";
import type { IRunPaths } from "./types";

// Where a run writes its files. The console gives every run a folder of its own (E2E_RUN_DIR), so
// runs keep their history and never overwrite each other. Without it the shared paths stay, which
// is what CI, its artifacts and engine/ci/notify-slack.mts read; E2E_LIVE=1 (CI followed by the server
// console, engine/ci/ingest.mts) adds the live events and screenshots to them, laid out like a run folder.

export function runPaths(): IRunPaths {
  const runDir = process.env.E2E_RUN_DIR?.trim() ?? "";
  if (runDir === "") {
    const reports = projectPath("reports");
    const live = process.env.E2E_LIVE === "1";
    return {
      runDir: live ? reports : null,
      htmlReport: path.join(reports, "html"),
      jsonReport: path.join(reports, "results.json"),
      junitReport: projectPath("test-results", "junit.xml"),
      artifacts: path.join(reports, "artifacts"),
      events: live ? path.join(reports, "events.ndjson") : null,
      shots: live ? path.join(reports, "shots") : null,
      agentSteps: path.join(reports, "agent-steps"),
    };
  }

  const root = path.resolve(projectRoot(), runDir);
  return {
    runDir: root,
    htmlReport: path.join(root, "html"),
    // The JSON report embeds every step screenshot (~9 MB a run); a run folder has the events.
    jsonReport: null,
    junitReport: null,
    artifacts: path.join(root, "artifacts"),
    events: path.join(root, "events.ndjson"),
    shots: path.join(root, "shots"),
    agentSteps: path.join(root, "agent-steps"),
  };
}
