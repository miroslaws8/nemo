import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Frame, Page } from "@playwright/test";
import { z } from "zod";
import { locate } from "../locate";
import { ARIA_ROLES } from "../schema";
import {
  findsOnlyMarked,
  locatorCandidates,
  PAGE_FACTS_SETTINGS,
  PICK_ATTRIBUTE,
  readElementFacts,
} from "../recorder/pick";
import { RECORDED_KEYS } from "../recorder/session";
import type {
  IAgentCapture,
  ICapturedAction,
  ICaptureOptions,
  ICaptureState,
  IElementFacts,
  ITarget,
} from "../types";

// What the agent does on the test's page, seen from the page's side, not from Hermes's words:
// whatever tool Hermes uses, the page gets the click, the typing and the keys. A listener in the
// page (capture phase) marks the element at the moment of the event and reads its facts with the
// recorder's own reader (readElementFacts); the engine then chooses its locator the recorder's
// way (locatorCandidates, findsOnlyMarked). Navigations come from Playwright. A password field's
// value is never read (the recorder's rule). Scrolls and screenshots are not steps.
// The functions that run in the page stay flat (no named inner functions): tsx would wrap those
// in a `__name` helper the page does not have.

// What a click lands on: the control around the clicked node (the recorder's list).
const CONTROLS =
  "a[href], button, input, select, textarea, summary, [role=button], [role=link], [role=menuitem], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=option], [contenteditable=true]";
// The landmarks a clicked element is placed in, by their elements or roles.
const LANDMARKS =
  "header, nav, footer, main, aside, [role=banner], [role=navigation], [role=contentinfo], [role=main], [role=complementary], [role=dialog], [role=region], [role=search]";
// Typing in a field is one `fill` once it has paused this long (or a key, a click, a page change).
const TYPING_PAUSE_MS = 700;
const FLUSH_WAIT_MS = 200;
// How long reading a marked element may take: one the page dropped meanwhile is gone.
const PICK_TIMEOUT_MS = 1_000;

const pageFactsSchema = z.object({
  testid: z.string().nullable(),
  label: z.string().nullable(),
  placeholder: z.string().nullable(),
  text: z.string().nullable(),
  css: z.string(),
  tag: z.string(),
  secret: z.boolean(),
  textField: z.boolean(),
});

const element = {
  marker: z.string().min(1).max(100),
  facts: pageFactsSchema,
  role: z.string().nullable(),
  name: z.string().nullable(),
  // The landmark it is in (banner, navigation, dialog…): a link both header and footer have is
  // told apart by it.
  scope: z.string().nullable().default(null),
  at: z.number(),
  url: z.string(),
};

// What the page reports: checked, as anything else from outside.
const capturedSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("click"),
    ...element,
    note: z.string().max(500).nullable().default(null),
  }),
  z.object({ kind: z.literal("fill"), ...element, value: z.string() }),
  z.object({
    kind: z.literal("press"),
    key: z.string(),
    at: z.number(),
    url: z.string(),
  }),
  z.object({
    kind: z.literal("goto"),
    url: z.string(),
    note: z.string().max(500),
    at: z.number(),
  }),
  z.object({
    kind: z.literal("skip"),
    note: z.string().max(500),
    at: z.number(),
    url: z.string(),
  }),
]);

/** Installs the capture in the page, once per document. Runs in the page. */
export const installCapture = (
  options: ICaptureOptions,
  readFacts: ICaptureState["readFacts"],
  handle: ICaptureState["handle"]
): void => {
  if (Reflect.get(window, options.stateKey) !== undefined) {
    return;
  }
  const state: ICaptureState = {
    options,
    readFacts,
    handle,
    pending: null,
    timer: null,
    listeners: [],
  };
  Reflect.set(window, options.stateKey, state);
  for (const type of ["click", "input", "keydown", "pagehide"]) {
    state.listeners.push([
      type,
      function (event: Event): void {
        state.handle(event, state);
      },
    ]);
  }
  for (const [type, listener] of state.listeners) {
    window.addEventListener(type, listener, true);
  }
};

