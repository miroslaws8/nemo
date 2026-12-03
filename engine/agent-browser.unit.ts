import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  chromium,
  devices,
  type Browser,
  type LaunchOptions,
} from "@playwright/test";
import {
  agentContextOptions,
  attachedTargetProblem,
  freePort,
  launchAgentBrowser,
  strayPages,
  wantsAgentBrowser,
} from "./agent-browser";
import { caseDetails, caseTags } from "./step-tree";
import type { IStepNode, ITemplateDefinition } from "./types";

const LAUNCH = { launchOptions: {}, headless: true, channel: undefined };
const LOCATION = { file: "t.yaml", line: 1, label: "t.yaml:1" };

function action(keyword: string): IStepNode {
  return {
    kind: "action",
    keyword,
    args: "x",
    position: 0,
    location: LOCATION,
  };
}

function templateCall(name: string): IStepNode {
  return {
    kind: "template",
    template: name,
    args: {},
    position: 0,
    location: LOCATION,
  };
}

function template(name: string, steps: IStepNode[]): ITemplateDefinition {
  return {
    name,
    file: `${name}.template.yaml`,
    title: null,
    description: null,
    params: [],
    steps,
  };
}

describe("agent browser", () => {
  test("the context carries the storage state's cookie and the device (Pixel 7 user agent, 412 wide)", async () => {
    const { browser } = await launchAgentBrowser(chromium, LAUNCH);
    try {
      const context = await browser.newContext(
        agentContextOptions({
          ...devices["Pixel 7"],
          // Pixel 7 sets the screen too, though its descriptor's type leaves it out.
          screen: { width: 412, height: 915 },
          contextOptions: {},
          storageState: {
            cookies: [
              {
                name: "session",
                value: "signed-in",
                domain: "example.test",
                path: "/",
                expires: -1,
                httpOnly: false,
                secure: false,
                sameSite: "Lax",
              },
            ],
            origins: [],
          },
          baseURL: "https://example.test",
          locale: "en-US",
          timezoneId: undefined,
        })
      );
      const page = await context.newPage();
      const cookies = await context.cookies("https://example.test");
      assert.deepEqual(
        cookies.map((cookie) => `${cookie.name}=${cookie.value}`),
        ["session=signed-in"]
      );
      assert.match(await page.evaluate(() => navigator.userAgent), /Pixel 7/);
      assert.equal(page.viewportSize()?.width, 412);
    } finally {
      await browser.close();
    }
  });

  test("a port another browser holds is not used: the launch moves on", async () => {
    const holder = await launchAgentBrowser(chromium, LAUNCH);
    try {
      const picks = [holder.port];
      const pickPort = async (): Promise<number> =>
        picks.shift() ?? (await freePort());
      const second = await launchAgentBrowser(chromium, LAUNCH, pickPort);
      try {
        assert.notEqual(second.port, holder.port);
        assert.equal(picks.length, 0);
      } finally {
        await second.browser.close();
      }
    } finally {
      await holder.browser.close();
    }
  });

  test("a port held on every try throws and leaves no browser open", async () => {
    const holder = await launchAgentBrowser(chromium, LAUNCH);
    try {
      const launched: Browser[] = [];
      const recordingChromium = {
        launch: async (options?: LaunchOptions): Promise<Browser> => {
          const browser = await chromium.launch(options);
          launched.push(browser);
          return browser;
        },
      };
      await assert.rejects(
        launchAgentBrowser(recordingChromium, LAUNCH, async () => holder.port),
        { message: "no free CDP port for the agent browser" }
      );
      assert.equal(launched.length, 3);
      assert.deepEqual(
        launched.map((browser) => browser.isConnected()),
        [false, false, false]
      );
    } finally {
      await holder.browser.close();
    }
  });

  test("attachedTargetProblem is null for the test's page and names the port for another browser's", async () => {
    const first = await launchAgentBrowser(chromium, LAUNCH);
    try {
      const second = await launchAgentBrowser(chromium, LAUNCH);
      try {
        const page = await (await first.browser.newContext()).newPage();
        assert.equal(await attachedTargetProblem(page, first.port), null);
        const problem = await attachedTargetProblem(page, second.port);
        assert.match(
          problem ?? "",
          new RegExp(`^CDP port ${second.port} answers for another browser`)
        );
      } finally {
        await second.browser.close();
      }
    } finally {
      await first.browser.close();
    }
  });

  test("attachedTargetProblem says so when nothing answers at the port", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const silentPort = await freePort();
      assert.match(
        (await attachedTargetProblem(page, silentPort)) ?? "",
        new RegExp(`^CDP port ${silentPort} does not answer`)
      );
    } finally {
      await browser.close();
    }
  });

  test("strayPages lists a tab created in the browser's default context and not the test's page", async () => {
    const { browser, port } = await launchAgentBrowser(chromium, LAUNCH);
    try {
      const page = await (await browser.newContext()).newPage();
      await page.goto("data:text/html,<h1>test page</h1>");
      assert.deepEqual(await strayPages(page, port), []);
      const session = await browser.newBrowserCDPSession();
      await session.send("Target.createTarget", {
        url: "data:text/html,<h1>stray</h1>",
      });
      await session.detach();
      assert.deepEqual(await strayPages(page, port), [
        "data:text/html,<h1>stray</h1>",
      ]);
    } finally {
      await browser.close();
    }
  });
});

describe("caseTags", () => {
  test("caseTags is empty for steps without agent, inside templates too", () => {
    const plain = new Map([["open", template("open", [action("goto")])]]);
    assert.deepEqual(
      caseTags([action("goto"), templateCall("open")], plain),
      []
    );
    const withAgent = new Map([
      ["explore", template("explore", [action("goto"), action("agent")])],
    ]);
    assert.deepEqual(caseTags([templateCall("explore")], withAgent), [
      "@agent-step",
    ]);
    assert.deepEqual(caseTags([action("agent")], plain), ["@agent-step"]);
  });
});

describe("the agent browser's gate", () => {
  test("a test whose file tags include agent-step but whose steps have no agent step gets none", () => {
    // The file's `tags` become describe tags (yaml.spec.ts); the gate reads only the test's details.
    const templates = new Map<string, ITemplateDefinition>();
    const plain = caseDetails([action("goto")], "t.yaml", templates);
    assert.deepEqual(plain.tag, []);
    assert.equal(wantsAgentBrowser(plain.annotation), false);
    assert.equal(
      wantsAgentBrowser([
        ...plain.annotation,
        { type: "tag", description: "@agent-step" },
      ]),
      false
    );
    const agent = caseDetails([action("agent")], "t.yaml", templates);
    assert.deepEqual(agent.tag, ["@agent-step"]);
    assert.equal(wantsAgentBrowser(agent.annotation), true);
  });
});
