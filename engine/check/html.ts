import type { ICheckDevice, ICheckHtmlInput, ICheckReport } from "../types";

// `nemo check --report <file.html>`: the outcome as ONE file to send anyone: the table of pages and
// devices, each problem in plain words and each page's screenshot (JPEG data URIs), light or dark
// as the reader's system is. It asks for nothing over the network: its Content-Security-Policy
// allows only its own styles and data: images. Everything a site controls (paths, messages, the
// URL) is escaped; a screenshot is embedded only when it is a base64 JPEG data URI.

const NEMO_URL = "https://github.com/miroslaws8/nemo";
const JPEG_DATA_URI = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Text as HTML, safe inside an element or a quoted attribute. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? "");
}

/** The key of a page's screenshot on a device. */
export function screenshotKey(device: ICheckDevice, pathname: string): string {
  return `${device} ${pathname}`;
}

const DEVICE_NAMES: Record<ICheckDevice, (phoneDevice: string) => string> = {
  desktop: () => "Desktop",
  phone: (phoneDevice) => `Phone (${phoneDevice})`,
};

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #ffffff; --fg: #1f2328; --muted: #59636e; --line: #d1d9e0; --card: #f6f8fa;
  --pass: #1a7f37; --fail: #cf222e; --fail-bg: #ffebe9;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0d1117; --fg: #e6edf3; --muted: #9198a1; --line: #3d444d; --card: #151b23;
    --pass: #3fb950; --fail: #f85149; --fail-bg: #2d1214;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 1100px; margin: 0 auto; padding: 24px 16px 48px; }
h1 { font-size: 22px; margin: 0 0 4px; }
h2 { font-size: 17px; margin: 32px 0 12px; word-break: break-all; }
.meta { color: var(--muted); margin: 0 0 20px; word-break: break-all; }
.verdict { font-size: 18px; font-weight: 600; margin: 0 0 16px; }
.pass { color: var(--pass); } .fail { color: var(--fail); }
.table-wrap { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { border-bottom: 1px solid var(--line); padding: 8px 10px; text-align: left; }
td.mark { text-align: center; }
td.mark a { text-decoration: none; }
code { font: 13px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; word-break: break-all; }
.shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; align-items: start; }
@media (min-width: 760px) { .shots.both { grid-template-columns: 2fr 1fr; } }
h2 code { font-size: 16px; }
.shot { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 12px; }
.shot.bad { border-color: var(--fail); }
.shot h3 { font-size: 15px; margin: 0 0 8px; }
.shot ul { margin: 0 0 10px; padding: 0 0 0 18px; }
.shot li { background: var(--fail-bg); border-radius: 4px; padding: 2px 6px; margin: 4px 0; list-style-position: inside; }
.shot img { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 4px; }
.shot.phone img { max-width: 320px; margin: 0 auto; }
.shot .none { color: var(--muted); font-style: italic; }
.skipped { color: var(--muted); }
footer { margin-top: 40px; color: var(--muted); font-size: 13px; }
a { color: inherit; }
`;

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function anchorOf(index: number): string {
  return `shot-${index}`;
}

function verdict(report: ICheckReport): string {
  if (report.error !== null) {
    return `<p class="verdict fail">❌ nemo check could not run</p><p><code>${escapeHtml(
      report.error
    )}</code></p>`;
  }
  return report.ok
    ? `<p class="verdict pass">✅ No problems: ${plural(
        report.counts.checks,
        "check"
      )} passed</p>`
    : `<p class="verdict fail">❌ ${plural(
        report.counts.problems,
        "problem"
      )}: ${report.counts.passed} of ${plural(
        report.counts.checks,
        "check"
      )} passed</p>`;
}

function paths(report: ICheckReport): string[] {
  return [...new Set(report.pages.map((page) => page.path))];
}

function pageIndex(
  report: ICheckReport,
  device: ICheckDevice,
  pathname: string
): number {
  return report.pages.findIndex(
    (page) => page.device === device && page.path === pathname
  );
}

function table(report: ICheckReport): string {
  const header = report.devices
    .map(
      (device) =>
        `<th scope="col">${escapeHtml(
          DEVICE_NAMES[device](report.phoneDevice)
        )}</th>`
    )
    .join("");
  const rows = paths(report).map((pathname) => {
    const cells = report.devices.map((device) => {
      const index = pageIndex(report, device, pathname);
      const page = report.pages[index];
      if (page === undefined) {
        return `<td class="mark">–</td>`;
      }
      return `<td class="mark"><a href="#${anchorOf(index)}" title="${
        page.ok ? "passed" : plural(page.problems.length, "problem")
      }">${page.ok ? "✅" : "❌"}</a></td>`;
    });
    return `<tr><td><code>${escapeHtml(pathname)}</code></td>${cells.join(
      ""
    )}</tr>`;
  });
  return `<div class="table-wrap"><table><thead><tr><th scope="col">Page</th>${header}</tr></thead><tbody>${rows.join(
    ""
  )}</tbody></table></div>`;
}

