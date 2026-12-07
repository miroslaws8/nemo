import {
  chromium,
  type APIRequestContext,
  type Browser,
} from "@playwright/test";
import type { ICheckSite, IFoundLink, IOffSitePage } from "../types";
import { pagesToCheck } from "./discovery";

// The browser part of discovery: opens the start page in Chromium on a desktop screen, reads its
// links and asks each chosen page (HEAD) where it ends up, so a page that redirects to another
// origin is noted instead of checked. Which pages, in which order: engine/check/discovery.ts.

const DESKTOP_VIEWPORT = { width: 1440, height: 900 };
const START_TIMEOUT_MS = 60_000;
// Links a script adds after the first paint: waited for this long at most.
const SETTLE_TIMEOUT_MS = 5_000;
const HEAD_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 10;
const MISSING_BROWSER = /Executable doesn't exist|browserType\.launch/;

/** The start page cannot be checked: bad input for the person to fix (exit 2). */
export class StartPageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StartPageError";
  }
}

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0] ?? text;
}

// Where a page of the site ends up after its redirects; null when it cannot be asked (the run
// will show what happens there).
async function finalOrigin(
  request: APIRequestContext,
  url: string
): Promise<string | null> {
  try {
    const response = await request.fetch(url, {
      method: "HEAD",
      maxRedirects: MAX_REDIRECTS,
      timeout: HEAD_TIMEOUT_MS,
    });
    return new URL(response.url()).origin;
  } catch {
    return null;
  }
}

/** Finds the pages to check from `startUrl`: at most `limit`, the start page first. */
export async function discoverSite(
  startUrl: string,
  limit: number
): Promise<ICheckSite> {
  let browser: Browser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    const message = messageOf(error);
    throw new StartPageError(
      MISSING_BROWSER.test(message)
        ? "Chromium is not installed: run `npx nemo-qa install-browsers` first"
        : `Chromium does not start: ${message}`
    );
  }
  try {
    const context = await browser.newContext({ viewport: DESKTOP_VIEWPORT });
    const page = await context.newPage();
    try {
      await page.goto(startUrl, {
        waitUntil: "domcontentloaded",
        timeout: START_TIMEOUT_MS,
      });
    } catch (error) {
      throw new StartPageError(
        `${startUrl} does not load: ${messageOf(error)}`
      );
    }
    await page
      .waitForLoadState("networkidle", { timeout: SETTLE_TIMEOUT_MS })
      .catch(() => undefined);
    const landed = new URL(page.url());
    const links: IFoundLink[] = await page.$$eval("a[href]", (anchors) =>
      anchors.map((anchor) => ({
        href:
          anchor instanceof HTMLAnchorElement
            ? anchor.href
            : anchor.getAttribute("href") ?? "",
        inNavigation:
          anchor.closest("nav, header, footer, [role=navigation]") !== null,
      }))
    );
    const [first, ...rest] = pagesToCheck(landed.href, links, limit);
    const pages = first === undefined ? [landed.pathname] : [first];
    const offSite: IOffSitePage[] = [];
    for (const pathname of rest) {
      const target = await finalOrigin(
        context.request,
        `${landed.origin}${pathname}`
      );
      if (target === null || target === landed.origin) {
        pages.push(pathname);
      } else {
        offSite.push({ path: pathname, target });
      }
    }
    return { baseUrl: landed.origin, pages, offSite };
  } finally {
    await browser.close();
  }
}
