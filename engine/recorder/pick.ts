import { randomUUID } from "node:crypto";
import type { CDPSession, Page } from "@playwright/test";
import { locate } from "../locate";
import { ARIA_ROLES } from "../schema";
import { targetWords } from "../target-words";
import type {
  IElementFacts,
  IPageFacts,
  IPageFactsSettings,
  IPicked,
  IPointCss,
  ITarget,
} from "../types";

// The recorder's element picker: mark the element at a point (or the focused one), learn what it
// is, and choose the most robust locator that matches exactly that element and no other.
// Functions run in the page stay flat (no named inner functions): tsx would wrap those in a
// `__name` helper the page does not have.

/** Set on the picked element while its locator is chosen; removed afterwards. */
export const PICK_ATTRIBUTE = "data-nemo-pick";

// What a click lands on: the control around the clicked node, if there is one.
const CONTROLS =
  "a[href], button, input, select, textarea, summary, [role=button], [role=link], [role=menuitem], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=option], [contenteditable=true]";

const TEXT_MAX_LENGTH = 60;
// A candidate's element is read once it is known to be there; a page that changes meanwhile
// fails that candidate, never the pick.
const IDENTITY_TIMEOUT_MS = 1_000;

// Input types one does not type into.
const NON_TEXT_INPUT_TYPES = [
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
];

interface IMarkRequest {
  point: IPointCss;
  mode: "act" | "check";
  controls: string;
  attribute: string;
  marker: string;
}

interface IAccessibleFacts {
  role: string | null;
  name: string | null;
}

function markerSelector(marker: string): string {
  return `[${PICK_ATTRIBUTE}="${marker}"]`;
}

/** The locators worth trying for an element, most robust first; css is always last. */
export function locatorCandidates(facts: IElementFacts): ITarget[] {
  const candidates: ITarget[] = [];
  if (facts.testid !== null) {
    candidates.push({ testid: facts.testid });
  }
  // An unlabelled field's accessible name is its placeholder: said as the placeholder.
  const nameIsPlaceholder =
    facts.label === null && facts.name === facts.placeholder;
  if (facts.role !== null && facts.name !== null && !nameIsPlaceholder) {
    const role = ARIA_ROLES.find((candidate) => candidate === facts.role);
    if (role === "button") {
      candidates.push({ button: facts.name });
    } else if (role !== undefined) {
      candidates.push({ role, name: facts.name });
    }
  }
  if (facts.label !== null) {
    candidates.push({ label: facts.label });
  }
  if (facts.placeholder !== null) {
    candidates.push({ placeholder: facts.placeholder });
  }
  if (facts.text !== null) {
    candidates.push({ text: facts.text });
  }
  candidates.push({ css: facts.css });
  return candidates;
}

/**
 * Marks the element at a point: the node there (inside open shadow roots too), resolved to the
 * control it belongs to (a label → its field). Null when nothing is there, or it is a frame.
 */
export async function markAt(
  page: Page,
  point: IPointCss,
  mode: "act" | "check"
): Promise<string | null> {
  const request: IMarkRequest = {
    point,
    mode,
    controls: CONTROLS,
    attribute: PICK_ATTRIBUTE,
    marker: randomUUID(),
  };
  const marked = await page.evaluate((markRequest) => {
    for (const stale of Array.from(
      document.querySelectorAll(`[${markRequest.attribute}]`)
    )) {
      stale.removeAttribute(markRequest.attribute);
    }
    let element = document.elementFromPoint(
      markRequest.point.x,
      markRequest.point.y
    );
    while (element !== null && element.shadowRoot !== null) {
      const inner = element.shadowRoot.elementFromPoint(
        markRequest.point.x,
        markRequest.point.y
      );
      if (inner === null || inner === element) {
        break;
      }
      element = inner;
    }
    if (
      element === null ||
      element === document.body ||
      element === document.documentElement ||
      element instanceof HTMLIFrameElement ||
      element.tagName === "FRAME"
    ) {
      return false;
    }
    const label = element.closest("label");
    if (label !== null && label.control !== null) {
      element = label.control;
    }
    // Both modes take the control the node belongs to; outside one, the node itself (a check
    // on a heading keeps the heading).
    const control = element.closest(markRequest.controls);
    const picked = control ?? element;
    picked.setAttribute(markRequest.attribute, markRequest.marker);
    return true;
  }, request);
  return marked ? request.marker : null;
}

