import type { ConsoleMessage, Frame, Page, Response } from "@playwright/test";
import { loadE2eConfig } from "./config";
import { rateLimitPauseMs, TOO_MANY_REQUESTS } from "./rate-limit";
import type {
  IErrorMonitor,
  IMonitorRecord,
  INotify,
  IRateLimitHit,
} from "./types";

const UI_ERROR_BINDING = "__e2eReportUiError";
const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const FIRST_CLIENT_ERROR = 400;
const FIRST_SERVER_ERROR = 500;
const RECORD_TEXT_LIMIT = 200;
// Chromium logs every failed request in the console too: the responses themselves are what counts.
const FAILED_RESOURCE_MESSAGE = /^Failed to load resource\b/;

// Runs in the page before any app script. Error toasts (vue-sonner) disappear after a few seconds,
// so they are reported the moment they appear; shadcn alerts count only in their destructive
// variant, because the same role="alert" is used for plain notices too.
const UI_ERROR_OBSERVER = `(() => {
  const ERROR_TOAST = '[data-sonner-toast][data-type="error"]';
  const ALERT = '[role="alert"]';
  const seen = new WeakSet();
  const report = (text) => {
    try { window.${UI_ERROR_BINDING}(text); } catch (error) {}
  };
  const kindOf = (element) => {
    if (element.matches(ERROR_TOAST)) return "error toast";
    const classes = typeof element.className === "string" ? element.className : "";
    if (element.matches(ALERT) && /\\btext-destructive\\b/.test(classes)) return "error alert";
    return null;
  };
  const inspect = (element) => {
    const kind = kindOf(element);
    if (kind === null || seen.has(element)) return;
    seen.add(element);
    // The message renders a moment after the element itself.
    setTimeout(() => {
      const text = (element.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 200);
      report(kind + ": " + (text || "(no text)"));
    }, 300);
  };
  const scan = (node) => {
    if (!(node instanceof Element)) return;
    inspect(node);
    node.querySelectorAll(ERROR_TOAST + ", " + ALERT).forEach(inspect);
  };
  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === "attributes") {
        if (mutation.target instanceof Element) inspect(mutation.target);
        continue;
      }
      mutation.addedNodes.forEach(scan);
    }
  }).observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-type", "class"],
  });
})();`;

/**
 * Records, for the whole test, what a user would see as an error: API 5xx/401/403, leaving the
 * app (a redirect to the login page) and error toasts or destructive alerts. API 429s are kept
 * apart: they come from the run's own pace (the API rate limit), not from the app. Opt-in
 * (error_monitor): console errors and uncaught exceptions, and every 4xx/5xx of the site's origin.
 */
/** The records left once UI errors seen within windowMs after a blocked request are dropped. */
export function excuseUiRecords(
  records: readonly IMonitorRecord[],
  times: readonly number[],
  windowMs: number
): { kept: IMonitorRecord[]; dropped: number } {
  const kept = records.filter(
    (record) =>
      record.kind !== "ui" ||
      !times.some((time) => record.at >= time && record.at - time <= windowMs)
  );
  return { kept, dropped: records.length - kept.length };
}

/** When the first 429 at or after `since` came (epoch ms), or null. */
export function firstHitSince(
  hits: readonly IRateLimitHit[],
  since: number
): number | null {
  const times = hits.map((hit) => hit.at).filter((at) => at >= since);
  return times.length === 0 ? null : Math.min(...times);
}

// A console message or exception as one short line.
function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, RECORD_TEXT_LIMIT);
}

export class ErrorMonitor implements IErrorMonitor {
  private records: IMonitorRecord[] = [];
  private readonly rateLimited: IRateLimitHit[] = [];
  private readonly ignore: RegExp[];
  private readonly siteErrors: boolean;
  private sessionLostNoticed = false;

  private constructor(
    private readonly page: Page,
    private readonly appOrigin: string,
    private readonly apiOrigin: string,
    private readonly notify: INotify
  ) {
    const settings = loadE2eConfig().error_monitor;
    this.ignore = settings.ignore.map((pattern) => new RegExp(pattern));
    this.siteErrors = settings.site_errors;
  }