/** Takes the capture's listeners off the page. Runs in the page. */
export const removeCapture = (stateKey: string): void => {
  const state: unknown = Reflect.get(window, stateKey);
  if (typeof state !== "object" || state === null) {
    return;
  }
  const listeners: unknown = Reflect.get(state, "listeners");
  if (Array.isArray(listeners)) {
    for (const entry of listeners) {
      if (
        Array.isArray(entry) &&
        typeof entry[0] === "string" &&
        typeof entry[1] === "function"
      ) {
        window.removeEventListener(entry[0], entry[1], true);
      }
    }
  }
  Reflect.deleteProperty(window, stateKey);
};

/**
 * One event in the page: a click (the control it lands on), typing (one `fill` per field, once
 * it pauses), a recorded key. Each element is marked and its facts read at that moment, before
 * the page reacts. Runs in the page.
 */
export const handleCaptureEvent = (
  event: Event | { type: "flush" },
  state: ICaptureState
): void => {
  const send: unknown = Reflect.get(window, state.options.binding);
  if (typeof send !== "function") {
    return;
  }
  const recordedKey =
    event instanceof KeyboardEvent &&
    event.type === "keydown" &&
    state.options.keys.includes(event.key);
  const pending = state.pending;
  const typingElsewhere =
    event instanceof Event &&
    event.type === "input" &&
    pending !== null &&
    event.composedPath()[0] !== pending;
  if (
    pending !== null &&
    (event.type === "flush" ||
      event.type === "pagehide" ||
      event.type === "click" ||
      recordedKey ||
      typingElsewhere)
  ) {
    state.pending = null;
    if (state.timer !== null) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    const marker = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    pending.setAttribute(state.options.attribute, marker);
    const facts = state.readFacts(pending, state.options.facts);
    let value = "";
    // A password's value is never read.
    if (!facts.secret) {
      if (
        pending instanceof HTMLInputElement ||
        pending instanceof HTMLTextAreaElement
      ) {
        value = pending.value;
      } else if (pending instanceof HTMLElement) {
        value = pending.innerText;
      }
    }
    send({
      kind: "fill",
      marker,
      facts,
      role: null,
      name: null,
      value,
      at: Date.now(),
      url: location.href,
    });
  }
  if (!(event instanceof Event)) {
    return;
  }
  if (recordedKey && event instanceof KeyboardEvent) {
    send({ kind: "press", key: event.key, at: Date.now(), url: location.href });
    return;
  }
  const origin = event.composedPath()[0];
  if (!(origin instanceof Element)) {
    return;
  }
  if (event.type === "input") {
    const inputType =
      origin instanceof HTMLInputElement ? origin.type.toLowerCase() : "";
    const textField =
      (origin instanceof HTMLInputElement &&
        !state.options.facts.nonTextInputTypes.includes(inputType)) ||
      origin instanceof HTMLTextAreaElement ||
      (origin instanceof HTMLElement && origin.isContentEditable);
    if (!textField) {
      return;
    }
    state.pending = origin;
    if (state.timer !== null) {
      clearTimeout(state.timer);
    }
    state.timer = setTimeout(function (): void {
      state.handle({ type: "flush" }, state);
    }, state.options.typingMs);
    return;
  }
  if (event.type !== "click") {
    return;
  }
  // A click on a label clicks its control too: that second click is the one recorded.
  const label = origin.closest("label");
  if (
    label !== null &&
    label.control !== null &&
    label.control !== origin &&
    !label.control.contains(origin)
  ) {
    return;
  }
  const control = origin.closest(state.options.controls);
  let picked = control ?? origin;
  if (picked === document.body || picked === document.documentElement) {
    return;
  }
  // A click no person made (a script's: Hermes may click an element by code) on an element a
  // person could not click now (covered, hidden, out of reach even scrolled into view): a test
  // that replays it would time out. A person would click the same link where it can be reached
  // (the open menu's, not the footer's under it); with none, the test goes to its page; another
  // control is left out. Each is said. The page's scroll is put back after each look.
  let note: string | null = null;
  if (!event.isTrusted) {
    const href = picked.localName === "a" ? picked.getAttribute("href") : null;
    const ownText =
      picked instanceof HTMLElement
        ? picked.innerText.replace(/\s+/g, " ").trim()
        : "";
    const ownName =
      (picked.getAttribute("aria-label") ?? "").trim() || ownText.slice(0, 60);
    const explicitRole = (picked.getAttribute("role") ?? "")
      .trim()
      .split(/\s+/)[0];
    let what = picked.localName;
    if (href !== null) {
      what = "link";
    } else if (explicitRole !== undefined && explicitRole !== "") {
      what = explicitRole;
    } else if (
      picked.localName === "button" ||
      (picked instanceof HTMLInputElement &&
        ["button", "submit", "reset", "image"].includes(picked.type))
    ) {
      what = "button";
    }
    const clicked = `the agent clicked the ${what}${
      ownName === "" ? "" : ` "${ownName}"`
    } by script where no one could (covered or out of reach)`;
    const candidates: Element[] = [picked];
    if (href !== null) {
      const sameName: Element[] = [];
      const others: Element[] = [];
      for (const link of Array.from(document.querySelectorAll("a[href]"))) {
        if (link === picked || link.getAttribute("href") !== href) {
          continue;
        }
        const linkText =
          link instanceof HTMLElement
            ? link.innerText.replace(/\s+/g, " ").trim()
            : "";
        (linkText === ownText ? sameName : others).push(link);
      }
      candidates.push(...sameName, ...others);
    }
    let reachable: Element | null = null;
    for (const candidate of candidates) {
      // As the page is now, then scrolled into view (and put back).
      for (const scrolling of [false, true]) {
        const pageX = window.scrollX;
        const pageY = window.scrollY;
        const scrolled: [Element, number, number][] = [];
        if (scrolling) {
          for (
            let ancestor = candidate.parentElement;
            ancestor !== null;
            ancestor = ancestor.parentElement
          ) {
            scrolled.push([ancestor, ancestor.scrollLeft, ancestor.scrollTop]);
          }
          candidate.scrollIntoView({
            block: "center",
            inline: "center",
            behavior: "instant",
          });
        }
        const box = candidate.getBoundingClientRect();
        const centerX = box.left + box.width / 2;
        const centerY = box.top + box.height / 2;
        let hit = false;
        if (
          box.width > 0 &&
          box.height > 0 &&
          centerX >= 0 &&
          centerY >= 0 &&
          centerX < window.innerWidth &&
          centerY < window.innerHeight
        ) {
          const top = document.elementFromPoint(centerX, centerY);
          hit = top !== null && (top === candidate || candidate.contains(top));
        }
        if (scrolling) {
          for (const [ancestor, left, scrollTop] of scrolled) {
            ancestor.scrollLeft = left;
            ancestor.scrollTop = scrollTop;
          }
          window.scrollTo({ left: pageX, top: pageY, behavior: "instant" });
        }
        if (hit) {
          reachable = candidate;
          break;
        }
      }
      if (reachable !== null) {
        break;
      }
    }
    if (reachable === null) {
      if (href !== null) {
        send({
          kind: "goto",
          url:
            picked instanceof HTMLAnchorElement
              ? picked.href
              : new URL(href, location.href).href,
          note: `${clicked}: the test goes to its page`,
          at: Date.now(),
        });
      } else {
        send({
          kind: "skip",
          note: `left out: ${clicked}`,
          at: Date.now(),
          url: location.href,
        });
      }
      return;
    }
    if (reachable !== picked) {
      picked = reachable;
      note = `${clicked}: the test clicks the same link where a person can`;
    }
  }
  const marker = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  picked.setAttribute(state.options.attribute, marker);
  const facts = state.readFacts(picked, state.options.facts);
  // Its role and name as they are now (the page may relabel it once clicked): the explicit
  // role, else the element's own; the aria-label, else its text on one line.
  const tag = picked.localName;
  let role: string | null =
    (picked.getAttribute("role") ?? "").trim().split(/\s+/)[0] || null;
  if (role === null) {
    if (tag === "a" && picked.hasAttribute("href")) {
      role = "link";
    } else if (tag === "button" || tag === "summary") {
      role = "button";
    } else if (picked instanceof HTMLInputElement) {
      const type = picked.type.toLowerCase();
      if (["button", "submit", "reset", "image"].includes(type)) {
        role = "button";
      } else if (type === "checkbox" || type === "radio") {
        role = type;
      }
    }
  }
  const ariaLabel = (picked.getAttribute("aria-label") ?? "").trim();
  const ownText =
    picked instanceof HTMLElement
      ? picked.innerText.replace(/\s+/g, " ").trim()
      : "";
  let name: string | null = null;
  if (ariaLabel !== "") {
    name = ariaLabel;
  } else if (
    ownText !== "" &&
    ownText.length <= state.options.facts.textMaxLength
  ) {
    name = ownText;
  }
  // The landmark around it: its explicit role, else its element's.
  const landmark =
    picked.parentElement === null
      ? null
      : picked.parentElement.closest(state.options.landmarks);
  let scope: string | null = null;
  if (landmark !== null) {
    const landmarkRoles: Record<string, string> = {
      header: "banner",
      nav: "navigation",
      footer: "contentinfo",
      main: "main",
      aside: "complementary",
    };
    scope =
      (landmark.getAttribute("role") ?? "").trim().split(/\s+/)[0] ||
      (landmarkRoles[landmark.localName] ?? null);
  }
  send({
    kind: "click",
    marker,
    facts,
    role,
    name: name === null ? null : name.slice(0, 200),
    scope,
    note,
    at: Date.now(),
    url: location.href,
  });
};