function screenshot(
  input: ICheckHtmlInput,
  device: ICheckDevice,
  pathname: string
): string {
  const source = input.screenshots.get(screenshotKey(device, pathname));
  return source !== undefined && JPEG_DATA_URI.test(source)
    ? `<img src="${source}" alt="${escapeHtml(
        `${pathname} on ${DEVICE_NAMES[device](input.report.phoneDevice)}`
      )}" loading="lazy" />`
    : `<p class="none">No screenshot.</p>`;
}

function pageSection(input: ICheckHtmlInput, pathname: string): string {
  const { report } = input;
  const cards = report.devices.flatMap((device) => {
    const index = pageIndex(report, device, pathname);
    const page = report.pages[index];
    if (page === undefined) {
      return [];
    }
    const problems =
      page.problems.length === 0
        ? ""
        : `<ul>${page.problems
            .map(
              (problem) =>
                `<li><code>${escapeHtml(problem.message)}</code></li>`
            )
            .join("")}</ul>`;
    return [
      `<div class="shot ${device}${page.ok ? "" : " bad"}" id="${anchorOf(
        index
      )}"><h3>${page.ok ? "✅" : "❌"} ${escapeHtml(
        DEVICE_NAMES[device](report.phoneDevice)
      )}</h3>${problems}${screenshot(input, device, pathname)}</div>`,
    ];
  });
  return `<section><h2><code>${escapeHtml(
    pathname
  )}</code></h2><div class="shots${
    cards.length > 1 ? " both" : ""
  }">${cards.join("")}</div></section>`;
}

function skipped(report: ICheckReport): string {
  if (report.skipped.length === 0) {
    return "";
  }
  return `<h2>Not checked</h2><ul class="skipped">${report.skipped
    .map(
      (page) =>
        `<li><code>${escapeHtml(page.path)}</code>: ${escapeHtml(
          page.reason
        )}</li>`
    )
    .join("")}</ul>`;
}

/** The whole HTML page: one file, no requests. */
export function checkHtml(input: ICheckHtmlInput): string {
  const { report } = input;
  const devices = report.devices
    .map((device) => DEVICE_NAMES[device](report.phoneDevice))
    .join(" and ");
  const body = [
    `<h1>nemo check</h1>`,
    `<p class="meta">${escapeHtml(report.url)} · ${escapeHtml(
      input.checkedAt
    )} · ${escapeHtml(devices)} · nemo-qa ${escapeHtml(report.version)}</p>`,
    verdict(report),
    report.pages.length === 0 ? "" : table(report),
    ...paths(report).map((pathname) => pageSection(input, pathname)),
    skipped(report),
    `<footer>Checked by <a href="${NEMO_URL}">nemo</a> · <code>${escapeHtml(
      `npx nemo-qa check ${report.url}`
    )}</code></footer>`,
  ].join("\n");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'" />`,
    `<title>${escapeHtml(`nemo check: ${report.url}`)}</title>`,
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