/** Marks the focused element (inside open shadow roots too); null when nothing has focus. */
export async function markFocused(page: Page): Promise<string | null> {
  const marker = randomUUID();
  const marked = await page.evaluate(
    ({ attribute, markerId }) => {
      for (const stale of Array.from(
        document.querySelectorAll(`[${attribute}]`)
      )) {
        stale.removeAttribute(attribute);
      }
      let active = document.activeElement;
      while (
        active !== null &&
        active.shadowRoot !== null &&
        active.shadowRoot.activeElement !== null
      ) {
        active = active.shadowRoot.activeElement;
      }
      if (
        active === null ||
        active === document.body ||
        active === document.documentElement ||
        active instanceof HTMLIFrameElement ||
        active.tagName === "FRAME"
      ) {
        return false;
      }
      active.setAttribute(attribute, markerId);
      return true;
    },
    { attribute: PICK_ATTRIBUTE, markerId: marker }
  );
  return marked ? marker : null;
}

/** The settings the recorder reads an element's page-side facts with. */
export const PAGE_FACTS_SETTINGS: IPageFactsSettings = {
  textMaxLength: TEXT_MAX_LENGTH,
  nonTextInputTypes: NON_TEXT_INPUT_TYPES,
};

/**
 * An element's facts as the page knows them (all but role and name, which CDP computes). It runs
 * in the page: flat, no named inner functions; the agent step's capture (engine/crystallize/)
 * inlines its source.
 */
export const readElementFacts = (
  element: Element,
  settings: IPageFactsSettings
): IPageFacts => {
  const tag = element.localName;
  const placeholderValue = (element.getAttribute("placeholder") ?? "").trim();
  const testidValue = element.getAttribute("data-testid") ?? "";

  let label: string | null = null;
  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    const labelElement =
      element.labels === null ? undefined : element.labels[0];
    const labelText =
      labelElement === undefined ? "" : labelElement.innerText.trim();
    const ariaLabel = (element.getAttribute("aria-label") ?? "").trim();
    if (labelText !== "") {
      label = labelText;
    } else if (ariaLabel !== "") {
      label = ariaLabel;
    }
  }

  const ownText =
    element instanceof HTMLElement
      ? element.innerText.trim()
      : (element.textContent ?? "").trim();
  const text =
    ownText !== "" &&
    !ownText.includes("\n") &&
    ownText.length <= settings.textMaxLength
      ? ownText
      : null;

  // `#id` when it is unique, else a tag:nth-of-type path up to the nearest unique id.
  const root = element.getRootNode();
  const scope =
    root instanceof Document || root instanceof ShadowRoot ? root : document;
  const steps: string[] = [];
  let current: Element | null = element;
  while (current !== null) {
    if (
      current.id !== "" &&
      scope.querySelectorAll(`#${CSS.escape(current.id)}`).length === 1
    ) {
      steps.unshift(`#${CSS.escape(current.id)}`);
      break;
    }
    if (current === document.body) {
      steps.unshift("body");
      break;
    }
    const parent: Element | null = current.parentElement;
    if (parent === null) {
      steps.unshift(current.localName);
      break;
    }
    let position = 1;
    for (
      let sibling = current.previousElementSibling;
      sibling !== null;
      sibling = sibling.previousElementSibling
    ) {
      if (sibling.localName === current.localName) {
        position += 1;
      }
    }
    steps.unshift(`${current.localName}:nth-of-type(${position})`);
    current = parent;
  }

  const inputType =
    element instanceof HTMLInputElement ? element.type.toLowerCase() : "";
  const autocomplete = (
    element.getAttribute("autocomplete") ?? ""
  ).toLowerCase();
  const textField =
    (element instanceof HTMLInputElement &&
      !settings.nonTextInputTypes.includes(inputType)) ||
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable);

  return {
    testid: testidValue === "" ? null : testidValue,
    label,
    placeholder: placeholderValue === "" ? null : placeholderValue,
    text,
    css: steps.join(" > "),
    tag,
    secret: inputType === "password" || autocomplete.endsWith("-password"),
    textField,
  };
};

