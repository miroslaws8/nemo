import { z } from "zod";
import {
  expectHiddenStep,
  expectStep,
  expectVisibleStep,
} from "../../steps/assertions";
import { clickStep, pressStep } from "../../steps/interaction";
import { expectFitsWidthStep } from "../../steps/layout";
import { expectUrlStep, gotoStep } from "../../steps/navigation";
import type { IModelTool, IRegisteredStep } from "../../types";
import { argsTool, bare } from "../agent/tools";
import { regionSchema } from "../json-answer";
import { FINDING_CATEGORIES } from "../settings-schema";

// The explorer's tools: the steps that look, navigate and press (none fills a form, makes data
// or asks the judge), `report_finding` for each problem it sees, and `finish`.

export const EXPLORE_STEP_KEYWORDS = [
  "goto",
  "click",
  "press",
  "expect",
  "expect_visible",
  "expect_hidden",
  "expect_url",
  "expect_fits_width",
] as const;

const DESCRIPTIONS: Record<(typeof EXPLORE_STEP_KEYWORDS)[number], string> = {
  goto: "Open a page: a path of the site (e.g. /pricing) or a URL on the same site.",
  click:
    "Click a target to see what it does: { button: name } or { role, name } (links: role link), or { text }, { label }; optional in: dialog, nth. Forms are never sent.",
  press: "Press a key, e.g. Escape or Tab, for whatever has focus.",
  expect:
    "Check a target: visible, checked, enabled, contains (text), matches (regex), count.",
  expect_visible: "Check that a target is visible.",
  expect_hidden: "Check that a target is hidden or absent.",
  expect_url:
    "Check the URL: exactly one of contains, starts_with, matches (regex).",
  expect_fits_width:
    "Check that the page fits the window's width (nothing scrolls sideways). args: true.",
};

// The steps themselves, not the registry: the registry holds the explore step, which uses these.
const STEPS: Record<(typeof EXPLORE_STEP_KEYWORDS)[number], IRegisteredStep> = {
  goto: gotoStep,
  click: clickStep,
  press: pressStep,
  expect: expectStep,
  expect_visible: expectVisibleStep,
  expect_hidden: expectHiddenStep,
  expect_url: expectUrlStep,
  expect_fits_width: expectFitsWidthStep,
};

export const findingInputSchema = z.strictObject({
  category: z.enum(FINDING_CATEGORIES),
  severity: z.enum(["critical", "warning"]),
  confidence: z.number().min(0).max(1),
  title: z.string().min(3).max(120),
  details: z.string().max(1000),
  regions: z.array(regionSchema).max(5).default([]),
  // The number of the step's fail_if line this finding is (1 for the first): it is critical.
  fail_if: z.number().int().min(1).optional(),
});

export const exploreFinishSchema = z.strictObject({
  covered: z.string().min(3).max(300),
});

export function exploreTools(): IModelTool[] {
  const steps = EXPLORE_STEP_KEYWORDS.map((keyword) =>
    argsTool(keyword, DESCRIPTIONS[keyword], STEPS[keyword].schema)
  );
  return [
    ...steps,
    {
      name: "report_finding",
      description:
        "Report one problem the moment you see it on the current page: category, severity (critical or warning), your confidence 0..1, a short title, details, and regions (x, y, width, height in screenshot pixels, a short note) that mark where it is.",
      schema: {
        ...bare(z.toJSONSchema(findingInputSchema, { io: "input" })),
        type: "object",
      },
    },
    {
      name: "finish",
      description:
        "End the walk: one line saying what you covered (pages, menus, states).",
      schema: {
        ...bare(z.toJSONSchema(exploreFinishSchema)),
        type: "object",
      },
    },
  ];
}
