import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import {
  devices,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type ElementHandle,
  type Page,
  type Request,
} from "@playwright/test";
import { watchWrites } from "../ai/author/page-guards";
import { locate } from "../locate";
import type {
  IEnvironment,
  IPicked,
  IPointCss,
  IRecordedStep,
  IRecorderCommand,
  IRecorderInput,
  IRecorderMessage,
  IRecorderOptions,
  ITarget,
  IWriteWatch,
} from "../types";
import { markAt, markFocused, PICK_ATTRIBUTE, pickElement } from "./pick";
import { addressRefusal, guardOrigins, guardPages } from "./site-guard";

// A recording: one Chromium page on the environment's site, its screen sent as JPEG frames, the
// person's input dispatched over CDP, and each action reported as the test step it is. Writes are
// seen on the network (watchWrites), navigation stays on the environment's origins (guardOrigins).
// A field's value is read only when its fill is recorded, and never when it is a password: the
// session logs nothing, and a password's value never leaves the page.

/** The screen of a recording (and of a crystallized test's verification) without a device. */
export const DESKTOP_VIEWPORT = { width: 1440, height: 900 };
const SETTLE_MS = 500;
const SETTLE_CAP_MS = 3_000;
const SETTLE_POLL_MS = 50;
const SCREENCAST_QUALITY = 60;
const HIGHLIGHT_ATTRIBUTE = "data-nemo-highlight";
/** Keys recorded as `press`; the others (arrows, Backspace…) only act on the page. */
export const RECORDED_KEYS: ReadonlySet<string> = new Set([
  "Enter",
  "Tab",
  "Escape",
]);

const PASSWORD_COMMENT = "a password: not recorded";
const FRAME_NOTICE =
  "Not recorded: a frame inside the page (v1 records the page itself).";
const BACKGROUND_NOTICE =
  "Not recorded: a click on the page itself, not on an element.";
const NO_FIELD_NOTICE =
  "Not recorded: typing outside a text field (click the field first).";
const TYPING_FAILED_NOTICE = "Not recorded: the typing could not be sent.";
const FIELD_GONE_NOTICE =
  "Not recorded: the field typed in is gone from the page.";
const SESSION_ENDED_NOTICE = "The session ended: stop and record again.";

// Text typed into one field, recorded as one `fill` once the typing ends.
interface IPendingFill {
  picked: IPicked;
  field: ElementHandle<HTMLElement | SVGElement>;
  // A password at its first character stays one, whatever the field turns into.
  secret: boolean;
}

interface IFieldReading {
  secret: boolean;
  value: string;
}

interface ISessionSettings {
  environment: IEnvironment;
  siteOrigin: string;
  viewport: { width: number; height: number };
  touch: boolean;
  settleMs: number;
  settleCapMs: number;
}

// How a point is clicked: a tap on a touch device, a mouse click elsewhere.
const POINTERS: Record<
  "touch" | "mouse",
  (cdp: CDPSession, point: IPointCss) => Promise<void>
> = {
  touch: async (cdp, point) => {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: point.x, y: point.y }],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  },
  mouse: async (cdp, point) => {
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: point.x,
      y: point.y,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: point.x,
      y: point.y,
      button: "left",
      clickCount: 1,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: point.x,
      y: point.y,
      button: "left",
      clickCount: 1,
    });
  },
};

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const line = text.split("\n")[0].trim();
  return line === "" ? "it failed" : line[0].toLowerCase() + line.slice(1);
}

// The field's value, unless it is a password: then it is not read at all. Flat: it runs in the page.
async function readField(
  field: ElementHandle<HTMLElement | SVGElement>
): Promise<IFieldReading> {
  return field.evaluate((element) => {
    const inputType =
      element instanceof HTMLInputElement ? element.type.toLowerCase() : "";
    const autocomplete = (
      element.getAttribute("autocomplete") ?? ""
    ).toLowerCase();
    if (inputType === "password" || autocomplete.endsWith("-password")) {
      return { secret: true, value: "" };
    }
    if (
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement
    ) {
      return { secret: false, value: element.value };
    }
    return {
      secret: false,
      value:
        element instanceof HTMLElement
          ? element.innerText
          : element.textContent ?? "",
    };
  });
}

