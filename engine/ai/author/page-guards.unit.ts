import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { launchAgentBrowser } from "../../agent-browser";
import { refuseByAvoid } from "./guards";
import { targetRefusal, watchWrites, withWritesBlocked } from "./page-guards";

const APP = "https://app.test";
const AVOID = ["delete", "sign out", "logout", "pay"];
const IGNORE = [/trackevents/, /log_event/];

const PAGE = `
<form action="${APP}/save" method="post">
  <input aria-label="Message" name="message">
  <button><span>Send message</span></button>
</form>
<button type="button" id="js-save">Save draft</button>
<script>
  document.getElementById("js-save").addEventListener("click", () =>
    fetch("${APP}/api/drafts", { method: "POST", body: "{}" }).catch(() => {}));
</script>
<button><span>Delete account</span></button>
<input type="submit" value="Delete everything" form="none">
<button aria-describedby="x"><img alt="Delete course" src="data:,"></button>
<a href="/account/logout">Leave</a>
<p>Deleted items</p>
<button type="button" id="telemetry">Open menu</button>
<script>
  document.getElementById("telemetry").addEventListener("click", () => {
    fetch("https://telemetry.test/log_event", { method: "POST", body: "{}" }).catch(() => {});
    fetch("${APP}/__l5e/trackevents", { method: "POST", body: "{}" }).catch(() => {});
  });
</script>
<button type="button" id="js-put">Rename draft</button>
<script>
  document.getElementById("js-put").addEventListener("click", () =>
    fetch("${APP}/api/drafts", { method: "PUT", body: "{}" }).catch(() => {}));
</script>
<form action="https://forms.other.test/submit" method="post" id="external">
  <button>Join the list</button>
</form>`;

