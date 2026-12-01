import {
  PLACEHOLDERS,
  type IPlaceholder,
} from "../../shared/issue-placeholders";
import type { IIssueProposal, IRunRecord, IRunState } from "../../shared/types";

const PLACEHOLDER_PATTERN = /\$\{([^${}\n]+)\}/g;
const COMMIT_LENGTH = 7;

export interface IPlaceholderInput {
  run: IRunRecord;
  state: IRunState;
  proposal: IIssueProposal;
  // The run's address in the console; null: a local console has none to give.
  runUrl: string | null;
  createdBy: string | null;
}

function isPlaceholder(name: string): name is IPlaceholder {
  return PLACEHOLDERS.some((known) => known === name);
}

function emptyValues(): Record<IPlaceholder, string> {
  return {
    env: "",
    branch: "",
    commit: "",
    "run.id": "",
    "run.url": "",
    started_by: "",
    created_by: "",
    title: "",
    problem: "",
    "test.title": "",
    "test.suite": "",
    "test.file": "",
    "test.line": "",
    "step.title": "",
    "failure.cause": "",
    "failure.message": "",
    "failure.locator": "",
    "failure.tests": "",
    "failure.count": "",
    "agent.skill": "",
    "agent.check": "",
    "agent.verdict": "",
    "agent.model": "",
  };
}

/** What each ${…} of a template is for this proposal; "" where it does not apply. */
export function placeholderValues(
  input: IPlaceholderInput
): Record<IPlaceholder, string> {
  const { run, state, proposal, runUrl, createdBy } = input;
  const values = emptyValues();
  values.env = run.env;
  values.branch = run.ref ?? "";
  values.commit = run.sha?.slice(0, COMMIT_LENGTH) ?? "";
  values["run.id"] = run.id;
  values["run.url"] = runUrl ?? "";
  values.started_by = run.startedBy ?? "";
  values.created_by = createdBy ?? "";
  values.title = proposal.title;
  values.problem = proposal.problem;
  values["agent.skill"] = run.agent?.skill ?? "";
  values["agent.model"] = run.agent?.model ?? "";
  if (proposal.look !== null) {
    values["agent.check"] = proposal.look.question;
    values["agent.verdict"] = proposal.look.reason ?? "";
  }
  const group = proposal.group;
  const first = group?.tests[0];
  if (group !== null && first !== undefined) {
    values["test.title"] = first.title;
    values["test.suite"] = first.suite;
    values["test.file"] = first.file;
    values["test.line"] = first.yaml === null ? "" : String(first.yaml.line);
    values["step.title"] = first.step?.title ?? "";
    values["failure.cause"] = group.cause;
    values["failure.message"] =
      state.tests[first.testId]?.errors[0]?.message ?? "";
    values["failure.locator"] = group.locator ?? "";
    values["failure.tests"] = group.tests
      .map((test) => `- ${test.title} (${test.file})`)
      .join("\n");
    values["failure.count"] = String(group.tests.length);
  }
  return values;
}

/** Fills each known ${name}; anything else stays as written. */
export function renderTemplate(
  text: string,
  values: Record<IPlaceholder, string>
): string {
  return text.replace(PLACEHOLDER_PATTERN, (written, name: string) =>
    isPlaceholder(name) ? values[name] : written
  );
}

/** The names inside ${…} that are no placeholder (a typo), in order, once each. */
export function unknownPlaceholders(text: string): string[] {
  const unknown = new Set<string>();
  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    const name = match[1];
    if (name !== undefined && !isPlaceholder(name)) {
      unknown.add(name);
    }
  }
  return [...unknown];
}