  static async attach(
    page: Page,
    appOrigin: string,
    apiOrigin: string,
    notify: INotify
  ): Promise<ErrorMonitor> {
    const monitor = new ErrorMonitor(page, appOrigin, apiOrigin, notify);
    await page.exposeFunction(UI_ERROR_BINDING, (text: unknown) =>
      monitor.record(String(text), "ui")
    );
    await page.addInitScript(UI_ERROR_OBSERVER);
    page.on("response", (response) => monitor.onResponse(response));
    page.on("framenavigated", (frame) => monitor.onNavigation(frame));
    if (loadE2eConfig().error_monitor.console_errors) {
      page.on("console", (message) => monitor.onConsole(message));
      page.on("pageerror", (error) =>
        monitor.record(`page error: ${oneLine(error.message)}`, "console")
      );
    }
    return monitor;
  }

  /** What was recorded so far, minus what error_monitor.ignore in e2e.config.yaml lets through. */
  errors(): readonly string[] {
    return this.records
      .map((record) => record.text)
      .filter((text) => !this.isIgnored(text));
  }

  excuseUiErrorsAfter(times: readonly number[], windowMs: number): number {
    const { kept, dropped } = excuseUiRecords(this.records, times, windowMs);
    this.records = kept;
    return dropped;
  }

  rateLimitHits(): readonly IRateLimitHit[] {
    return [...this.rateLimited];
  }

  clearRateLimitHits(): void {
    this.rateLimited.length = 0;
  }

  private record(text: string, kind: IMonitorRecord["kind"]): void {
    this.records.push({ text, at: Date.now(), kind });
  }

  private isIgnored(text: string): boolean {
    return this.ignore.some((pattern) => pattern.test(text));
  }

  private onConsole(message: ConsoleMessage): void {
    const text = oneLine(message.text());
    if (message.type() !== "error" || FAILED_RESOURCE_MESSAGE.test(text)) {
      return;
    }
    this.record(`console error: ${text}`, "console");
  }

  private onResponse(response: Response): void {
    const fromApi = response.url().startsWith(this.apiOrigin);
    const fromSite =
      this.siteErrors && new URL(response.url()).origin === this.appOrigin;
    if (!fromApi && !fromSite) {
      return;
    }
    const status = response.status();
    const request = `${response.request().method()} ${
      new URL(response.url()).pathname
    }`;
    if (!fromApi) {
      if (status >= FIRST_CLIENT_ERROR && status !== TOO_MANY_REQUESTS) {
        this.record(`${status} ${request}`, "site");
      }
      return;
    }
    if (status === TOO_MANY_REQUESTS) {
      this.rateLimited.push({
        request,
        retryAt: Date.now() + rateLimitPauseMs(response.headers(), 0),
        at: Date.now(),
      });
      return;
    }
    if (
      status >= FIRST_SERVER_ERROR ||
      status === UNAUTHORIZED ||
      status === FORBIDDEN ||
      (fromSite && status >= FIRST_CLIENT_ERROR)
    ) {
      this.record(`${status} ${request}`, "api");
    }
    // The app's own token stopped working: someone logged out of the QA account. Said once a test.
    if (
      status === UNAUTHORIZED &&
      !this.sessionLostNoticed &&
      !this.isIgnored(`${status} ${request}`)
    ) {
      this.sessionLostNoticed = true;
      this.notify(
        "session-lost",
        `${status} ${request}: the API no longer accepts the app's session`
      );
    }
  }

  private onNavigation(frame: Frame): void {
    if (frame !== this.page.mainFrame() || !frame.url().startsWith("http")) {
      return;
    }
    const url = new URL(frame.url());
    if (url.origin !== this.appOrigin) {
      this.record(
        `left the app for ${url.origin}${url.pathname} (a login redirect?)`,
        "page"
      );
    }
  }
}