async function hasFocus(
  field: ElementHandle<HTMLElement | SVGElement>
): Promise<boolean> {
  return field.evaluate((element) => {
    let active = document.activeElement;
    while (
      active !== null &&
      active.shadowRoot !== null &&
      active.shadowRoot.activeElement !== null
    ) {
      active = active.shadowRoot.activeElement;
    }
    return active === element;
  });
}

async function frameAt(page: Page, point: IPointCss): Promise<boolean> {
  return page.evaluate((at) => {
    const element = document.elementFromPoint(at.x, at.y);
    return (
      element instanceof HTMLIFrameElement ||
      (element !== null && element.tagName === "FRAME")
    );
  }, point);
}

function settingsOf(options: IRecorderOptions): ISessionSettings {
  const { environment } = options;
  const device =
    environment.device === null ? null : devices[environment.device];
  if (device === undefined) {
    throw new Error(`Unknown device "${environment.device}"`);
  }
  return {
    environment,
    siteOrigin: new URL(environment.baseUrl).origin,
    viewport: device === null ? DESKTOP_VIEWPORT : device.viewport,
    touch: device === null ? false : device.hasTouch,
    settleMs: options.settleMs ?? SETTLE_MS,
    settleCapMs: options.settleCapMs ?? SETTLE_CAP_MS,
  };
}

export class RecorderSession {
  private pending: IPendingFill | null = null;
  private queue: Promise<void> = Promise.resolve();
  private closed = false;
  // Until the start page has loaded: a sign-in there means the saved session is not valid.
  private opening = true;
  private loginBlocked = false;
  private readonly inFlight = new Set<Request>();
  private lastActivity = Date.now();

  private constructor(
    private readonly context: BrowserContext,
    private readonly page: Page,
    private readonly cdp: CDPSession,
    private readonly watch: IWriteWatch,
    private readonly settings: ISessionSettings,
    private readonly emit: (message: IRecorderMessage) => void
  ) {}

  /**
   * Opens the environment's site at `startPath`: `ready`, the first `goto` and the page, then
   * frames. When the saved session is missing or no longer signs in: `needs-login`, closed.
   */
  static async open(
    browser: Browser,
    options: IRecorderOptions,
    emit: (message: IRecorderMessage) => void
  ): Promise<RecorderSession> {
    const settings = settingsOf(options);
    const { environment } = settings;
    const refusal = addressRefusal(options.startPath, environment.baseUrl);
    if (refusal !== null) {
      throw new Error(refusal);
    }
    const sessionFile = environment.signsIn
      ? environment.storageStatePath
      : null;
    const hasSession = sessionFile === null || fs.existsSync(sessionFile);
    const device =
      environment.device === null ? null : devices[environment.device];
    const context = await browser.newContext({
      ...(device ?? { viewport: DESKTOP_VIEWPORT }),
      baseURL: environment.baseUrl,
      serviceWorkers: "block",
      acceptDownloads: false,
      ...(sessionFile !== null && hasSession
        ? { storageState: sessionFile }
        : {}),
    });
    let session: RecorderSession | null = null;
    const allowed = [
      settings.siteOrigin,
      ...(environment.apiUrl === null
        ? []
        : [new URL(environment.apiUrl).origin]),
    ];
    // The guard first: Playwright runs the last route first, and the write watch falls back to it.
    await guardOrigins(context, allowed, (url, navigation) => {
      session?.blocked(url, navigation);
    });
    const watch = await watchWrites(
      context,
      true,
      allowed,
      options.ignoreWrites
    );
    const page = await context.newPage();
    guardPages(context, page, (text) => {
      session?.notice(text);
    });
    const cdp = await context.newCDPSession(page);
    session = new RecorderSession(context, page, cdp, watch, settings, emit);
    if (!hasSession) {
      emit({ type: "needs-login" });
      await session.close();
      return session;
    }
    await session.start(options.startPath);
    return session;
  }

  /** Runs a command after the ones before it; `stop` closes the session. */
  handle(command: IRecorderCommand): Promise<void> {
    if (command.type === "stop") {
      return this.close();
    }
    const next = this.queue.then(() => this.run(command));
    this.queue = next;
    return next;
  }

