import type {
  IConfirmAnswer,
  IExploreVerdict,
  IFindingOutcome,
  IJudgedFinding,
  IRawFinding,
} from "../../types";

// What each finding comes to (docs/guide.md → Exploring): one the step accepts is left out; a
// warning stays a warning; a critical one the explorer is not sure of is left for a person
// (review); a sure one gets a second look, and only a "yes" keeps it critical, failing the step.

const OUTCOME_OF_SECOND_LOOK: Record<
  IConfirmAnswer["verdict"],
  IFindingOutcome
> = { yes: "critical", no: "warning", unsure: "review" };

export async function judgeFindings(
  findings: IRawFinding[],
  accept: RegExp[],
  minConfidence: number,
  confirm: (finding: IRawFinding) => Promise<IConfirmAnswer | null>
): Promise<IExploreVerdict> {
  const kept = findings.filter(
    (finding) => !accept.some((pattern) => pattern.test(finding.input.title))
  );
  const judged: IJudgedFinding[] = [];
  for (const finding of kept) {
    judged.push(await judgeOne(finding, minConfidence, confirm));
  }
  return {
    judged,
    accepted: findings.length - kept.length,
    criticals: judged.filter((entry) => entry.outcome === "critical"),
  };
}

async function judgeOne(
  finding: IRawFinding,
  minConfidence: number,
  confirm: (finding: IRawFinding) => Promise<IConfirmAnswer | null>
): Promise<IJudgedFinding> {
  // A finding on one of the step's fail_if lines is critical, whatever severity it was given.
  const critical =
    finding.input.severity === "critical" ||
    finding.input.fail_if !== undefined;
  if (!critical) {
    return { finding, outcome: "warning", secondLook: null };
  }
  if (finding.input.confidence < minConfidence) {
    return { finding, outcome: "review", secondLook: null };
  }
  const answer = await confirm(finding);
  if (answer === null) {
    return { finding, outcome: "review", secondLook: null };
  }
  return {
    finding,
    outcome: OUTCOME_OF_SECOND_LOOK[answer.verdict],
    secondLook: `${answer.verdict}: ${answer.reason}`,
  };
}
