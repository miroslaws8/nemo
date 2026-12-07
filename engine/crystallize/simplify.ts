import type { ICapturedAction, IRecordedStep, ISimplified } from "../types";

// What the agent did, as steps a test replays (goto, click, fill, press), simplified:
// - the first navigation right after a click or a key is what that action did, not a step;
// - a navigation to where the page already is, untouched since it loaded, is dropped;
// - a page visited and left with nothing done there is dropped (goto A, goto B → goto B);
// - a dead end is dropped: a click that led away, then straight back to where it was (a page
//   acted on before it is loaded again instead, as the agent's was);
// - typing in the same field is one fill (the last value); a click on a field that is then
//   filled is the fill's;
// - a password field, a value holding a secret, and anything off the site are left out (said).

/** A navigation this soon after a click or a key is that action's doing. */
export const CAUSED_WITHIN_MS = 3_000;

const SECRET_NAME = /(PASSWORD|PASSWD|PASS|SECRET|TOKEN|KEY|COOKIE)$/i;
const SECRET_MIN_LENGTH = 6;

/** The values of `env` that are secrets (keys, tokens, passwords), long enough to look for. */
export function secretValues(env: NodeJS.ProcessEnv): string[] {
  return Object.entries(env).flatMap(([name, value]) =>
    SECRET_NAME.test(name) &&
    value !== undefined &&
    value.trim().length >= SECRET_MIN_LENGTH
      ? [value.trim()]
      : []
  );
}

/** Whether a text holds one of the secrets. */
export function holdsSecret(text: string, secrets: readonly string[]): boolean {
  return secrets.some((secret) => secret !== "" && text.includes(secret));
}

interface IStepRow {
  step: IRecordedStep;
  // The page it starts on and the one it leaves (a click that navigated).
  from: string;
  to: string;
  at: number;
  // The element a click or a fill acts on, as JSON (a fill's without its value).
  element: string | null;
  // Whether the page had been acted on since it loaded, before this step.
  dirtyBefore: boolean;
}

function pathOf(url: URL): string {
  return `${url.pathname}${url.search}${url.hash}`;
}

function isAction(row: IStepRow | undefined): row is IStepRow {
  return (
    row !== undefined &&
    (row.step.keyword === "click" ||
      row.step.keyword === "press" ||
      row.step.keyword === "fill")
  );
}

/**
 * The steps the captured actions come to, from the page the agent started on (`startUrl`), on
 * the site at `siteOrigin`; `secrets` are values never written into a test. A page that loads
 * again starts afresh (an open menu is closed): where the agent's page did, the test's does too.
 */
export function simplifyActions(
  actions: readonly ICapturedAction[],
  startUrl: string,
  siteOrigin: string,
  secrets: readonly string[]
): ISimplified {
  const rows: IStepRow[] = [];
  const notes = new Set<string>();
  const onSite = (url: string): URL | null => {
    try {
      const parsed = new URL(url);
      return parsed.origin === siteOrigin ? parsed : null;
    } catch {
      return null;
    }
  };
  const start = onSite(startUrl);
  let current = start === null ? "" : pathOf(start);
  // Acted on since it loaded: a reload of it is no longer a no-op.
  let dirty = false;
  let lastActionAt = Number.NEGATIVE_INFINITY;
  const push = (
    step: IRecordedStep,
    at: number,
    element: string | null
  ): void => {
    rows.push({
      step,
      from: current,
      to: current,
      at,
      element,
      dirtyBefore: dirty,
    });
  };
  const arrive = (target: string): void => {
    current = target;
    dirty = false;
  };

  const sorted = [...actions].sort((first, second) => first.at - second.at);
  for (const action of sorted) {
    if (action.kind === "navigate") {
      const url = onSite(action.url);
      if (url === null) {
        if (!action.url.startsWith("about:")) {
          notes.add(`left out: a page off the site (${action.url})`);
        }
        continue;
      }
      const target = pathOf(url);
      const last = rows[rows.length - 1];
      // The first navigation after a click or a key, soon after it: what it did.
      if (
        isAction(last) &&
        last.from === last.to &&
        action.at - lastActionAt <= CAUSED_WITHIN_MS
      ) {
        last.to = target;
        arrive(target);
        continue;
      }
      // Where the page is, untouched since it loaded: nothing to do.
      if (target === current && !dirty) {
        continue;
      }
      // Straight back to where a click (or key) came from: a dead end. The page it comes back
      // to loads afresh: a reload when it had been acted on, else nothing.
      if (
        last !== undefined &&
        (last.step.keyword === "click" || last.step.keyword === "press") &&
        last.from !== last.to &&
        last.from === target
      ) {
        rows.pop();
        current = target;
        if (last.dirtyBefore) {
          push({ keyword: "goto", args: target }, action.at, null);
        }
        arrive(target);
        continue;
      }
      // A page visited with nothing done there.
      if (last !== undefined && last.step.keyword === "goto") {
        rows.pop();
      }
      if (rows.length === 0 && start !== null && target === pathOf(start)) {
        arrive(target);
        continue;
      }
      push({ keyword: "goto", args: target }, action.at, null);
      rows[rows.length - 1].to = target;
      arrive(target);
      continue;
    }
    if (onSite(action.url) === null) {
      continue;
    }
    lastActionAt = action.at;
    if (action.kind === "press") {
      push({ keyword: "press", args: action.key }, action.at, null);
      dirty = true;
      continue;
    }
    if (action.kind === "click") {
      push(
        { keyword: "click", args: action.target },
        action.at,
        JSON.stringify(action.target)
      );
      dirty = true;
      continue;
    }
    if (action.secret) {
      notes.add("left out: typing in a password field (never recorded)");
      continue;
    }
    if (holdsSecret(action.value, secrets)) {
      notes.add("left out: typing that holds a key, token or password");
      continue;
    }
    const last = rows[rows.length - 1];
    const element = JSON.stringify(action.target);
    const fill: IRecordedStep = {
      keyword: "fill",
      args: { ...action.target, value: action.value },
    };
    if (
      last !== undefined &&
      last.step.keyword === "fill" &&
      last.element === element
    ) {
      last.step = fill;
      last.at = action.at;
      continue;
    }
    if (
      last !== undefined &&
      last.step.keyword === "click" &&
      last.from === last.to &&
      last.element === element
    ) {
      rows.pop();
    }
    push(fill, action.at, element);
    dirty = true;
  }
  return { steps: rows.map((row) => row.step), notes: [...notes] };
}
