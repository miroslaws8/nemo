import { runNestedSteps } from "../../step-runner";
import type {
  IExploreDeps,
  IExploreSettings,
  IRunContext,
  IWriteWatch,
} from "../../types";
import { refuseGoto } from "../author/guards";
import { DEFAULT_AUTHOR_IGNORE_WRITES } from "../settings-schema";
import { targetRefusal, watchWrites } from "../author/page-guards";

// How the explorer's steps run on the test's page, guards first (docs/guide.md → Exploring): the
// author's guards (not off the site, no target with an avoid word), never off `stay_under`, and
// writes off on every environment — every request that is not a read is aborted on the network,
// whatever sent it, except the paths ai.explore.read_posts lets through. The watch stays on the
// page until the step stops it.

const TARGET_WAIT_MS = 10_000;

function firstLine(thrown: unknown): string {
  const message = thrown instanceof Error ? thrown.message : String(thrown);
  return message.split("\n")[0] ?? message;
}

function isUnder(pathname: string, stayUnder: string): boolean {
  const prefix = stayUnder.replace(/\/+$/, "");
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export async function createExploreActor(
  context: IRunContext,
  settings: IExploreSettings,
  stayUnder: string | null,
  // Numbers the explorer's steps apart from the test's ("explore-1.3").
  prefix: string
): Promise<{ act: IExploreDeps["act"]; watch: IWriteWatch }> {
  const { page, environment } = context;
  const base = new URL(environment.baseUrl).origin;
  const appOrigins = [
    base,
    ...(environment.apiUrl === null
      ? []
      : [new URL(environment.apiUrl).origin]),
  ];
  // Telemetry (the author's ignore_writes defaults) is aborted silently, not counted as blocked.
  const telemetry = DEFAULT_AUTHOR_IGNORE_WRITES.map(
    (source) => new RegExp(source, "i")
  );
  const watch = await watchWrites(page, false, appOrigins, telemetry, {
    letThrough: settings.readPosts,
  });
  let position = 0;

  const act: IExploreDeps["act"] = async (step) => {
    if (step.keyword === "goto" && typeof step.args === "string") {
      const leaves = refuseGoto(step.args, environment.baseUrl);
      if (leaves !== null) {
        return { error: leaves, stop: null, blocked: [] };
      }
      const target = new URL(step.args, `${base}/`);
      if (stayUnder !== null && !isUnder(target.pathname, stayUnder)) {
        return { error: `stay under ${stayUnder}`, stop: null, blocked: [] };
      }
    }
    const refused = await targetRefusal(
      page,
      step.keyword,
      step.args,
      settings.avoid,
      environment.baseUrl,
      TARGET_WAIT_MS
    );
    if (refused !== null) {
      return { error: refused, stop: null, blocked: [] };
    }
    const before = page.url();
    position += 1;
    let error: string | null = null;
    watch.begin();
    try {
      await runNestedSteps(
        [
          {
            kind: "action",
            keyword: step.keyword,
            args: step.args,
            position,
            location: {
              file: "explore",
              line: null,
              label: `explore step ${position}`,
            },
          },
        ],
        context,
        prefix
      );
    } catch (thrown) {
      error = firstLine(thrown);
    }
    const blocked = watch.end();
    const now = new URL(page.url());
    if (now.origin !== base) {
      return { error, stop: `it left the site for ${now.origin}`, blocked };
    }
    if (stayUnder !== null && !isUnder(now.pathname, stayUnder)) {
      await page.goto(before).catch(() => undefined);
      return {
        error: `this leaves ${stayUnder} (it went to ${now.pathname}): it was taken back`,
        stop: null,
        blocked,
      };
    }
    if (blocked.length > 0) {
      return {
        error: `this sends data (${blocked.join(
          ", "
        )}): it was blocked — what the page shows next is its reaction to the block, not a bug`,
        stop: null,
        blocked,
      };
    }
    return { error, stop: null, blocked };
  };
  return { act, watch };
}
