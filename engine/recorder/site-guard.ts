import type { BrowserContext, Page, Route } from "@playwright/test";
import { SITE_PATH } from "./protocol";

// The recorder's browser stays on the environment's own origins (its site and its api_url):
// - a typed address is a path on the site;
// - a navigation (any frame) to another origin is aborted before it leaves, and so is any request
//   that is not http(s). A navigation to the site is fetched here without following redirects,
//   since Playwright's route never sees a redirect's hops: a hop off the site is refused, a hop
//   on it becomes a new navigation the route sees again;
// - the page's own resources (scripts, images, fonts, its fetches) go out unchecked: the person
//   cannot direct them;
// - no new tabs, no dialogs, no downloads, no file choosers: the recording stays on one page.

const WEB_PROTOCOLS = new Set(["http:", "https:"]);

/** Why a typed address is refused, or null when it is a path on the site. */
export function addressRefusal(path: string, baseUrl: string): string | null {
  if (!SITE_PATH.test(path)) {
    return `Refused: type a path on the site, starting with / (e.g. /pricing)`;
  }
  const site = new URL(baseUrl).origin;
  if (new URL(path, site).origin !== site) {
    return `Refused: ${path} is not on ${site}`;
  }
  return null;
}

function blockedPage(origin: string): string {
  const text = `Blocked: ${origin} is not this environment's site`;
  return `<!doctype html><html><head><title>Blocked</title></head><body><p>${text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")}</p></body></html>`;
}

// A redirect on the site, made a navigation of its own (which the route sees again).
function hopPage(next: URL): string {
  const address = JSON.stringify(next.href).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><script>location.replace(${address})</script></head><body></body></html>`;
}

function parsedUrl(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

async function fetchOnSite(
  route: Route,
  allowed: string[],
  onBlocked: (url: URL, navigation: boolean) => void
): Promise<void> {
  const response = await route.fetch({ maxRedirects: 0 });
  const location = response.headers()["location"];
  if (response.status() >= 300 && response.status() < 400 && location) {
    const next = parsedUrl(new URL(location, route.request().url()).href);
    if (
      next === null ||
      !WEB_PROTOCOLS.has(next.protocol) ||
      !allowed.includes(next.origin)
    ) {
      const origin = next === null ? location : next.origin;
      if (next !== null) {
        onBlocked(next, true);
      }
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: blockedPage(origin),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: hopPage(next),
    });
    return;
  }
  await route.fulfill({ response });
}

/**
 * Keeps every page of `context` on the `allowed` origins: navigations elsewhere are aborted (and
 * told to `onBlocked`), redirects are followed only while they stay on them.
 */
export async function guardOrigins(
  context: BrowserContext,
  allowed: string[],
  onBlocked: (url: URL, navigation: boolean) => void
): Promise<void> {
  // A page the guard fulfilled has no address of its own, so Chromium counts it public and
  // refuses its requests to a private or loopback address (a staging site behind a VPN, a local
  // app) unless its origin may reach the local network.
  for (const origin of allowed) {
    await context.grantPermissions(["local-network-access"], { origin });
  }
  await context.route("**/*", async (route) => {
    try {
      const request = route.request();
      const url = parsedUrl(request.url());
      const navigation = request.isNavigationRequest();
      if (url === null || !WEB_PROTOCOLS.has(url.protocol)) {
        if (url !== null) {
          onBlocked(url, navigation);
        }
        await route.abort("blockedbyclient");
        return;
      }
      if (!navigation) {
        await route.fallback();
        return;
      }
      if (!allowed.includes(url.origin)) {
        onBlocked(url, true);
        // "aborted", not "blockedbyclient": the page stays where it is, no error page.
        await route.abort("aborted");
        return;
      }
      await fetchOnSite(route, allowed, onBlocked);
    } catch {
      // The page went away meanwhile (a navigation, a closed tab): the request goes with it.
      await route.abort("aborted").catch(() => {});
    }
  });
}

/**
 * Keeps the recording on `page`: any other page of the context (a target=_blank link,
 * window.open) is closed; dialogs are dismissed; downloads and file choosers are refused. Each is
 * told to `onNotice`.
 */
export function guardPages(
  context: BrowserContext,
  page: Page,
  onNotice: (text: string) => void
): void {
  context.on("page", (opened) => {
    if (opened === page) {
      return;
    }
    onNotice(
      "Not recorded: a new tab (v1 records one page); it was closed. Open its address on this page instead."
    );
    void opened.close().catch(() => {});
  });
  page.on("dialog", (dialog) => {
    onNotice(
      `Not recorded: a browser dialog (${dialog.type()}); it was dismissed.`
    );
    void dialog.dismiss().catch(() => {});
  });
  page.on("download", (download) => {
    onNotice("Not recorded: a download (v1 records no files); it was refused.");
    void download.cancel().catch(() => {});
  });
  page.on("filechooser", () => {
    onNotice(
      "Not recorded: a file upload (v1 records no files); nothing was chosen."
    );
  });
}
