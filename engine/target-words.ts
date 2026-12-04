import type { ITarget } from "./types";

// An element in a QA person's words, for the builder's blocks and the recorder's steps. Types
// only: the web app bundles it.

const FRAGILE_NOTE = " (fragile)";

type ITargetPhrase = (target: Partial<ITarget>) => string | null;

function quoted(value: string | undefined): string {
  return value === undefined ? "" : ` "${value}"`;
}

// In the order a locator is preferred: the first one the target has is the one said.
const PHRASES: readonly ITargetPhrase[] = [
  (target) =>
    target.button === undefined ? null : `the button${quoted(target.button)}`,
  (target) =>
    target.role === undefined
      ? null
      : `the ${target.role}${quoted(target.name)}`,
  (target) =>
    target.label === undefined ? null : `the field${quoted(target.label)}`,
  (target) =>
    target.placeholder === undefined
      ? null
      : `the field with placeholder${quoted(target.placeholder)}`,
  (target) =>
    target.text === undefined ? null : `the text${quoted(target.text)}`,
  (target) =>
    target.testid === undefined
      ? null
      : `the element with test id${quoted(target.testid)}`,
  (target) =>
    target.css === undefined
      ? null
      : `the element at${quoted(target.css)}${FRAGILE_NOTE}`,
];

/** `{ button: "Pricing" }` → `the button "Pricing"`; a css selector (or `fragile`) says so. */
export function targetWords(
  target: Partial<ITarget>,
  fragile: boolean = false
): string {
  for (const phrase of PHRASES) {
    const words = phrase(target);
    if (words !== null) {
      return fragile && !words.endsWith(FRAGILE_NOTE)
        ? `${words}${FRAGILE_NOTE}`
        : words;
    }
  }
  return "an element";
}
