import type { IStepAi } from "../../../engine/types/index.ts";

// What an agent check's vision_analyze answered (docs/guide.md → Skills → checks): the skill asks
// its question followed by the VERDICT format (engine/skill-schema.ts → VERDICT_FORMAT), and this
// reads the answer's `VERDICT: yes | no | unsure · confidence · why` line. agent-run.mts runs under
// plain `node`, so this file imports types only (no VERDICT_FORMAT at runtime: it cuts the
// question where the format starts).

export type IVisionVerdict = IStepAi;

const CHECK_MARK = "VERDICT:";
const FORMAT_START = "Start your answer";
// A line of its own (maybe in Markdown: `**VERDICT: no**`, `> VERDICT: no`), not one quoted mid-line.
const VERDICT_LINE = /^[\s*_>`-]*VERDICT:\s*(yes|no|unsure)\b(.*)$/im;
const DECORATION_EDGES = /^[*_`]+|[*_`\s]+$/g;
const SEPARATOR = /\s*(?:·|\||\s-\s)\s*/;
const NO_VERDICT = "No verdict line in the answer.";

const VERDICTS: Record<string, IVisionVerdict["verdict"]> = {
  yes: "pass",
  no: "fail",
  unsure: "unsure",
};

// The model's answer: Hermes's {"success": …, "analysis": …} when it parses, else the raw text.
function analysisOf(output: string): string {
  try {
    const parsed: unknown = JSON.parse(output);
    if (typeof parsed === "object" && parsed !== null && "analysis" in parsed) {
      const { analysis } = parsed;
      if (typeof analysis === "string") {
        return analysis;
      }
    }
  } catch {
    // Not JSON: the text itself.
  }
  return output;
}

// `0.9` or `90%` as 0.9; null when it is no number.
function confidenceOf(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(%?)$/.exec(text.trim());
  if (match === null) {
    return null;
  }
  const value = Number(match[1]) / (match[2] === "%" ? 100 : 1);
  return Math.min(1, Math.max(0, value));
}

function baseName(file: string): string | null {
  const name = file.split(/[\\/]/).pop() ?? "";
  return name === "" ? null : name;
}

/** The verdict of a check's look, or null for a free look (its question asked for none). */
export function visionVerdict(input: {
  question: string;
  image: string;
  output: string;
}): IVisionVerdict | null {
  if (!input.question.includes(CHECK_MARK)) {
    return null;
  }
  const formatAt = input.question.indexOf(FORMAT_START);
  const base = {
    question: (formatAt === -1
      ? input.question
      : input.question.slice(0, formatAt)
    ).trim(),
    image: baseName(input.image),
  };
  const match = VERDICT_LINE.exec(analysisOf(input.output));
  if (match === null) {
    return {
      ...base,
      verdict: null,
      confidence: null,
      reason: NO_VERDICT,
    };
  }
  const parts = (match[2] ?? "")
    .replace(DECORATION_EDGES, "")
    .split(SEPARATOR)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const confidence = parts.length > 0 ? confidenceOf(parts[0] ?? "") : null;
  const reasonParts = confidence === null ? parts : parts.slice(1);
  return {
    ...base,
    verdict: VERDICTS[(match[1] ?? "").toLowerCase()] ?? null,
    confidence,
    reason: reasonParts.length > 0 ? reasonParts.join(" · ") : null,
  };
}