describe("page guards", () => {
  let browser: Browser;
  let page: Page;
  let posts: string[];

  before(async () => {
    browser = await chromium.launch();
  });

  after(async () => {
    await browser.close();
  });

  async function open(): Promise<void> {
    page = await browser.newPage();
    posts = [];
    await page.route(`${APP}/**`, async (route) => {
      const request = route.request();
      if (request.method() !== "GET") {
        posts.push(`${request.method()} ${new URL(request.url()).pathname}`);
      }
      await route.fulfill({ contentType: "text/html", body: PAGE });
    });
    await page.goto(`${APP}/`);
  }

  test("where writes are off, a form never reaches the server, and the step is told", async () => {
    await open();
    const watch = await watchWrites(page, false, [APP], IGNORE);
    watch.begin();
    await page.getByText("Send message").click();
    await page.waitForTimeout(300);
    assert.deepEqual(watch.end(), ["POST /save"]);
    assert.deepEqual(posts, []);
    await page.close();
  });

  test("a script's POST from a plain button counts as a write too", async () => {
    await open();
    const watch = await watchWrites(page, false, [APP], IGNORE);
    watch.begin();
    await page.locator("#js-save").click();
    await page.waitForTimeout(300);
    assert.deepEqual(watch.end(), ["POST /api/drafts"]);
    assert.deepEqual(posts, []);
    await page.close();
  });

  test("where writes are on, the form is sent and the write is reported", async () => {
    await open();
    const watch = await watchWrites(page, true, [APP], IGNORE);
    watch.begin();
    await page.getByText("Send message").click();
    await page.waitForTimeout(300);
    assert.deepEqual(watch.end(), ["POST /save"]);
    assert.deepEqual(posts, ["POST /save"]);
    await page.close();
  });

  test("telemetry is not a write: other sites' scripts and ignored paths", async () => {
    await open();
    const watch = await watchWrites(page, false, [APP], IGNORE);
    watch.begin();
    await page.locator("#telemetry").click();
    await page.waitForTimeout(300);
    assert.deepEqual(watch.end(), []);
    assert.deepEqual(posts, [], "still never sent where writes are off");
    await page.close();
  });

  test("blockedAt has the time of each request it aborted", async () => {
    await open();
    const watch = await watchWrites(page, false, [APP], IGNORE, {
      now: () => 4242,
    });
    await page.getByText("Send message").click();
    await page.waitForTimeout(300);
    assert.deepEqual(watch.blockedAt(), [4242]);
    await page.close();
  });

  test("where writes are on, nothing is blocked", async () => {
    await open();
    const watch = await watchWrites(page, true, [APP], IGNORE);
    await page.getByText("Send message").click();
    await page.waitForTimeout(300);
    assert.deepEqual(watch.blockedAt(), []);
    await page.close();
  });

  test("after stop() the page sends forms again", async () => {
    await open();
    const watch = await watchWrites(page, false, [APP], IGNORE);
    await watch.stop();
    await page.getByText("Send message").click();
    await page.waitForTimeout(300);
    assert.deepEqual(posts, ["POST /save"]);
    await page.close();
  });

  test("a read sent as POST on letThrough is sent and is no write", async () => {
    await open();
    const watch = await watchWrites(page, false, [APP], IGNORE, {
      letThrough: [/\/api\/drafts$/],
    });
    watch.begin();
    await page.locator("#js-save").click();
    await page.waitForTimeout(300);
    assert.deepEqual(watch.end(), []);
    assert.deepEqual(posts, ["POST /api/drafts"]);
    assert.deepEqual(watch.blockedAt(), []);
    await page.close();
  });

  test("blockedAt leaves out the telemetry it aborts", async () => {
    await open();
    const watch = await watchWrites(page, false, [APP], IGNORE);
    await page.locator("#telemetry").click();
    await page.waitForTimeout(300);
    assert.deepEqual(watch.blockedAt(), []);
    await page.close();
  });

  test("letThrough lets POSTs through, never a PUT on the same path", async () => {
    await open();
    const watch = await watchWrites(page, false, [APP], IGNORE, {
      letThrough: [/\/api\/drafts$/],
    });
    watch.begin();
    await page.locator("#js-put").click();
    await page.waitForTimeout(300);
    assert.deepEqual(watch.end(), ["PUT /api/drafts"]);
    assert.deepEqual(posts, []);
    await page.close();
  });

  test("a form sent to another site is a write", async () => {
    await open();
    await page.route("https://forms.other.test/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "thanks" })
    );
    const watch = await watchWrites(page, false, [APP], IGNORE);
    watch.begin();
    await page.getByText("Join the list").click();
    await page.waitForTimeout(300);
    assert.deepEqual(watch.end(), ["POST /submit"]);
    await page.close();
  });

  test("avoid words are found in nested text, values and alt texts", async () => {
    await open();
    const refusal = (args: unknown): Promise<string | null> =>
      targetRefusal(page, "click", args, AVOID, APP, 2_000);
    assert.ok((await refusal({ text: "Delete account" })) !== null);
    assert.ok((await refusal({ css: "input[type=submit]" })) !== null);
    assert.ok((await refusal({ css: "button[aria-describedby]" })) !== null);
    assert.ok(
      (await refusal({ text: "Leave" })) !== null,
      "href /account/logout"
    );
    assert.equal(await refusal({ text: "Deleted items" }), null);
    await page.close();
  });

  test("a target that is not there yet is waited for, then checked", async () => {
    await open();
    await page.evaluate(() =>
      setTimeout(() => {
        const late = document.createElement("button");
        late.textContent = "Delete workspace";
        document.body.append(late);
      }, 800)
    );
    assert.ok(
      (await targetRefusal(
        page,
        "click",
        { button: "Delete workspace" },
        AVOID,
        APP,
        3_000
      )) !== null
    );
    await page.close();
  });

  test("a target that cannot be checked is refused, not let through", async () => {
    await open();
    assert.match(
      (await targetRefusal(
        page,
        "click",
        { button: "Nowhere" },
        AVOID,
        APP,
        300
      )) ?? "",
      /could not be checked/
    );
    await page.close();
  });

  test("press on a target is checked like a click", async () => {
    await open();
    assert.ok(
      (await targetRefusal(
        page,
        "press",
        { text: "Delete account", key: "Enter" },
        AVOID,
        APP,
        2_000
      )) !== null
    );
    await page.close();
  });

  test("a goto path with an avoid word is refused", async () => {
    await open();
    assert.ok(
      (await targetRefusal(
        page,
        "goto",
        "/account/delete",
        AVOID,
        APP,
        300
      )) !== null
    );
    assert.equal(
      await targetRefusal(page, "goto", "/pricing", AVOID, APP, 300),
      null
    );
    await page.close();
  });
});

