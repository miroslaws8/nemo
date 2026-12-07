import type { ICapturedAction, IRecordedStep, ISimplified } from "../types";

// What the agent did, as steps a test replays (goto, click, fill, press), simplified:
// - the first navigation right after a click or a key is what that action did, not a step;
// - a navigation to where the page already is is dropped, and so is what was done there since it
//   loaded: the page starts afresh (an open menu is closed), as it did when the test got there;
// - a page visited and left with nothing done there is dropped (goto A, goto B → goto B);
// - a dead end is dropped: a click that led away, then straight back to where it was, with what
//   was done there before it (the page it comes back to loads afresh);
// - a link the agent clicked by script where no one could (capture.ts) is a goto to its page,
//   another such control nothing; each is said;
// - typing in the same field is one fill (the last value); a click on a field that is then
//   filled is the fill's;
// - a password field, a value holding a secret, and anything off the site are left out (said: a
//   page off the site by its origin only);
// - a goto keeps no query parameter that may carry a secret (an OAuth code or state, a magic
//   link's token, a signature…) and no fragment but an anchor (#access_token=… is not one).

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
  // Where the page it acts on was loaded: the number of rows before it then. A reload of that
  // page drops the rows from there on (what was done there is gone with it).
  loadedAt: number;
}

// Words in a query parameter's name that say it may carry a secret.
const SECRET_PARAMETER_WORDS = new Set([
  "code",
  "token",
  "state",
  "key",
  "apikey",
  "sig",
  "signature",
  "auth",
  "authorization",
  "session",
  "sid",
  "password",
  "passwd",
  "pass",
  "secret",
  "otp",
  "magic",
  "jwt",
  "nonce",
  "credential",
  "credentials",
  "ticket",
  "assertion",
  "saml",
]);
// A fragment that is an anchor (#pricing), not parameters.
const ANCHOR = /^#[\w-]*$/;

/** Whether a query parameter may carry a secret, by the words of its name (camelCase too). */
export function isSecretParameter(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "");
  return (
    words.some((word) => SECRET_PARAMETER_WORDS.has(word)) ||
    /token|secret|passw/.test(name.toLowerCase())
  );
}

// The path a test goes to: the query without what may carry a secret, an anchor but no other
// fragment.
function pathOf(url: URL): string {
  const kept = new URLSearchParams();
  for (const [name, value] of url.searchParams) {
    if (!isSecretParameter(name)) {
      kept.append(name, value);
    }
  }
  const query = kept.toString();
  return `${url.pathname}${query === "" ? "" : `?${query}`}${
    ANCHOR.test(url.hash) ? url.hash : ""
  }`;
}

// A page off the site, said by its origin (its path and query may carry a token).
function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "an address that does not read";
  }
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
  let loadedAt = 0;
  let lastActionAt = Number.NEGATIVE_INFINITY;
  const push = (
    step: IRecordedStep,
    at: number,
    element: string | null
  ): void => {
    rows.push({ step, from: current, to: current, at, element, loadedAt });
  };
  const arrive = (target: string): void => {
    current = target;
    loadedAt = rows.length;
  };
  // The page loads afresh where it is: what was done there since it loaded is gone.
  const reload = (rowsBefore: number): void => {
    rows.splice(rowsBefore);
    loadedAt = rows.length;
  };
  // A navigation to `target` (a path on the site): the page's (`caused`: it may be the doing of
  // the action just before it) or the test's own goto.
  const navigate = (target: string, at: number, caused: boolean): void => {
    const last = rows[rows.length - 1];
    // The first navigation after a click or a key, soon after it: what it did.
    if (
      caused &&
      isAction(last) &&
      last.from === last.to &&
      at - lastActionAt <= CAUSED_WITHIN_MS
    ) {
      last.to = target;
      arrive(target);
      return;
    }
    // Where the page is: nothing to do, but what was done there since it loaded is gone.
    if (target === current) {
      reload(loadedAt);
      return;
    }
    // Straight back to where a click (or key) came from: a dead end, and the page it comes back
    // to loads afresh.
    if (
      last !== undefined &&
      (last.step.keyword === "click" || last.step.keyword === "press") &&
      last.from !== last.to &&
      last.from === target
    ) {
      rows.pop();
      current = target;
      reload(last.loadedAt);
      return;
    }
    // A page visited with nothing done there.
    if (last !== undefined && last.step.keyword === "goto") {
      rows.pop();
    }
    if (rows.length === 0 && start !== null && target === pathOf(start)) {
      arrive(target);
      return;
    }
    push({ keyword: "goto", args: target }, at, null);
    rows[rows.length - 1].to = target;
    arrive(target);
  };

  const sorted = [...actions].sort((first, second) => first.at - second.at);
  for (const action of sorted) {
    if (action.kind === "navigate" || action.kind === "goto") {
      if (action.kind === "goto") {
        notes.add(action.note);
      }
      const url = onSite(action.url);
      if (url === null) {
        if (!action.url.startsWith("about:")) {
          notes.add(`left out: a page off the site (${originOf(action.url)})`);
        }
        continue;
      }
      navigate(pathOf(url), action.at, action.kind === "navigate");
      continue;
    }
    if (onSite(action.url) === null) {
      continue;
    }
    if (action.kind === "skip") {
      notes.add(action.note);
      // What it led to is no step's doing: a navigation after it is a goto of its own.
      lastActionAt = Number.NEGATIVE_INFINITY;
      continue;
    }
    lastActionAt = action.at;
    if (action.kind === "press") {
      push({ keyword: "press", args: action.key }, action.at, null);
      continue;
    }
    if (action.kind === "click") {
      if (action.note !== undefined) {
        notes.add(action.note);
      }
      push(
        { keyword: "click", args: action.target },
        action.at,
        JSON.stringify(action.target)
      );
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
  }
  return { steps: rows.map((row) => row.step), notes: [...notes] };
}
