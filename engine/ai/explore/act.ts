import type {
  IExploreDeps,
  IExploreSettings,
  IRunContext,
  IWriteWatch,
} from "../../types";
import { refuseGoto } from "../author/guards";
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
  stayUnder: string | null
): Promise<{ act: IExploreDeps["act"]; watch: IWriteWatch }> {
  const { page, environment } = context;
  const base = new URL(environment.baseUrl).origin;
  const appOrigins = [
    base,
    ...(environment.apiUrl === null
      ? []
      : [new URL(environment.apiUrl).origin]),
  ];
  const watch = await watchWrites(page, false, appOrigins, [], {
    letThrough: settings.readPosts,
  });
  let position = 0;

  const act: IExploreDeps["act"] = async (step) => {
    if (step.keyword === "goto" && typeof step.args === "string") {
      const leaves = refuseGoto(step.args, environment.baseUrl);
      if (leaves !== null) {
        return { error: leaves, stop: null };
      }
      const target = new URL(step.args, `${base}/`);
      if (stayUnder !== null && !isUnder(target.pathname, stayUnder)) {
        return { error: `stay under ${stayUnder}`, stop: null };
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
      return { error: refused, stop: null };
    }
    const before = page.url();
    position += 1;
    // Loaded when a step runs: the runner imports the steps, this step among them.
    const { runSteps, TEST_FRAME } = await import("../../runner");
    let error: string | null = null;
    try {
      await runSteps(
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
        TEST_FRAME
      );
    } catch (thrown) {
      error = firstLine(thrown);
    }
    const now = new URL(page.url());
    if (now.origin !== base) {
      return { error, stop: `it left the site for ${now.origin}` };
    }
    if (stayUnder !== null && !isUnder(now.pathname, stayUnder)) {
      await page.goto(before).catch(() => undefined);
      return {
        error: `this leaves ${stayUnder} (it went to ${now.pathname}): it was taken back`,
        stop: null,
      };
    }
    return { error, stop: null };
  };
  return { act, watch };
}
