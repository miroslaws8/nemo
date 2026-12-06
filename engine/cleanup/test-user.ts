import type { ApiClient } from "../api-client";
import { plugins } from "../plugins";
import type { IPlugins } from "../types";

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
  return source.testUserId(api);
}
