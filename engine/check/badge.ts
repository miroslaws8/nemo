import { z } from "zod";
import type { ICheckBadge, ICheckReport } from "../types";

// `nemo check --badge <file>`: a shields.io endpoint JSON (img.shields.io/endpoint?url=…), and
// `--badge-svg <file>`: the same badge as a small static SVG, for those who would rather not ask
// shields.io. The SVG draws its text with the reader's own fonts (no web font) and fixes each
// text's width (textLength), so it fits whatever font draws it.

export const BADGE_LABEL = "nemo check";

const BADGE_COLOR_NAMES = ["brightgreen", "red", "lightgrey"] as const;

// shields.io's colours of those names, for the SVG.
const BADGE_COLORS: Record<(typeof BADGE_COLOR_NAMES)[number], string> = {
  brightgreen: "#4c1",
  red: "#e05d44",
  lightgrey: "#9f9f9f",
};

export const checkBadgeSchema = z.strictObject({
  schemaVersion: z.literal(1),
  label: z.string(),
  message: z.string(),
  color: z.enum(BADGE_COLOR_NAMES),
});

type IBadgeState = "passing" | "problems" | "failed";

const BADGE_STATES: Record<
  IBadgeState,
  (problems: number) => Pick<ICheckBadge, "message" | "color">
> = {
  passing: () => ({ message: "passing", color: "brightgreen" }),
  problems: (problems) => ({
    message: `${problems} problem${problems === 1 ? "" : "s"}`,
    color: "red",
  }),
  failed: () => ({ message: "failed", color: "lightgrey" }),
};

function stateOf(report: ICheckReport): IBadgeState {
  if (report.error !== null) {
    return "failed";
  }
  return report.ok ? "passing" : "problems";
}

/** The badge of a check: passing, how many problems, or failed (it could not run). */
export function checkBadge(report: ICheckReport): ICheckBadge {
  return checkBadgeSchema.parse({
    schemaVersion: 1,
    label: BADGE_LABEL,
    ...BADGE_STATES[stateOf(report)](report.counts.problems),
  });
}

// Verdana 11px, roughly, in pixels: narrow and wide characters, capitals and the rest.
const NARROW = new Set([..."ijlt.,:;!|'() "]);
const WIDE = new Set([..."mwMW@"]);
const PADDING = 10;

function characterWidth(character: string): number {
  if (NARROW.has(character)) {
    return 3.8;
  }
  if (WIDE.has(character)) {
    return 10.5;
  }
  return character >= "A" && character <= "Z" ? 7.5 : 7;
}

/** About how wide `text` is in Verdana 11px. */
export function textWidth(text: string): number {
  return Math.round(
    [...text].reduce((total, character) => total + characterWidth(character), 0)
  );
}

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => XML_ESCAPES[character] ?? "");
}

/** The badge as an SVG in shields.io's flat style. */
export function badgeSvg(badge: ICheckBadge): string {
  const labelText = textWidth(badge.label);
  const messageText = textWidth(badge.message);
  const labelWidth = labelText + PADDING * 2;
  const messageWidth = messageText + PADDING * 2;
  const width = labelWidth + messageWidth;
  const label = escapeXml(badge.label);
  const message = escapeXml(badge.message);
  const title = `${label}: ${message}`;
  const text = (content: string, center: number, length: number): string =>
    [
      `<text x="${center}" y="15" fill="#010101" fill-opacity=".3" textLength="${length}">${content}</text>`,
      `<text x="${center}" y="14" textLength="${length}">${content}</text>`,
    ].join("");
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${title}">`,
    `<title>${title}</title>`,
    `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>`,
    `<clipPath id="r"><rect width="${width}" height="20" rx="3" fill="#fff"/></clipPath>`,
    `<g clip-path="url(#r)"><rect width="${labelWidth}" height="20" fill="#555"/><rect x="${labelWidth}" width="${messageWidth}" height="20" fill="${
      BADGE_COLORS[badge.color]
    }"/><rect width="${width}" height="20" fill="url(#s)"/></g>`,
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11" text-rendering="geometricPrecision">`,
    text(label, labelWidth / 2, labelText),
    text(message, labelWidth + messageWidth / 2, messageText),
    `</g>`,
    `</svg>`,
    "",
  ].join("\n");
}
