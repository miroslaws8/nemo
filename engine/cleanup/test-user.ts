import { z } from "zod";
import type { ApiClient } from "../api-client";
import { plugins } from "../plugins";
import type { IPlugins } from "../types";

// The id the guard compares every record's owner with: a number, never "nothing" (a JavaScript
// plugin is checked by no compiler, and no id must never match a record with no owner).
const testUserIdSchema = z.number();

/**
 * The test user's id, as the app's records name their owner: nemo.plugins.ts → testUserId. The
 * cleanup guard deletes only records this user owns, so cleanup and `nemo sweep` ask for it before
 * they delete anything — and only then: a run that tracked nothing never calls it. E.g.
 *   testUserId: async (api) => (await api.get("/api/me", z.object({ id: z.number() }))).id
 */
export async function fetchTestUserId(
  api: ApiClient,
  source: IPlugins = plugins()
): Promise<number> {
  if (source.testUserId === null) {
    throw new Error(
      `nemo.plugins.ts: no testUserId — cleanup needs to know which records the test user owns (its API at ${api.origin})`
    );
  }
  const id: unknown = await source.testUserId(api);
  const parsed = testUserIdSchema.safeParse(id);
  if (!parsed.success) {
    throw new Error(
      `${
        source.file ?? "nemo.plugins.ts"
      }: testUserId must return the test user's id (a number), not ${String(
        id
      )} (its API at ${api.origin})`
    );
  }
  return parsed.data;
}