// An agent step's guard: on the test's whole context, for the pages another CDP client (Hermes)
// drives or opens there too.
describe("writes blocked on a context", () => {
  const LAUNCH = { launchOptions: {}, headless: true, channel: undefined };

  async function appContext(
    browser: Browser
  ): Promise<{ context: BrowserContext; page: Page; posts: string[] }> {
    const context = await browser.newContext();
    const posts: string[] = [];
    await context.route(`${APP}/**`, async (route) => {
      const request = route.request();
      if (request.method() !== "GET") {
        posts.push(`${request.method()} ${new URL(request.url()).pathname}`);
      }
      await route.fulfill({ contentType: "text/html", body: "<p>app</p>" });
    });
    const page = await context.newPage();
    await page.goto(`${APP}/`);
    return { context, page, posts };
  }

  const post = (target: Page, pathname: string): Promise<string> =>
    target.evaluate(
      (url) =>
        fetch(url, { method: "POST", body: "{}" }).then(
          () => "sent",
          () => "failed"
        ),
      `${APP}${pathname}`
    );

  test("a write from the test's page driven over CDP, and from a page opened in its context, never leaves; the guard names them", async () => {
    const { browser, port } = await launchAgentBrowser(chromium, LAUNCH);
    try {
      const { context, posts } = await appContext(browser);
      const guarded = await withWritesBlocked(
        context,
        [APP],
        IGNORE,
        async () => {
          const hermes = await chromium.connectOverCDP(
            `http://127.0.0.1:${port}`
          );
          try {
            const driven = hermes
              .contexts()
              .flatMap((other) => other.pages())
              .find((other) => other.url().startsWith(APP));
            assert.ok(driven, "the test's page, seen from a second CDP client");
            const fromDriven = await post(driven, "/api/drafts");
            // Listening first: the page can open before evaluate() returns.
            const opening = context.waitForEvent("page");
            await driven.evaluate((url) => {
              window.open(url);
            }, `${APP}/second`);
            const opened = await opening;
            await opened.waitForLoadState();
            return [fromDriven, await post(opened, "/api/notes")];
          } finally {
            await hermes.close();
          }
        }
      );
      assert.deepEqual(guarded.value, ["failed", "failed"]);
      assert.deepEqual(guarded.writes, ["POST /api/drafts", "POST /api/notes"]);
      assert.equal(guarded.blockedAt.length, 2);
      assert.deepEqual(posts, []);
    } finally {
      await browser.close();
    }
  });

  test("a write anywhere else (a newsletter widget's API, a beacon) is aborted and named apart; telemetry is not", async () => {
    const browser = await chromium.launch();
    try {
      const { context, page } = await appContext(browser);
      const sentOut: string[] = [];
      await context.route("https://*.other.test/**", async (route) => {
        sentOut.push(route.request().url());
        await route.fulfill({
          status: 204,
          headers: { "access-control-allow-origin": "*" },
        });
      });
      const guarded = await withWritesBlocked(
        context,
        [APP],
        IGNORE,
        async () =>
          page.evaluate(async () => {
            const answers = await Promise.all([
              fetch(
                "https://api.forms.other.test/submissions/v3/submit?portal=1&token=abc",
                { method: "POST", body: "{}" }
              ).then(
                () => "sent",
                () => "failed"
              ),
              fetch("https://stats.other.test/log_event", {
                method: "POST",
                body: "{}",
              }).then(
                () => "sent",
                () => "failed"
              ),
              fetch("https://cdn.other.test/lib.js").then(
                () => "sent",
                () => "failed"
              ),
            ]);
            navigator.sendBeacon("https://widget.other.test/subscribe", "x");
            await new Promise((resolve) => setTimeout(resolve, 300));
            return answers;
          })
      );
      assert.deepEqual(guarded.value, ["failed", "failed", "sent"]);
      assert.deepEqual(guarded.writes, []);
      // Named by origin and path (never the query: it may hold a token).
      assert.deepEqual([...guarded.elsewhere].sort(), [
        "POST https://api.forms.other.test/submissions/v3/submit",
        "POST https://widget.other.test/subscribe",
      ]);
      assert.deepEqual(sentOut, ["https://cdn.other.test/lib.js"]);
    } finally {
      await browser.close();
    }
  });

  test("the guard comes off when the work throws", async () => {
    const browser = await chromium.launch();
    try {
      const { context, page, posts } = await appContext(browser);
      await assert.rejects(
        withWritesBlocked(context, [APP], IGNORE, async () => {
          throw new Error("hermes failed");
        }),
        /hermes failed/
      );
      assert.equal(await post(page, "/api/drafts"), "sent");
      assert.deepEqual(posts, ["POST /api/drafts"]);
    } finally {
      await browser.close();
    }
  });
});

describe("avoid words", () => {
  test("logout and signout in one word are caught", () => {
    assert.ok(refuseByAvoid("Logout", ["logout"]) !== null);
  });

  test("words with letters beyond ASCII match whole words", () => {
    assert.ok(refuseByAvoid("Usuń konto", ["usuń"]) !== null);
    assert.equal(refuseByAvoid("Usuńmy", ["usuń"]), null);
  });
});
