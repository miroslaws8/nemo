import { escapeHtml } from "../check/html";
import type { IAgentHtmlInput, IAgentVerdict } from "../types";
import { stepFailedLine } from "./display";
import { spendText } from "./outcome";
import { checkLine, VERDICT_WORDS } from "./summary";

// `nemo agent --report <file.html>`: the agent's run as ONE file to send anyone: the task, the
// site, the device, the model, PASS or FAIL and why, the spend, the steps the agent took, the
// checks, the notes, its report and every screenshot it took (with its marks), as JPEG data URIs.
// Like nemo check's report it asks for nothing over the network (its Content-Security-Policy
// allows only its own styles and data: images); every text the site or the agent controls is
// escaped, and a screenshot is embedded only when it is a base64 JPEG data URI.

const NEMO_URL = "https://github.com/miroslaws8/nemo";
const JPEG_DATA_URI = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;

const VERDICT_CLASSES: Record<IAgentVerdict, string> = {
  pass: "pass",
  fail: "fail",
  error: "fail",
  review: "review",
};

const VERDICT_ICONS: Record<IAgentVerdict, string> = {
  pass: "✅",
  fail: "❌",
  error: "❌",
  review: "⚠️",
};

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #ffffff; --fg: #1f2328; --muted: #59636e; --line: #d1d9e0; --card: #f6f8fa;
  --pass: #1a7f37; --fail: #cf222e; --review: #9a6700;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0d1117; --fg: #e6edf3; --muted: #9198a1; --line: #3d444d; --card: #151b23;
    --pass: #3fb950; --fail: #f85149; --review: #d29922;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 1100px; margin: 0 auto; padding: 24px 16px 48px; }
h1 { font-size: 22px; margin: 0 0 4px; }
h2 { font-size: 17px; margin: 32px 0 12px; }
.task { font-size: 17px; margin: 8px 0 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.meta { color: var(--muted); margin: 0 0 20px; overflow-wrap: anywhere; }
.verdict { font-size: 18px; font-weight: 600; margin: 0 0 16px; overflow-wrap: anywhere; }
.pass { color: var(--pass); } .fail { color: var(--fail); } .review { color: var(--review); }
ol, ul { padding-left: 22px; }
li { margin: 4px 0; overflow-wrap: anywhere; }
li .step-error { color: var(--muted); font-size: 13px; }
pre { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 12px;
  white-space: pre-wrap; overflow-wrap: anywhere; font: 13px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
code { font: 13px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
.shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; align-items: start; }
.shot { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 12px; margin: 0; }
.shot figcaption { font-size: 13px; margin: 0 0 8px; }
.shot img { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 4px; }
.none { color: var(--muted); font-style: italic; }
footer { margin-top: 40px; color: var(--muted); font-size: 13px; }
a { color: inherit; }
`;

function list(items: string[], ordered: boolean): string {
  const tag = ordered ? "ol" : "ul";
  return `<${tag}>${items.map((item) => `<li>${item}</li>`).join("")}</${tag}>`;
}

function stepsSection(input: IAgentHtmlInput): string {
  if (input.steps.length === 0) {
    return "";
  }
  return `<h2>The steps the agent took</h2>${list(
    input.steps.map(
      (step) =>
        `${escapeHtml(step.title)}${
          step.error === null
            ? ""
            : `<div class="step-error">${escapeHtml(
                stepFailedLine(step.error, step.retried)
              )}</div>`
        }`
    ),
    true
  )}`;
}

function checksSection(input: IAgentHtmlInput): string {
  const { checks } = input.outcome;
  return checks.length === 0
    ? ""
    : `<h2>Checks</h2>${list(
        checks.map((check) => escapeHtml(checkLine(check))),
        false
      )}`;
}

function notesSection(input: IAgentHtmlInput): string {
  const { notes } = input.outcome;
  return notes.length === 0
    ? ""
    : `<h2>Notes</h2>${list(notes.map(escapeHtml), false)}`;
}

function reportSection(input: IAgentHtmlInput): string {
  const { report } = input.outcome;
  return report === null
    ? ""
    : `<h2>The agent's report</h2><pre>${escapeHtml(report)}</pre>`;
}

function screenshotsSection(input: IAgentHtmlInput): string {
  const { screenshots } = input.outcome;
  if (screenshots.length === 0) {
    return `<h2>Screenshots</h2><p class="none">The agent took no screenshots.</p>`;
  }
  const figures = screenshots.map((shot) => {
    const source = input.screenshots.get(shot.name);
    const image =
      source !== undefined && JPEG_DATA_URI.test(source)
        ? `<img src="${source}" alt="${escapeHtml(
            shot.name
          )}" loading="lazy" />`
        : `<p class="none">This screenshot could not be read.</p>`;
    return `<figure class="shot"><figcaption><code>${escapeHtml(
      shot.name
    )}</code></figcaption>${image}</figure>`;
  });
  return `<h2>Screenshots</h2><div class="shots">${figures.join("")}</div>`;
}

/** The whole HTML page: one file, no requests. */
export function agentHtml(input: IAgentHtmlInput): string {
  const { outcome } = input;
  const meta = [
    input.url,
    input.device,
    ...(outcome.model === null ? [] : [outcome.model]),
    ...(outcome.spendUsd === null
      ? []
      : [`spent ${spendText(outcome.spendUsd)}`]),
    input.checkedAt,
    `nemo-qa ${input.version}`,
  ];
  const body = [
    `<h1>nemo agent</h1>`,
    `<p class="task">${escapeHtml(input.task)}</p>`,
    `<p class="meta">${meta.map(escapeHtml).join(" · ")}</p>`,
    `<p class="verdict ${VERDICT_CLASSES[outcome.verdict]}">${
      VERDICT_ICONS[outcome.verdict]
    } ${VERDICT_WORDS[outcome.verdict]}: ${escapeHtml(outcome.reason)}</p>`,
    stepsSection(input),
    checksSection(input),
    notesSection(input),
    reportSection(input),
    screenshotsSection(input),
    `<footer>Tested by the <a href="${NEMO_URL}">nemo</a> agent · <code>${escapeHtml(
      input.command
    )}</code></footer>`,
  ]
    .filter((part) => part !== "")
    .join("\n");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'" />`,
    `<title>${escapeHtml(`nemo agent: ${input.url}`)}</title>`,
    `<style>${STYLE}</style>`,
    "</head>",
    "<body>",
    "<main>",
    body,
    "</main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** The command a run is told by, in the footer: `npx nemo-qa agent <url> "<task>"`. */
export function agentCommand(url: string, task: string): string {
  return `npx nemo-qa agent ${url} ${JSON.stringify(task)}`;
}
