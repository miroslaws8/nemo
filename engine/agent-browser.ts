import net from "node:net";
import type {
  Browser,
  BrowserContextOptions,
  BrowserType,
  Page,
  PlaywrightTestOptions,
  TestDetailsAnnotation,
} from "@playwright/test";
import { z } from "zod";
import { AGENT_STEP_ANNOTATION } from "./step-tree";
import type { IAgentBrowser, IAgentBrowserLaunch } from "./types";

// A test whose steps use `agent` runs in a Chromium of its own, launched with a remote-debugging
// port Hermes attaches to (`browser.cdp_url`). Several runs share a machine, so a port counts only
// once it answers for this browser: a probe tab of it must be listed at the port.

/**
 * Whether a test gets the agent browser: only by the annotation yaml.spec.ts sets when its steps
 * use `agent` (a tag would also come from a file's `tags` or a title).
 */
export function wantsAgentBrowser(
  annotations: ReadonlyArray<TestDetailsAnnotation>
): boolean {
  return annotations.some(
    (annotation) => annotation.type === AGENT_STEP_ANNOTATION
  );
}

const LAUNCH_TRIES = 3;
// How long the DevTools HTTP server may take to answer after the launch, and one request's limit.
const ANSWER_WAIT_MS = 2_000;
const REQUEST_TIMEOUT_MS = 2_000;
const POLL_INTERVAL_MS = 100;

// The probe tab of each agent browser: should one still be listed after its close, it is no stray.
const probeTargetIds = new WeakMap<Browser, string>();

const devtoolsTargetsSchema = z.array(
  z.object({ id: z.string(), type: z.string(), url: z.string() })
);

type IDevtoolsTarget = z.infer<typeof devtoolsTargetsSchema>[number];

/** A port nothing listens on right now (listen on 0 at 127.0.0.1, then close). */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        reject(new Error("no port from listen(0)"));
        return;
      }
      server.close(() => resolve(address.port));
    });
  });
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

// Always 127.0.0.1, never `localhost`: that may resolve to [::1], where something else may listen.
async function devtoolsTargets(port: number): Promise<IDevtoolsTarget[]> {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`/json/list answered ${response.status}`);
  }
  return devtoolsTargetsSchema.parse(await response.json());
}

// The targets at the port; a port that does not answer yet is asked again until ANSWER_WAIT_MS.
async function answeredTargets(port: number): Promise<IDevtoolsTarget[]> {
  const deadline = Date.now() + ANSWER_WAIT_MS;
  for (;;) {
    try {
      return await devtoolsTargets(port);
    } catch (error) {
      if (Date.now() >= deadline) {
        throw error;
      }
      await wait(POLL_INTERVAL_MS);
    }
  }
}

async function waitUntilGone(port: number, targetId: string): Promise<void> {
  const deadline = Date.now() + ANSWER_WAIT_MS;
  while (Date.now() < deadline) {
    const targets = await devtoolsTargets(port);
    if (!targets.some((target) => target.id === targetId)) {
      return;
    }
    await wait(POLL_INTERVAL_MS);
  }
}

// A probe tab of this browser must be listed at the port; the tab is gone again before it returns.
async function answersForBrowser(
  browser: Browser,
  port: number
): Promise<boolean> {
  const session = await browser.newBrowserCDPSession();
  try {
    const { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
    });
    probeTargetIds.set(browser, targetId);
    try {
      const targets = await answeredTargets(port);
      return targets.some((target) => target.id === targetId);
    } finally {
      await session.send("Target.closeTarget", { targetId });
      await waitUntilGone(port, targetId).catch(() => undefined);
    }
  } finally {
    await session.detach();
  }
}

/**
 * Launches Chromium with a remote-debugging port that answers for it: a port another browser holds,
 * or a launch that throws, counts as one of three tries.
 */
