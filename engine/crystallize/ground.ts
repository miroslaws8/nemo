import type { Page } from "@playwright/test";
import { locate } from "../locate";
import type {
  IAgentEvidence,
  ICrystalAssertion,
  IFinalPage,
  IRecordedStep,
} from "../types";

// What the agent verified, as assertions of the test, best first:
// 1. deterministic where it is grounded: a text the agent quoted that the final page shows exactly
//    once (expect_visible), the final URL it named (expect_url), on a phone the width it was told
//    to watch (expect_fits_width), each checked against the final page before it is kept;
// 2. each check it answered "yes" becomes an ai_check (one cheap judge call a run);
// 3. its fail_if: the error check every test ends with covers errors, 404 and 5xx (and the width
//    check sideways scrolling); what is left is one ai_check.

// At most this many quoted texts become expect_visible.
const MAX_TEXTS = 4;
const TEXT_MIN_LENGTH = 2;
const TEXT_MAX_LENGTH = 60;
// Wider than the window by more than this is a layout bug; less is sub-pixel rounding.
const OVERFLOW_TOLERANCE_PX = 1;

// "…", “…”, `…` and «…»: what the agent quotes from the page.
const QUOTED = /"([^"\n]+)"|“([^”\n]+)”|`([^`\n]+)`|«([^»\n]+)»/g;
const SIDEWAYS =
  /sideways|horizontal(ly)?\s+scroll|overflow|fits?\s+(the\s+)?width|wider than/i;
// A fail_if clause the error check covers.
const ERROR_CLAUSE =
  /\b(errors?|404|5xx|5\d\d|crash(es|ed)?|exceptions?|error page)\b/i;
const LEADING_JOINER = /^(and|or|but|the page shows|shows?)\s+/i;

/** The texts the agent quoted (in its report and its checks' reasons), each once. */
export function quotedTexts(evidence: IAgentEvidence): string[] {
  const sources = [
    evidence.report ?? "",
    ...evidence.checks.map((check) => check.reason ?? ""),
  ];
  const found = new Set<string>();
  for (const source of sources) {
    for (const match of source.matchAll(QUOTED)) {
      const text = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? "")
        .replace(/\s+/g, " ")
        .trim();
      if (
        text.length >= TEXT_MIN_LENGTH &&
        text.length <= TEXT_MAX_LENGTH &&
        /[\p{L}\p{N}]/u.test(text) &&
        !/^(https?:)?\/\//.test(text) &&
        !text.startsWith("/") &&
        !text.endsWith(".png")
      ) {
        found.add(text);
      }
    }
  }
  return [...found];
}

/** Whether the agent named this path (as a path or inside a URL) in its report. */
export function namesPath(report: string | null, path: string): boolean {
  if (report === null || path === "/" || path === "") {
    return false;
  }
  const bare = path.replace(/[?#].*$/, "").replace(/\/+$/, "");
  if (bare === "") {
    return false;
  }
  const escaped = bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${escaped}(?![\\w-])`).test(report);
}

/** The parts of the fail_if criteria the error check (and the width check) does not cover. */
export function uncoveredFailIf(
  failIf: readonly string[],
  widthChecked: boolean
): string[] {
  return failIf.flatMap((criterion) =>
    criterion
      .split(/[,;:]/)
      .map((clause) => clause.trim().replace(LEADING_JOINER, "").trim())
      .filter(
        (clause) =>
          clause.length > 0 &&
          !ERROR_CLAUSE.test(clause) &&
          !(widthChecked && SIDEWAYS.test(clause))
      )
  );
}

function step(keyword: string, args: unknown): IRecordedStep {
  return { keyword, args };
}

/** The assertions grounded in what the agent verified, checked against the final page. */
export async function groundAssertions(
  evidence: IAgentEvidence,
  page: IFinalPage
): Promise<ICrystalAssertion[]> {
  const assertions: ICrystalAssertion[] = [];
  if (namesPath(evidence.report, page.path)) {
    const bare = page.path.replace(/[?#].*$/, "");
    assertions.push({
      step: step("expect_url", { contains: bare }),
      about: `expect_url ${bare}`,
    });
  }
  for (const text of quotedTexts(evidence)) {
    if (
      assertions.filter((kept) => kept.step.keyword === "expect_visible")
        .length >= MAX_TEXTS
    ) {
      break;
    }
    if ((await page.visibleCount(text)) === 1) {
      assertions.push({
        step: step("expect_visible", { text }),
        about: `expect_visible "${text}"`,
      });
    }
  }
  const watchedWidth =
    evidence.phone &&
    [
      ...evidence.failIf,
      ...evidence.checks.map((check) => check.question),
    ].some((text) => SIDEWAYS.test(text));
  const widthChecked =
    watchedWidth && (await page.overflowPx()) <= OVERFLOW_TOLERANCE_PX;
  if (widthChecked) {
    assertions.push({
      step: step("expect_fits_width", true),
      about: "expect_fits_width",
    });
  }
  for (const check of evidence.checks) {
    if (check.verdict === "pass") {
      assertions.push({
        step: step("ai_check", check.question),
        about: `ai_check "${check.question}"`,
      });
    }
  }
  const left = uncoveredFailIf(evidence.failIf, widthChecked);
  if (left.length > 0) {
    const question = `Is the page free of these problems: ${left.join("; ")}?`;
    assertions.push({
      step: step("ai_check", question),
      about: "ai_check for the fail_if criteria",
    });
  }
  return assertions;
}

/** The final page of a Playwright page, as the grounding asks about it. */
export function finalPageOf(page: Page, siteOrigin: string): IFinalPage {
  const url = new URL(page.url());
  return {
    path: url.origin === siteOrigin ? `${url.pathname}${url.search}` : url.href,
    visibleCount: async (text) => {
      try {
        const located = locate(page, { text });
        const count = await located.count();
        if (count !== 1) {
          return count;
        }
        return (await located.isVisible()) ? 1 : 0;
      } catch {
        return 0;
      }
    },
    overflowPx: () =>
      page
        .evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth
        )
        .catch(() => Number.POSITIVE_INFINITY),
  };
}
