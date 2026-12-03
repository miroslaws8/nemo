import { test as base, type TestInfo } from "@playwright/test";
import {
  agentContextOptions,
  launchAgentBrowser,
  wantsAgentBrowser,
} from "./agent-browser";
import { ApiClient } from "./api-client";
import { deleteTracked } from "./cleanup/cleaner";
import { fetchTestUserId } from "./cleanup/test-user";
import { loadE2eConfig } from "./config";
import { getEnvironment } from "./environment";
import { ErrorMonitor } from "./error-monitor";
import { HermesProcesses } from "./hermes/step";
import { notifier } from "./notices";
import { describeResource, ResourceRegistry } from "./resources";
import type {
  ICleanupPolicy,
  IE2eAgentFixtures,
  IE2eTestFixtures,
  IE2eWorkerFixtures,
  IQaUser,
  IResourceRegistry,
} from "./types";

const environment = getEnvironment();

// Cleanup gets its own time budget: it must still run when the test itself timed out.
const CLEANUP_TIMEOUT_MS = 120_000;

// e2e.config.yaml `cleanup`: an interrupted test (a stopped run) has its own policy.
function cleanupPolicy(testInfo: TestInfo): ICleanupPolicy {
  const { cleanup } = loadE2eConfig();
  if (testInfo.status === "interrupted") {
    return cleanup.on_interrupt;
  }
  return testInfo.status === testInfo.expectedStatus
    ? cleanup.on_pass
    : cleanup.on_fail;
}

// Runs after the test, so its outcome is final: delete or keep per e2e.config.yaml `cleanup`.
async function finishResources(
  registry: IResourceRegistry,
  api: ApiClient,
  qaUser: () => Promise<IQaUser>,
  testInfo: TestInfo
): Promise<void> {
  const tracked = registry.list();
  if (tracked.length === 0) {
    return;
  }

  if (cleanupPolicy(testInfo) === "keep") {
    for (const resource of tracked) {
      testInfo.annotations.push({
        type: "kept for debugging",
        description: describeResource(resource),
      });
    }
    return;
  }

  const { id: ownerId } = await qaUser();
  for (const outcome of await deleteTracked(tracked, api, ownerId)) {
    testInfo.annotations.push(
      outcome.deleted
        ? {
            type: "cleanup",
            description: `deleted ${describeResource(outcome.resource)}`,
          }
        : {
            type: "cleanup warning",
            description: `not deleted: ${describeResource(
              outcome.resource
            )} — ${outcome.reason ?? "unknown reason"}`,
          }
    );
  }
}

/** The YAML tests' `test`: an API client and a cleanup registry per test, the test user per worker (asked for when needed). */
export const test = base.extend<
  IE2eTestFixtures & IE2eAgentFixtures,
  IE2eWorkerFixtures
>({
  // Only a test whose steps use `agent` (yaml.spec.ts annotates it) launches it; any other pays nothing.
  agentBrowser: async (
    { playwright, launchOptions, headless, channel },
    use,
    testInfo
  ) => {
    if (!wantsAgentBrowser(testInfo.annotations)) {
      await use(null);
      return;
    }
    const agentBrowser = await launchAgentBrowser(playwright.chromium, {
      launchOptions,
      headless,
      channel,
    });
    await use(agentBrowser);
    await agentBrowser.browser.close();
  },

  cdpPort: async ({ agentBrowser }, use) => {
    await use(agentBrowser === null ? null : agentBrowser.port);
  },

  // A test that times out or is stopped while an agent step's Hermes runs: Hermes goes with it,
  // and its key file too.
  hermesProcesses: async ({}, use) => {
    const processes = new HermesProcesses();
    await use(processes);
    processes.killAll();
  },

  // An agent-step test's page lives in the agent browser, set up as Playwright sets up its own context;
  // the context closes before the agent browser does (it depends on it).
  context: async (
    {
      context,
      agentBrowser,
      contextOptions,
      viewport,
      userAgent,
      deviceScaleFactor,
      isMobile,
      hasTouch,
      screen,
      storageState,
      baseURL,
      locale,
      timezoneId,
      actionTimeout,
      navigationTimeout,
    },
    use
  ) => {
    if (agentBrowser === null) {
      await use(context);
      return;
    }
    const agentContext = await agentBrowser.browser.newContext(
      agentContextOptions({
        contextOptions,
        viewport,
        userAgent,
        deviceScaleFactor,
        isMobile,
        hasTouch,
        screen,
        storageState,
        baseURL,
        locale,
        timezoneId,
      })
    );
    agentContext.setDefaultTimeout(actionTimeout);
    agentContext.setDefaultNavigationTimeout(navigationTimeout);
    await use(agentContext);
    await agentContext.close();
  },

  qaUser: [
    async ({}, use) => {
      let user: Promise<IQaUser> | null = null;
      const fetchUser = async (): Promise<IQaUser> => {
        const api = await ApiClient.create(environment);
        try {
          return { id: await fetchTestUserId(api) };
        } finally {
          await api.dispose();
        }
      };
      await use(() => {
        user ??= fetchUser();
        return user;
      });
    },
    { scope: "worker" },
  ],

  api: async ({ page }, use, testInfo) => {
    const api = await ApiClient.create(
      environment,
      page.context(),
      notifier(testInfo)
    );
    await use(api);
    await api.dispose();
  },

  resources: [
    async ({ api, qaUser }, use, testInfo) => {
      const registry = new ResourceRegistry();
      await use(registry);
      await finishResources(registry, api, qaUser, testInfo);
    },
    { timeout: CLEANUP_TIMEOUT_MS },
  ],

  // Attached before the test opens any page, so it sees everything from the first navigation.
  errorMonitor: async ({ page, api }, use, testInfo) => {
    const appOrigin = new URL(environment.baseUrl).origin;
    await use(
      await ErrorMonitor.attach(page, appOrigin, api.origin, notifier(testInfo))
    );
  },
});