/** The script that installs the capture: the three page functions, inlined. */
export function captureScript(options: ICaptureOptions): string {
  return `(${installCapture.toString()})(${JSON.stringify(
    options
  )}, ${readElementFacts.toString()}, ${handleCaptureEvent.toString()});`;
}

/**
 * Each role, button or text candidate within the element's landmark (`in`) first, then as it is:
 * one the page has twice (header and footer) is still found once, whether the element is still
 * there to check or gone with the page it left.
 */
export function scopedCandidates(
  candidates: ITarget[],
  scope: string | null
): ITarget[] {
  const landmark = ARIA_ROLES.find((role) => role === scope);
  if (landmark === undefined) {
    return candidates;
  }
  return candidates.flatMap((candidate) =>
    candidate.role !== undefined ||
    candidate.button !== undefined ||
    candidate.text !== undefined
      ? [{ ...candidate, in: landmark }, candidate]
      : [candidate]
  );
}

function markerSelector(marker: string): string {
  return `[${PICK_ATTRIBUTE}="${marker}"]`;
}

/**
 * The locator of an element the page reported, by the recorder's rules: the first candidate that
 * finds exactly it (and no other) while it is still there. One the page has changed since (a
 * button relabelled once clicked, a page gone) keeps the most robust candidate unchecked; the
 * verification run tells. CSS is the last resort, flagged fragile.
 */
