import type { RunTokens } from "../ai/run-tokens";

// The request rules the middleware (request.middleware.ts) applies, kept apart so they are tested
// without Nest.

// The events of a CI run come in many small batches: only opening its stream is audited.
export const INGEST_EVENTS_PATH = /^\/api\/ingest\/streams\/[^/]+\/events$/;
// Checks a skill.yaml and changes nothing; the Skills page asks at every pause in typing.
export const SKILL_CHECK_PATH = "/api/skills/check";
// Checks a test and changes nothing; the Tests editor asks at every pause in typing.
export const TEST_CHECK_PATH = "/api/tests/check";
// A run's model calls (the model proxy): authorised by the run's token, from the run's process —
// no browser, no Origin, the console's own loopback Host; many calls, none audited. Screenshots
// make them large.
export const AI_COMPLETE_PATH = "/api/ai/complete";

export function shouldAudit(
  method: string,
  pathname: string,
  status: number
): boolean {
  return (
    (method === "POST" &&
      !pathname.startsWith("/auth/") &&
      !INGEST_EVENTS_PATH.test(pathname) &&
      pathname !== SKILL_CHECK_PATH &&
      pathname !== TEST_CHECK_PATH &&
      pathname !== AI_COMPLETE_PATH) ||
    status === 403
  );
}

/** The run a model call comes from, by its token; null: not a going run's (nothing is read). */
export function aiProxyCaller(
  authorization: string | undefined,
  tokens: RunTokens
): string | null {
  const header = authorization ?? "";
  return header.startsWith("Bearer ")
    ? tokens.runOf(header.slice("Bearer ".length))
    : null;
}