  /** Records the typing in progress, then closes the browser context. */
  close(): Promise<void> {
    const next = this.queue.then(() => this.shutdown());
    this.queue = next;
    return next;
  }

  private async start(startPath: string): Promise<void> {
    const { environment, viewport, touch } = this.settings;
    this.page.on("request", (request) => {
      this.inFlight.add(request);
      this.lastActivity = Date.now();
    });
    const done = (request: Request): void => {
      this.inFlight.delete(request);
      this.lastActivity = Date.now();
    };
    this.page.on("requestfinished", done);
    this.page.on("requestfailed", done);
    this.page.on("crash", () => {
      this.fail("The recorder's page crashed.");
    });
    await this.cdp.send("DOM.enable");
    await this.cdp.send("Overlay.enable");

    await this.page.goto(new URL(startPath, environment.baseUrl).href, {
      waitUntil: "domcontentloaded",
    });
    // A redirect to the sign-in page is a page of its own: read where the start landed once the
    // page has settled. Landing on the sign-in page counts only when the start asked for another.
    await this.settle();
    const sentToSignIn =
      this.onSignInPage() &&
      new URL(startPath, this.settings.siteOrigin).pathname !==
        new URL(this.page.url()).pathname;
    if (environment.signsIn && (this.loginBlocked || sentToSignIn)) {
      this.emit({ type: "needs-login" });
      await this.close();
      return;
    }
    this.opening = false;

    this.emit({ type: "ready", viewport: { ...viewport }, touch });
    this.recordStep({ keyword: "goto", args: startPath }, "", false, []);
    await this.reportPage();
    this.page.on("framenavigated", (frame) => {
      if (frame === this.page.mainFrame()) {
        void this.reportPage();
      }
    });
    this.cdp.on("Page.screencastFrame", (frame) => {
      if (!this.closed) {
        this.emit({ type: "frame", jpeg: frame.data });
      }
      this.cdp
        .send("Page.screencastFrameAck", { sessionId: frame.sessionId })
        .catch(() => {
          // The session is closing.
        });
    });
    await this.cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: SCREENCAST_QUALITY,
      maxWidth: viewport.width,
      maxHeight: viewport.height,
    });
  }

  private async run(command: IRecorderInput): Promise<void> {
    if (this.closed) {
      return;
    }
    try {
      await this.dispatch(command);
    } catch (error: unknown) {
      // Typing never says more than that it failed: its error could quote what was typed.
      this.notice(
        command.type === "text"
          ? TYPING_FAILED_NOTICE
          : `Not recorded: ${firstLine(error)}`
      );
    }
  }

  private async dispatch(command: IRecorderInput): Promise<void> {
    switch (command.type) {
      case "click":
        return this.click(this.pointOf(command));
      case "pick":
        return this.pick(this.pointOf(command));
      case "key":
        return this.key(command.key);
      case "text":
        return this.type(command.text);
      case "wheel":
        return this.wheel(this.pointOf(command), command.dx, command.dy);
      case "goto":
        return this.goto(command.path);
      case "highlight":
        return this.highlight(command.target);
      default: {
        const unknownCommand: never = command;
        // Never the command itself: it may carry typed text.
        throw new Error(`unknown command (${typeof unknownCommand})`);
      }
    }
  }

  private pointOf(at: { x: number; y: number }): IPointCss {
    const { viewport } = this.settings;
    return { x: at.x * viewport.width, y: at.y * viewport.height };
  }

  private async click(point: IPointCss): Promise<void> {
    await this.flush();
    const picked = await this.pickAt(point, "act");
    this.watch.begin();
    await POINTERS[this.settings.touch ? "touch" : "mouse"](this.cdp, point);
    await this.settle();
    const writes = this.watch.end();
    if (picked !== null) {
      this.recordStep(
        { keyword: "click", args: picked.target },
        picked.words,
        picked.fragile,
        writes
      );
    }
  }

  private async pick(point: IPointCss): Promise<void> {
    await this.flush();
    const picked = await this.pickAt(point, "check");
    if (picked === null) {
      return;
    }
    this.emit({
      type: "picked",
      target: { ...picked.target },
      words: picked.words,
      fragile: picked.fragile,
      text: picked.text,
      path: this.currentPath(),
    });
  }

  // The element at a point and its locator; null (with a notice saying why) when there is none.
  private async pickAt(
    point: IPointCss,
    mode: "act" | "check"
  ): Promise<IPicked | null> {
    const marker = await markAt(this.page, point, mode);
    if (marker === null) {
      this.notice(
        (await frameAt(this.page, point)) ? FRAME_NOTICE : BACKGROUND_NOTICE
      );
      return null;
    }
    try {
      return await pickElement(this.page, this.cdp, marker);
    } catch (error: unknown) {
      this.notice(`Not recorded: ${firstLine(error)}`);
      return null;
    }
  }

  private async key(key: string): Promise<void> {
    if (!RECORDED_KEYS.has(key)) {
      await this.page.keyboard.press(key);
      return;
    }
    await this.flush();
    this.watch.begin();
    await this.page.keyboard.press(key);
    await this.settle();
    this.recordStep(
      { keyword: "press", args: key },
      "",
      false,
      this.watch.end()
    );
  }

  private async type(text: string): Promise<void> {
    // A field gone with its page has lost the focus too.
    if (
      this.pending !== null &&
      !(await hasFocus(this.pending.field).catch(() => false))
    ) {
      await this.flush();
    }
    if (this.pending === null) {
      this.pending = await this.typingInto();
      if (this.pending !== null) {
        this.watch.begin();
      }
    }
    await this.cdp.send("Input.insertText", { text });
  }

  // The focused text field, picked at its first character; null (with a notice) when there is none.
  private async typingInto(): Promise<IPendingFill | null> {
    const marker = await markFocused(this.page);
    if (marker === null) {
      this.notice(NO_FIELD_NOTICE);
      return null;
    }
    const field = await this.page.$(`[${PICK_ATTRIBUTE}="${marker}"]`);
    let picked: IPicked;
    try {
      picked = await pickElement(this.page, this.cdp, marker);
    } catch (error: unknown) {
      await field?.dispose();
      this.notice(`Not recorded: ${firstLine(error)}`);
      return null;
    }
    if (field === null || !picked.textField) {
      await field?.dispose();
      this.notice(NO_FIELD_NOTICE);
      return null;
    }
    return { picked, field, secret: picked.secret };
  }

  // Records the typing in progress as one `fill`: the field's value, or none for a password.
  private async flush(): Promise<void> {
    const pending = this.pending;
    if (pending === null) {
      return;
    }
    this.pending = null;
    let reading: IFieldReading = { secret: true, value: "" };
    try {
      if (!pending.secret) {
        reading = await readField(pending.field);
      }
    } catch {
      this.watch.end();
      this.notice(FIELD_GONE_NOTICE);
      return;
    } finally {
      await pending.field.dispose().catch(() => {
        // Gone with its page.
      });
    }
    const { picked } = pending;
    const writes = this.watch.end();
    const step: IRecordedStep = reading.secret
      ? {
          keyword: "fill",
          args: { ...picked.target, value: "" },
          comment: PASSWORD_COMMENT,
        }
      : { keyword: "fill", args: { ...picked.target, value: reading.value } };
    this.emit({
      type: "step",
      step,
      words: picked.words,
      fragile: picked.fragile,
      writes,
      secret: reading.secret,
    });
  }

  private async wheel(
    point: IPointCss,
    deltaX: number,
    deltaY: number
  ): Promise<void> {
    await this.cdp.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: point.x,
      y: point.y,
      deltaX,
      deltaY,
    });
  }

  private async goto(path: string): Promise<void> {
    await this.flush();
    const refusal = addressRefusal(path, this.settings.environment.baseUrl);
    if (refusal !== null) {
      this.notice(refusal);
      return;
    }
    await this.page.goto(
      new URL(path, this.settings.environment.baseUrl).href,
      {
        waitUntil: "domcontentloaded",
      }
    );
    await this.settle();
    this.recordStep({ keyword: "goto", args: path }, "", false, []);
  }

  private async highlight(target: ITarget | null): Promise<void> {
    await this.cdp.send("Overlay.hideHighlight");
    if (target === null) {
      return;
    }
    const located = locate(this.page, target);
    if ((await located.count()) !== 1) {
      return;
    }
    await located.evaluate((element, attribute) => {
      element.setAttribute(attribute, "");
    }, HIGHLIGHT_ATTRIBUTE);
    try {
      const documentNode = await this.cdp.send("DOM.getDocument", {
        depth: 0,
      });
      const found = await this.cdp.send("DOM.querySelector", {
        nodeId: documentNode.root.nodeId,
        selector: `[${HIGHLIGHT_ATTRIBUTE}]`,
      });
      if (found.nodeId !== 0) {
        await this.cdp.send("Overlay.highlightNode", {
          nodeId: found.nodeId,
          highlightConfig: {
            contentColor: { r: 111, g: 168, b: 220, a: 0.45 },
            borderColor: { r: 37, g: 99, b: 235, a: 0.9 },
          },
        });
      }
    } finally {
      await located
        .evaluate((element, attribute) => {
          element.removeAttribute(attribute);
        }, HIGHLIGHT_ATTRIBUTE)
        .catch(() => {
          // Gone meanwhile: so is the attribute.
        });
    }
  }

  // Settled: no request of the page in flight for settleMs (from the action on), or settleCapMs.
  private async settle(): Promise<void> {
    const started = Date.now();
    this.lastActivity = started;
    while (Date.now() - started < this.settings.settleCapMs) {
      if (
        this.inFlight.size === 0 &&
        Date.now() - this.lastActivity >= this.settings.settleMs
      ) {
        return;
      }
      await delay(SETTLE_POLL_MS);
    }
  }

  private recordStep(
    step: IRecordedStep,
    words: string,
    fragile: boolean,
    writes: string[]
  ): void {
    this.emit({ type: "step", step, words, fragile, writes, secret: false });
  }

  private notice(text: string): void {
    if (!this.closed) {
      this.emit({ type: "notice", text });
    }
  }

  private fail(message: string): void {
    if (!this.closed) {
      this.emit({ type: "failed", message });
    }
  }

  private blocked(url: URL, navigation: boolean): void {
    const { loginOrigin } = this.settings.environment;
    if (!navigation) {
      return;
    }
    if (loginOrigin !== null && url.origin === loginOrigin) {
      if (this.opening) {
        this.loginBlocked = true;
      } else {
        this.notice(SESSION_ENDED_NOTICE);
      }
      return;
    }
    this.notice(`Blocked: ${url.origin} is not this environment's site`);
  }

  // On the sign-in page (login.path) of an environment that signs in. Where the app also lands
  // once signed in (login.done, e.g. /dashboard for both), being there says nothing: only a
  // redirect to login_origin does.
  private onSignInPage(): boolean {
    const { environment, siteOrigin } = this.settings;
    if (
      !environment.signsIn ||
      environment.loginPath === environment.loginDone
    ) {
      return false;
    }
    const url = new URL(this.page.url());
    return (
      url.origin === siteOrigin &&
      url.pathname === new URL(environment.loginPath, siteOrigin).pathname
    );
  }

  // A page on the site by its path, anywhere else (its API) by its address.
  private currentPath(): string {
    const url = new URL(this.page.url());
    return url.origin === this.settings.siteOrigin
      ? `${url.pathname}${url.search}${url.hash}`
      : url.href;
  }

  private async reportPage(): Promise<void> {
    await this.page.waitForLoadState("domcontentloaded").catch(() => undefined);
    if (this.closed) {
      return;
    }
    const title = await this.page.title().catch(() => "");
    this.emit({ type: "page", path: this.currentPath(), title });
    if (!this.opening && this.onSignInPage()) {
      this.notice(SESSION_ENDED_NOTICE);
    }
  }

  private async shutdown(): Promise<void> {
    if (this.closed) {
      return;
    }
    await this.flush().catch(() => {
      // The page is gone: so is what was typed.
    });
    this.closed = true;
    await this.cdp.send("Page.stopScreencast").catch(() => undefined);
    await this.watch.stop().catch(() => undefined);
    await this.context
      .unrouteAll({ behavior: "ignoreErrors" })
      .catch(() => undefined);
    await this.context.close().catch(() => undefined);
  }
}