export async function chooseCaptured(
  page: Page,
  marker: string,
  facts: IElementFacts,
  scope: string | null = null
): Promise<{ target: ITarget; fragile: boolean }> {
  const candidates = scopedCandidates(locatorCandidates(facts), scope);
  const robust = candidates.filter((candidate) => candidate.css === undefined);
  const css = candidates[candidates.length - 1] ?? { css: facts.css };
  const present = await page
    .locator(markerSelector(marker))
    .count()
    .catch(() => 0);
  // Gone (the click navigated): its most robust locator as the page showed it.
  const unchecked = (): { target: ITarget; fragile: boolean } => {
    const [first] = robust;
    return first === undefined
      ? { target: css, fragile: true }
      : { target: first, fragile: false };
  };
  if (present !== 1) {
    return unchecked();
  }
  try {
    // Changed since the event: relabelled (a button renamed once clicked), or hidden from the
    // accessibility tree (a modal dialog it opened hides the rest of the page). A role or text
    // candidate found nowhere now is then the element as it was, not a wrong guess.
    const now = await page
      .locator(markerSelector(marker))
      .evaluate(
        (marked, maxLength) => {
          const ariaLabel = (marked.getAttribute("aria-label") ?? "").trim();
          const text =
            marked instanceof HTMLElement
              ? marked.innerText.replace(/\s+/g, " ").trim()
              : "";
          return {
            name:
              ariaLabel !== ""
                ? ariaLabel
                : text !== "" && text.length <= maxLength
                ? text
                : null,
            hidden: marked.closest("[aria-hidden=true], [inert]") !== null,
          };
        },
        PAGE_FACTS_SETTINGS.textMaxLength,
        { timeout: PICK_TIMEOUT_MS }
      )
      .catch(() => ({ name: facts.name, hidden: false }));
    const changed = now.hidden || now.name !== facts.name;
    for (const candidate of robust) {
      if (await findsOnlyMarked(page, marker, candidate)) {
        return { target: candidate, fragile: false };
      }
      const count = await locate(page, candidate)
        .count()
        .catch(() => -1);
      if (changed && count === 0) {
        return { target: candidate, fragile: false };
      }
    }
    const stillThere = await page
      .locator(markerSelector(marker))
      .count()
      .catch(() => 0);
    return stillThere === 1 ? { target: css, fragile: true } : unchecked();
  } finally {
    await page
      .locator(markerSelector(marker))
      .evaluateAll((elements, attribute) => {
        for (const marked of elements) {
          marked.removeAttribute(attribute);
        }
      }, PICK_ATTRIBUTE)
      .catch(() => {
        // The page went away: so did the marker.
      });
  }
}

