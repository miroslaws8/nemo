import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { addressRefusal, guardOrigins, guardPages } from "./site-guard";

// Two local sites: the app (the environment's site) and another one, which counts its hits: a
// navigation the person cannot direct elsewhere never reaches it.

interface ISite {
  origin: string;
  hits: string[];
  server: http.Server;
}

type IHandler = (
  request: http.IncomingMessage,
  response: http.ServerResponse
) => void;

async function startSite(handler: IHandler): Promise<ISite> {
  const hits: string[] = [];
  const server = http.createServer((request, response) => {
    hits.push(`${request.method ?? "GET"} ${request.url ?? "/"}`);
    handler(request, response);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the test server has no port");
  }
  const port = address.port;
  return { origin: `http://127.0.0.1:${port}`, hits, server };
}

function html(response: http.ServerResponse, body: string): void {
  response.writeHead(200, { "content-type": "text/html" });
  response.end(`<!doctype html><html><body>${body}</body></html>`);
}

async function eventually(
  condition: () => boolean,
  what: string
): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("addressRefusal", () => {
  const base = "https://app.test";

  test("an address that leaves the site is refused", () => {
    for (const address of [
      "//evil.test/x",
      "/\\evil.test",
      "https://evil.test/",
      "javascript:alert(1)",
      "pricing",
      "/with space",
    ]) {
      assert.notEqual(addressRefusal(address, base), null, address);
    }
  });

  test("a path on the site is taken", () => {
    assert.equal(addressRefusal("/pricing?x=1", base), null);
    assert.equal(addressRefusal("/", base), null);
  });
});

describe("guardOrigins and guardPages", () => {
  let browser: Browser;
  let app: ISite;
  let other: ISite;

  before(async () => {
    other = await startSite((request, response) => {
      if (request.url === "/pixel.svg") {
        response.writeHead(200, { "content-type": "image/svg+xml" });
        response.end('<svg xmlns="http://www.w3.org/2000/svg"/>');
        return;
      }
      html(response, "<h1>Elsewhere</h1>");
    });
    app = await startSite((request, response) => {
      const routes: Record<string, () => void> = {
        "/links": () =>
          html(
            response,
            `<a id="out" href="${other.origin}/x">Out</a>
             <a id="hop-out" href="/hop-out">Hop out</a>
             <a id="hop-in" href="/hop-in">Hop in</a>
             <a id="tab" target="_blank" href="${other.origin}/tab">A tab</a>
             <button id="window" onclick="window.open('${other.origin}/window')">Open</button>
             <a id="tab-in" target="_blank" href="/landed">A tab here</a>
             <button id="window-in" onclick="window.open('/landed')">Open here</button>
             <form method="post" action="/submit"><button id="send">Send</button></form>`
          ),
        "/hop-out": () => {
          response.writeHead(302, { location: `${other.origin}/landing` });
          response.end();
        },
        "/hop-in": () => {
          response.writeHead(302, {
            location: "/landed",
            "set-cookie": "k=v; Path=/",
          });
          response.end();
        },
        "/landed": () => html(response, "<h1>Landed</h1>"),
        "/submit": () => {
          response.writeHead(303, { location: "/done" });
          response.end();
        },
        "/done": () => html(response, "<h1>Done</h1>"),
        "/with-image": () =>
          html(response, `<img id="pixel" src="${other.origin}/pixel.svg">`),
      };
      const route = routes[new URL(request.url ?? "/", app.origin).pathname];
      if (route === undefined) {
        response.writeHead(404);
        response.end();
        return;
      }
      route();
    });
    browser = await chromium.launch();
  });

  after(async () => {
    await browser.close();
    app.server.close();
    other.server.close();
  });

  interface IGuarded {
    context: BrowserContext;
    page: Page;
    blocked: { url: string; navigation: boolean }[];
    notices: string[];
  }

  async function guarded(): Promise<IGuarded> {
    const context = await browser.newContext({
      serviceWorkers: "block",
      acceptDownloads: false,
    });
    const blocked: { url: string; navigation: boolean }[] = [];
    const notices: string[] = [];
    await guardOrigins(context, [app.origin], (url, navigation) => {
      blocked.push({ url: url.href, navigation });
    });
    const page = await context.newPage();
    guardPages(context, page, (text) => notices.push(text));
    other.hits.length = 0;
    return { context, page, blocked, notices };
  }

  test("a link to another site is blocked before it leaves", async () => {
    const { context, page, blocked } = await guarded();
    await page.goto(`${app.origin}/links`);
    await page.click("#out");
    await eventually(() => blocked.length > 0, "the block");
    assert.deepEqual(blocked, [{ url: `${other.origin}/x`, navigation: true }]);
    assert.equal(other.hits.length, 0);
    assert.equal(page.url(), `${app.origin}/links`);
    await context.close();
  });

  test("an on-site address that redirects off the site never reaches the other site", async () => {
    const { context, page, blocked } = await guarded();
    await page.goto(`${app.origin}/links`);
    await page.click("#hop-out");
    await eventually(() => blocked.length > 0, "the block");
    await page.waitForLoadState();
    assert.equal(other.hits.length, 0);
    assert.equal(new URL(page.url()).origin, app.origin);
    assert.match(
      await page.content(),
      /Blocked: .* is not this environment's site/
    );
    assert.equal(blocked[0].url, `${other.origin}/landing`);
    await context.close();
  });

  test("an on-site redirect lands, keeping the cookie it set", async () => {
    const { context, page } = await guarded();
    await page.goto(`${app.origin}/links`);
    await page.click("#hop-in");
    await page.waitForURL(`${app.origin}/landed`);
    assert.equal(await page.textContent("h1"), "Landed");
    const cookies = await context.cookies(app.origin);
    assert.ok(cookies.some((cookie) => cookie.name === "k"));
    await context.close();
  });

  test("a form answered 303 lands on its next page", async () => {
    const { context, page } = await guarded();
    await page.goto(`${app.origin}/links`);
    await page.click("#send");
    await page.waitForURL(`${app.origin}/done`);
    assert.equal(await page.textContent("h1"), "Done");
    assert.ok(app.hits.includes("POST /submit"));
    await context.close();
  });

  // A tab to another site is blocked before it opens; one on the site is closed. Either way the
  // recording stays on its one page and says why.
  for (const opener of ["#tab", "#window"]) {
    test(`${opener}: a new tab to another site never reaches it`, async () => {
      const { context, page, blocked, notices } = await guarded();
      await page.goto(`${app.origin}/links`);
      await page.click(opener);
      await eventually(
        () => blocked.length > 0 || notices.length > 0,
        "the block"
      );
      await eventually(() => context.pages().length === 1, "one page");
      assert.ok(blocked.every((entry) => entry.navigation));
      assert.equal(other.hits.length, 0);
      assert.equal(page.url(), `${app.origin}/links`);
      await context.close();
    });
  }

  for (const opener of ["#tab-in", "#window-in"]) {
    test(`${opener}: a new tab on the site is closed with a notice`, async () => {
      const { context, page, notices } = await guarded();
      await page.goto(`${app.origin}/links`);
      await page.click(opener);
      await eventually(() => notices.length > 0, "the notice");
      await eventually(() => context.pages().length === 1, "one page");
      assert.match(notices[0], /new tab/);
      assert.equal(page.url(), `${app.origin}/links`);
      await context.close();
    });
  }

  test("the page's own resources from elsewhere load", async () => {
    const { context, page } = await guarded();
    await page.goto(`${app.origin}/with-image`);
    await page.waitForFunction(() => {
      const image = document.querySelector("img");
      return image !== null && image.complete;
    });
    assert.deepEqual(other.hits, ["GET /pixel.svg"]);
    await context.close();
  });
});
