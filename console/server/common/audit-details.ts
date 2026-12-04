// What the audit log records of a request's body (request.middleware.ts). By default the whole
// body; under a path prefix here, only what its picker keeps. The audit also records refused
// requests, so a picker takes any body, checked or not.

type IAuditPicker = (body: unknown) => unknown;

/** Only the named values that are text or null: never a nested object (an issue's text). */
function keeping(names: readonly string[]): IAuditPicker {
  return (body: unknown): Record<string, string | null> => {
    const kept: Record<string, string | null> = {};
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return kept;
    }
    for (const name of names) {
      const value: unknown = Object.hasOwn(body, name)
        ? Reflect.get(body, name)
        : undefined;
      if (typeof value === "string" || value === null) {
        kept[name] = value;
      }
    }
    return kept;
  };
}

export const AUDIT_DETAILS: ReadonlyMap<string, IAuditPicker> = new Map([
  // A filed issue: its run, failure and the issue commented on; a template: where it files.
  // Never the issue's text or a template's (a draft may carry an unsaved template).
  [
    "/api/trackers/",
    keeping(["runId", "fingerprint", "commentOn", "project", "issueType"]),
  ],
  // A recording: its environment and start page; never its input (typed text, passwords).
  ["/api/recordings", keeping(["env", "path"])],
]);

/** The detail the audit log records for a request's body. */
export function auditDetail(pathname: string, body: unknown): unknown {
  // Routes match whatever the case: so does this (/API/Trackers/… keeps its text out too).
  const path = pathname.toLowerCase();
  for (const [prefix, pick] of AUDIT_DETAILS) {
    if (path.startsWith(prefix)) {
      return pick(body);
    }
  }
  return body;
}