/**
 * Starts recording what happens on `page` (the agent step's): a binding of its own, the script on
 * every document of its context and on the page now, and its main frame's navigations.
 */
export async function startCapture(page: Page): Promise<IAgentCapture> {
  const context = page.context();
  const id = randomUUID().replace(/-/g, "");
  const options: ICaptureOptions = {
    binding: `__nemoCapture_${id}`,
    stateKey: `__nemoCaptureState_${id}`,
    attribute: PICK_ATTRIBUTE,
    controls: CONTROLS,
    landmarks: LANDMARKS,
    keys: [...RECORDED_KEYS],
    typingMs: TYPING_PAUSE_MS,
    facts: PAGE_FACTS_SETTINGS,
  };
  const actions: ICapturedAction[] = [];
  let stopped = false;
  let queue: Promise<void> = Promise.resolve();

  const take = async (payload: unknown): Promise<void> => {
    const parsed = capturedSchema.safeParse(payload);
    if (!parsed.success) {
      return;
    }
    const event = parsed.data;
    if (
      event.kind === "press" ||
      event.kind === "goto" ||
      event.kind === "skip"
    ) {
      actions.push(event);
      return;
    }
    const chosen = await chooseCaptured(
      page,
      event.marker,
      { ...event.facts, role: event.role, name: event.name },
      event.scope
    );
    actions.push(
      event.kind === "click"
        ? {
            kind: "click",
            ...chosen,
            at: event.at,
            url: event.url,
            ...(event.note === null ? {} : { note: event.note }),
          }
        : {
            kind: "fill",
            target: chosen.target,
            value: event.facts.secret ? "" : event.value,
            secret: event.facts.secret,
            at: event.at,
            url: event.url,
          }
    );
  };
  const binding = await context.exposeBinding(
    options.binding,
    (source: { page: Page }, payload: unknown) => {
      // Only the test's page: a tab the agent opened is not the test's.
      if (stopped || source.page !== page) {
        return;
      }
      queue = queue.then(() => take(payload)).catch(() => undefined);
    }
  );
  const script = captureScript(options);
  const initScript = await context.addInitScript({ content: script });
  const navigated = (frame: Frame): void => {
    if (!stopped && frame === page.mainFrame()) {
      actions.push({ kind: "navigate", url: frame.url(), at: Date.now() });
    }
  };
  page.on("framenavigated", navigated);
  await page.evaluate(script).catch(() => undefined);

  return {
    stop: async () => {
      // Typing still pending is one more fill: flushed while the binding still answers.
      await page
        .evaluate((stateKey) => {
          const state: unknown = Reflect.get(window, stateKey);
          if (typeof state === "object" && state !== null) {
            const handle: unknown = Reflect.get(state, "handle");
            if (typeof handle === "function") {
              handle({ type: "flush" }, state);
            }
          }
        }, options.stateKey)
        .catch(() => undefined);
      // Its report reaches the binding a moment later.
      await delay(FLUSH_WAIT_MS);
      stopped = true;
      page.off("framenavigated", navigated);
      await queue;
      await page
        .evaluate(removeCapture, options.stateKey)
        .catch(() => undefined);
      await initScript.dispose().catch(() => undefined);
      await binding.dispose().catch(() => undefined);
      return [...actions].sort((first, second) => first.at - second.at);
    },
  };
}