export async function launchAgentBrowser(
  browserType: Pick<BrowserType, "launch">,
  launch: IAgentBrowserLaunch,
  pickPort: () => Promise<number> = freePort
): Promise<IAgentBrowser> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < LAUNCH_TRIES; attempt += 1) {
    const port = await pickPort();
    let browser: Browser;
    try {
      browser = await browserType.launch({
        ...launch.launchOptions,
        headless: launch.headless,
        ...(launch.channel === undefined ? {} : { channel: launch.channel }),
        args: [
          ...(launch.launchOptions.args ?? []),
          `--remote-debugging-port=${port}`,
        ],
      });
    } catch (error) {
      lastError = error;
      continue;
    }
    try {
      if (await answersForBrowser(browser, port)) {
        return { browser, port };
      }
    } catch (error) {
      lastError = error;
    }
    // A browser that fails to close still leaves the next try its turn.
    await browser.close().catch((error: unknown) => {
      lastError ??= error;
    });
  }
  throw new Error(
    "no free CDP port for the agent browser",
    lastError === null ? undefined : { cause: lastError }
  );
}

/** The options Playwright's own `context` fixture would create the test's context with. */
export function agentContextOptions(
  fixtures: Pick<
    PlaywrightTestOptions,
    | "contextOptions"
    | "viewport"
    | "userAgent"
    | "deviceScaleFactor"
    | "isMobile"
    | "hasTouch"
    | "screen"
    | "storageState"
    | "baseURL"
    | "locale"
    | "timezoneId"
  >
): BrowserContextOptions {
  // As Playwright combines them: contextOptions, then each option that has a value.
  return {
    ...fixtures.contextOptions,
    ...(fixtures.viewport === undefined ? {} : { viewport: fixtures.viewport }),
    ...(fixtures.userAgent === undefined
      ? {}
      : { userAgent: fixtures.userAgent }),
    ...(fixtures.deviceScaleFactor === undefined
      ? {}
      : { deviceScaleFactor: fixtures.deviceScaleFactor }),
    ...(fixtures.isMobile === undefined ? {} : { isMobile: fixtures.isMobile }),
    ...(fixtures.hasTouch === undefined ? {} : { hasTouch: fixtures.hasTouch }),
    ...(fixtures.screen === undefined ? {} : { screen: fixtures.screen }),
    ...(fixtures.storageState === undefined
      ? {}
      : { storageState: fixtures.storageState }),
    ...(fixtures.baseURL === undefined ? {} : { baseURL: fixtures.baseURL }),
    ...(fixtures.locale === undefined ? {} : { locale: fixtures.locale }),
    ...(fixtures.timezoneId === undefined
      ? {}
      : { timezoneId: fixtures.timezoneId }),
  };
}

async function pageTargetId(page: Page): Promise<string> {
  const session = await page.context().newCDPSession(page);
  try {
    const { targetInfo } = await session.send("Target.getTargetInfo");
    return targetInfo.targetId;
  } finally {
    await session.detach();
  }
}

/** Null when the port serves this page's browser; else what is wrong, naming the port. */
export async function attachedTargetProblem(
  page: Page,
  port: number
): Promise<string | null> {
  const targetId = await pageTargetId(page);
  let targets: IDevtoolsTarget[];
  try {
    targets = await devtoolsTargets(port);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return `CDP port ${port} does not answer: ${reason}`;
  }
  if (targets.some((target) => target.id === targetId)) {
    return null;
  }
  return `CDP port ${port} answers for another browser: the test's page (target ${targetId}) is not listed there`;
}

/** The URLs of the page targets at the port that are not pages of the test's context. */
export async function strayPages(page: Page, port: number): Promise<string[]> {
  const ownIds = new Set(
    await Promise.all(page.context().pages().map(pageTargetId))
  );
  const browser = page.context().browser();
  const probeId = browser === null ? undefined : probeTargetIds.get(browser);
  if (probeId !== undefined) {
    ownIds.add(probeId);
  }
  const targets = await devtoolsTargets(port);
  return targets
    .filter((target) => target.type === "page" && !ownIds.has(target.id))
    .map((target) => target.url);
}