async function pageFactsOf(page: Page, marker: string): Promise<IPageFacts> {
  return page
    .locator(markerSelector(marker))
    .evaluate(readElementFacts, PAGE_FACTS_SETTINGS);
}

function axString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

// Role and accessible name as Chromium computes them. A node CDP cannot reach (inside a shadow
// root) or that the tree ignores has neither.
async function accessibleFactsOf(
  cdp: CDPSession,
  marker: string
): Promise<IAccessibleFacts> {
  const none: IAccessibleFacts = { role: null, name: null };
  const documentNode = await cdp.send("DOM.getDocument", { depth: 0 });
  const found = await cdp.send("DOM.querySelector", {
    nodeId: documentNode.root.nodeId,
    selector: markerSelector(marker),
  });
  if (found.nodeId === 0) {
    return none;
  }
  const tree = await cdp.send("Accessibility.getPartialAXTree", {
    nodeId: found.nodeId,
    fetchRelatives: false,
  });
  const node = tree.nodes.find((candidate) => !candidate.ignored);
  if (node === undefined) {
    return none;
  }
  const roleValue = axString(node.role?.value);
  const role = ARIA_ROLES.find((candidate) => candidate === roleValue) ?? null;
  return { role, name: axString(node.name?.value) };
}

/** What the marked element is: test id, role and accessible name (CDP), label, text, css… */
export async function factsOf(
  page: Page,
  cdp: CDPSession,
  marker: string
): Promise<IElementFacts> {
  const pageFacts = await pageFactsOf(page, marker);
  const accessibleFacts = await accessibleFactsOf(cdp, marker);
  return { ...pageFacts, ...accessibleFacts };
}

/** Whether the candidate finds exactly one element, the one marked `marker`. */
export async function findsOnlyMarked(
  page: Page,
  marker: string,
  candidate: ITarget
): Promise<boolean> {
  try {
    const located = locate(page, candidate);
    if ((await located.count()) !== 1) {
      return false;
    }
    const owner = await located.getAttribute(PICK_ATTRIBUTE, {
      timeout: IDENTITY_TIMEOUT_MS,
    });
    return owner === marker;
  } catch {
    // A selector the page cannot read, or an element gone meanwhile: not this candidate.
    return false;
  }
}

/**
 * The first candidate that finds exactly one element, the marked one. CSS is flagged fragile;
 * when not even it finds exactly the marked element, the pick fails rather than guess.
 */
export async function chooseLocator(
  page: Page,
  marker: string,
  candidates: ITarget[]
): Promise<{ target: ITarget; fragile: boolean }> {
  for (const candidate of candidates) {
    if (await findsOnlyMarked(page, marker, candidate)) {
      return { target: candidate, fragile: candidate.css !== undefined };
    }
  }
  throw new Error("No locator finds exactly the picked element (and no other)");
}

/** Chooses the marked element's locator, then removes the marker. */
export async function pickElement(
  page: Page,
  cdp: CDPSession,
  marker: string
): Promise<IPicked> {
  try {
    const facts = await factsOf(page, cdp, marker);
    const { target, fragile } = await chooseLocator(
      page,
      marker,
      locatorCandidates(facts)
    );
    return {
      target,
      fragile,
      words: targetWords(target, fragile),
      secret: facts.secret,
      textField: facts.textField,
      text: facts.text,
    };
  } finally {
    await page
      .locator(markerSelector(marker))
      .evaluateAll((elements, attribute) => {
        for (const element of elements) {
          element.removeAttribute(attribute);
        }
      }, PICK_ATTRIBUTE)
      .catch(() => {
        // The page went away (a navigation, a closed tab): so did the marker.
      });
  }
}
