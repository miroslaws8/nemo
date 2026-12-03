import { isLoginProject } from "./test-list";
import type {
  IFailedTest,
  IFailureGroup,
  IIssueProposal,
  INormaliser,
  IRunRecord,
  IRunState,
  IStepState,
  ITestState,
  ITestStatus,
} from "./types";

// A run's failures taken apart: grouped by cause (the Summary tab) and turned into the issues the
// console proposes to file. Pure functions of the run's state, the same on the server and in the
// browser.

export const FAILED_STATUSES: ReadonlySet<ITestStatus> = new Set([
  "failed",
  "timedOut",
]);

// A URL loses its query first (it holds digits and quotes).
const URL_QUERY: INormaliser = {
  pattern: /(https?:\/\/[^\s?#"'`]+)[?#][^\s"'`]*/g,
  replacement: "$1",
};
// A ' after a letter is an apostrophe (couldn't), not a quote.
const QUOTED: INormaliser = {
  pattern: /"[^"]*"|(?<!\w)'[^']*'|`[^`]*`|“[^”]*”/g,
  replacement: '"…"',
};
// Ids (a uuid, or hex that mixes letters and digits), then any other number, whatever its length.
const IDS_AND_NUMBERS: INormaliser[] = [
  {
    pattern:
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    replacement: "<id>",
  },
  {
    pattern: /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{8,}\b/gi,
    replacement: "<id>",
  },
  { pattern: /\d+/g, replacement: "#" },
  { pattern: /\s+/g, replacement: " " },
];
// What an error's first line loses to become its group's key, in this order.
const LINE_NORMALISERS = [URL_QUERY, QUOTED, ...IDS_AND_NUMBERS];
// What the element it names loses: not its quoted text, which says which element it is.
const LOCATOR_NORMALISERS = [URL_QUERY, ...IDS_AND_NUMBERS];
// What a cause without an element loses to become its fingerprint: its quoted text stays, which
// tells one such cause from another (the page shows "Not found" or "Server error").
const FINGERPRINT_NORMALISERS = [URL_QUERY, ...IDS_AND_NUMBERS];

// The verdict line an agent check failed with, as agent-run.mts writes it (RESULT_LINE there,
// not imported: this file runs in the browser too). Its prose differs every run.
const AGENT_FAIL_LINE = /^RESULT:\s*FAIL\b/;

// The element a Playwright error names, on a line after its first: `Locator: getByText('Save')`
// (an expect), or a call log's `- waiting for getByRole('button', { name: 'Save' })`.
const LOCATOR_LINE =
  /^\s*(?:-\s*)?(?:Locator:\s*(\S.*?)|waiting for\s+((?:locator|frameLocator|getBy[A-Za-z]+)\(.*?))\s*$/m;

const NO_MESSAGE = "Failed without an error message";

export function testsInOrder(state: IRunState): ITestState[] {
  return state.order.flatMap((testId) => {
    const test = state.tests[testId];
    return test === undefined ? [] : [test];
  });
}

/** The first line of an error, as it reads. */
function causeOf(message: string): string {
  const line = message
    .split("\n")
    .map((text) => text.trim())
    .find((text) => text !== "");
  return line ?? NO_MESSAGE;
}

/** The first element an error names (a locator), as it reads; null: it names none. */
export function locatorOf(message: string): string | null {
  const found = LOCATOR_LINE.exec(message);
  return found?.[1] ?? found?.[2] ?? null;
}

function normalised(text: string, normalisers: INormaliser[]): string {
  return normalisers
    .reduce(
      (result, { pattern, replacement }) =>
        result.replace(pattern, replacement),
      text
    )
    .trim();
}

/**
 * A cause without what changes from one failure to the next (numbers, names, ids), with the
 * element it names when it names one: a timeout on another button is another cause.
 */
export function causeKey(cause: string, locator: string | null = null): string {
  const key = normalised(cause, LINE_NORMALISERS);
  return locator === null
    ? key
    : `${key} @ ${normalised(locator, LOCATOR_NORMALISERS)}`;
}

/**
 * The deepest step that failed (the first of them at that depth), leaving out one that failed
 * inside a step that passed: an explorer's misclick, which its explore step got past.
 */
export function failingStepOf<
  TStep extends Pick<IStepState, "stepId" | "parentId" | "depth" | "status">
>(steps: readonly TStep[]): TStep | null {
  const byId = new Map(steps.map((step) => [step.stepId, step]));
  const underPassed = (step: TStep): boolean => {
    let parent = step.parentId === null ? undefined : byId.get(step.parentId);
    while (parent !== undefined) {
      if (parent.status === "passed") {
        return true;
      }
      parent = parent.parentId === null ? undefined : byId.get(parent.parentId);
    }
    return false;
  };
  return steps.reduce<TStep | null>(
    (deepest, step) =>
      step.status === "failed" &&
      !underPassed(step) &&
      (deepest === null || step.depth > deepest.depth)
        ? step
        : deepest,
    null
  );
}

function failingStep(test: ITestState): IStepState | null {
  return failingStepOf(test.steps);
}

function failedTest(test: ITestState): IFailedTest {
  const step = failingStep(test);
  return {
    testId: test.testId,
    title: test.title,
    suite: test.suite,
    file: test.file ?? test.spec,
    project: test.project,
    status: test.status,
    ms: test.ms,
    retry: test.retry,
    step: step === null ? null : { title: step.title, yaml: step.yaml },
    yaml: step?.yaml ?? test.errors[0]?.yaml ?? null,
  };
}

/** Failed and timed-out tests by cause: the commonest first, then the earliest in the run. */
export function failureGroups(state: IRunState): IFailureGroup[] {
  const groups = new Map<string, IFailureGroup>();
  for (const test of testsInOrder(state)) {
    if (!FAILED_STATUSES.has(test.status)) {
      continue;
    }
    const message = test.errors[0]?.message ?? "";
    const cause = causeOf(message);
    const locator = locatorOf(message);
    const key = causeKey(cause, locator);
    const group = groups.get(key) ?? {
      key,
      cause,
      locator,
      setup: false,
      tests: [],
    };
    group.tests.push(failedTest(test));
    group.setup = group.setup || isLoginProject(test.project);
    groups.set(key, group);
  }
  // The map keeps the order of first appearance, and the sort is stable.
  return [...groups.values()].sort(
    (left, right) => right.tests.length - left.tests.length
  );
}

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const FNV_MASK = 0xffffffffffffffffn;
const FINGERPRINT_HEX_LENGTH = 12;

/**
 * The label that marks an issue as filed for a failure: qa- and the first 12 hex of FNV-1a 64 over
 * the parts joined by a newline. It is written into real issues: it never changes.
 */
export function fingerprintOf(parts: readonly string[]): string {
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(parts.join("\n"))) {
    hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & FNV_MASK;
  }
  const hex = hash.toString(16).padStart(16, "0");
  return `qa-${hex.slice(0, FINGERPRINT_HEX_LENGTH)}`;
}

/**
 * What a test failure's fingerprint is made of. A cause naming an element: its group's key. One
 * without: the cause with its numbers, ids and URL queries gone but its quoted text kept, so two
 * causes that differ only there ("Errors during the test: the page shows …") are two issues. The
 * Summary tab still groups them as one; that group's fingerprint is its first test's cause.
 */
function testFingerprintParts(group: IFailureGroup): string[] {
  return group.locator === null
    ? ["test", normalised(group.cause, FINGERPRINT_NORMALISERS)]
    : ["test", group.key];
}

function testProposal(group: IFailureGroup): IIssueProposal[] {
  const first = group.tests[0];
  if (first === undefined) {
    return [];
  }
  return [
    {
      fingerprint: fingerprintOf(testFingerprintParts(group)),
      kind: "test",
      title: first.title,
      problem: group.cause,
      testId: first.testId,
      stepId: null,
      group,
      look: null,
    },
  ];
}

function failedLooks(skill: string, state: IRunState): IIssueProposal[] {
  return testsInOrder(state).flatMap((test) =>
    test.steps.flatMap((step): IIssueProposal[] => {
      const look = step.ai;
      if (look === null || look.verdict !== "fail") {
        return [];
      }
      return [
        {
          fingerprint: fingerprintOf([
            "agent",
            skill,
            look.image ?? "",
            look.question,
          ]),
          kind: "agent-look",
          title: `${skill}: ${look.question}`,
          problem: look.reason ?? "failed",
          testId: test.testId,
          stepId: step.stepId,
          group: null,
          look,
        },
      ];
    })
  );
}

/**
 * What a failed check's fingerprint is made of: the agent's own RESULT: FAIL line stands as that
 * line, whatever its prose; another cause (Hermes failed, the check timed out) as its group's key.
 */
function checkFingerprintParts(skill: string, group: IFailureGroup): string[] {
  return AGENT_FAIL_LINE.test(group.cause)
    ? ["agent", skill, "RESULT: FAIL"]
    : ["agent", skill, group.key];
}

function failedCheck(skill: string, state: IRunState): IIssueProposal[] {
  // One check, one proposal: the first (commonest) failure group stands for it.
  const group = failureGroups(state)[0];
  const first = group?.tests[0];
  if (group === undefined || first === undefined) {
    return [];
  }
  return [
    {
      fingerprint: fingerprintOf(checkFingerprintParts(skill, group)),
      kind: "agent-check",
      title: `${skill}: ${first.title}`,
      problem: group.cause,
      testId: first.testId,
      stepId: null,
      group,
      look: null,
    },
  ];
}

/** The first proposal of each fingerprint: the same failure is one issue. */
function oncePerFingerprint(proposals: IIssueProposal[]): IIssueProposal[] {
  const seen = new Set<string>();
  return proposals.filter((proposal) => {
    if (seen.has(proposal.fingerprint)) {
      return false;
    }
    seen.add(proposal.fingerprint);
    return true;
  });
}

/**
 * The issues worth filing for a run: one per failure group of a tests run; for an agent check one
 * per failed look, else the check itself when it failed. An unsure or missing verdict never
 * proposes.
 */
export function issueProposals(
  run: IRunRecord,
  state: IRunState
): IIssueProposal[] {
  if (run.agent === null) {
    return oncePerFingerprint(failureGroups(state).flatMap(testProposal));
  }
  const looks = failedLooks(run.agent.skill, state);
  return oncePerFingerprint(
    looks.length > 0 ? looks : failedCheck(run.agent.skill, state)
  );
}
