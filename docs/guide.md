# Guide

The full reference: the project and the CLI, CI, running tests, the QA Console (agent checks,
agent tests, the skill and test stores, the model proxy), configuration, AI, agent steps, writing a
test with AI, the test format, steps, setups, cleanup, templates, plugins and the Hermes agent
skills. Start with the
[README](../README.md).

## Branches and releases

- `main` holds the tests for what runs on **prod**; `develop` the tests for what runs on
  **staging** — the same split as the app's.
- A test for a new feature goes to `develop` together with the feature.
- When the app is released to prod, merge `develop` into `main` here as well, so prod is tested
  against its own features only.

## The project and the CLI

nemo is two npm packages, released together with one version: `nemo-qa` (the engine, the CLI
`nemo` and the skill framework) and `nemo-qa-console` (the [QA Console](#qa-console)). They need
Node.js 22 or newer. Your tests live in a **project**: a folder with `nemo.config.yaml` (a folder
with only `e2e.config.yaml` is read too, so an older checkout can migrate), anywhere — a
repository of its own, or a folder such as `qa/` in the app's repository. `nemo` finds it from
the current folder upward, so it works from any folder inside it; `NEMO_ROOT` names it
explicitly. Run anywhere else, every command but `init`, `check`, `agent`, `mcp`,
`install-browsers`, `report --dir`, `help` and `--version` says
`no nemo.config.yaml here or above (<folder>): run \`npx nemo init\`` and exits 1.

```bash
npm i -D nemo-qa                  # or pnpm add -D / yarn add -D
npx nemo init                     # writes the project here (questions; --yes takes the defaults)
npx nemo init --example           # …the demo project instead of an example test
npx nemo test                     # the default profile (smoke) on staging
```

What belongs to the project, and what to the package:

| In the project | What it is |
|---|---|
| `nemo.config.yaml` | environments, tiers, profiles, safety, cleanup ([Configuration](#configuration--nemoconfigyaml)) |
| `nemo.plugins.ts` | the app's own code: setups, cleanup gateways, the test user, steps, a sign-in ([Plugins](#plugins)) |
| `tests/`, `templates/`, `data/` | YAML tests, [templates](#templates--reusable-blocks-of-steps), test data |
| `hermes/skills/` | the project's [agent skills](#hermes-agent-skills) |
| `.env` | credentials and keys (git-ignored; `.env.example` lists them) |
| `.auth/`, `reports/`, `test-results/` | sessions, reports and traces of the runs (git-ignored: they hold session tokens) |
| `.nemo/schema/` | the editor's JSON Schemas (git-ignored; written when missing or stale) |

The package brings the rest: the engine, the steps, the scaffolds, Hermes's shared files
(`qa-shared.md`, `skill-template.md`, `qa-mark.js`, `skill-templates/`) and the demo. Nothing of
the app's lives in `node_modules`, so `npm update nemo-qa` upgrades it.

`nemo init` writes `nemo.config.yaml` (from its questions; with `--yes` a commented staging
environment to fill in), `nemo.plugins.ts` (commented, empty), `tests/smoke/example.test.yaml`,
`.env.example`, `tsconfig.json`, the `.gitignore` lines and `.vscode/settings.json` (the editor's
schemas for `tests/**/*.test.yaml`). It never overwrites a file: each one already there is kept
and listed, and a folder with a config under either name (`nemo.config.yaml`, or the older
`e2e.config.yaml`) keeps it: no second config is written to shadow it. It adds `nemo-qa` to `package.json` with the folder's own package manager (the
lockfile says which, else the one that ran it; it creates a `package.json` when there is none)
and installs Chromium; `--no-install` skips both. `--example` copies the demo (below) instead of
the example test and config; `--ci github` or `--ci bitbucket` also writes the CI files
([CI](#ci-github-actions)).

| Command | What it does |
|---|---|
| `nemo init [--example] [--ci github\|bitbucket] [--yes] [--no-install]` | makes this folder a nemo project (above) |
| `nemo check <url> [--pages n] [--device d \| --no-phone] [--no-desktop] [--ai] [--save dir] [--keep] [--open] [--report file.html] [--json file] [--markdown file] [--badge file] [--badge-svg file]` | checks any site's pages on a desktop and a phone, with no project or config ([nemo check](#nemo-check-any-site-no-config)) |
| `nemo agent <url> "what to check" [--path p] [--device d \| --desktop] [--fail-if text]… [--check question]… [--model id] [--budget usd] [--max-turns n] [--report file.html] [--save dir] [--keep]` | the AI agent tests any site's page as a person would, read-only, with no project or config ([nemo agent](#nemo-agent-the-ai-agent-on-any-site)) |
| `nemo mcp [--max-spend usd]` | an MCP server on stdio: coding agents (Claude Code, Cursor, VS Code, Windsurf) run check, agent and the project's tests ([nemo mcp](#nemo-mcp-nemo-for-your-coding-agent)) |
| `nemo install-browsers [--with-deps]` | installs the Chromium of the Playwright `nemo-qa` runs (what `nemo init` does; after `--no-install`, or when Playwright says the browser is missing) |
| `nemo env add` | adds an environment to the config (and its account to `.env`), with questions |
| `nemo test [Playwright's arguments]` | runs the tests: `--grep`, `--headed`, `--list`, …; `E2E_ENV`, `E2E_PROFILE` pick ([Run](#run)) |
| `nemo validate` | checks the config, tests, templates and skills offline |
| `nemo new <tier> <path> ["Suite"]` | a test file from the tier's scaffold ([New test from a scaffold](#new-test-from-a-scaffold)) |
| `nemo author [--env e] "what to check"` | AI writes a test ([Writing a test with AI](#writing-a-test-with-ai)) |
| `nemo sweep --env e [--apply] [--run <id>]` | finds (and deletes) leftover test data |
| `nemo schema` | writes the editor's JSON Schemas into `.nemo/schema/` |
| `nemo skills` | writes each Hermes skill's `SKILL.md` from its `skill.yaml` |
| `nemo ui [--env e] [--profile p]` | Playwright's UI mode for one environment |
| `nemo report [--dir folder]` | opens the last run's HTML report; `--dir` the one in a folder (`nemo check`'s), in or out of a project |
| `nemo console [--port p] [--check]` | the [QA Console](#qa-console) for this project |
| `nemo record` | a recording session for the QA console (the console starts it: NDJSON on stdin) |
| `nemo ci <command>` | what CI runs (below) |
| `nemo help`, `nemo --version` | |

| `nemo ci …` | What it does |
|---|---|
| `run [--no-wait]` | waits for the deploy, then runs the tests (`E2E_ENV`, `E2E_PROFILE`); with `QA_CONSOLE_INGEST_*` it takes the console's stored tests, waits for its turn and sends the run live |
| `validate` | `nemo validate`, then every environment × profile is listed (no browser, no credentials) |
| `sweep` | signs in and deletes leftover test data on each of `E2E_SWEEP_ENVS` (default `staging prod`) |
| `ingest wait\|follow\|report\|agents [--after-deploy]` | sends the run to the QA console; `agents` has it queue the environment's agent checks |
| `stored-tests` | fetches the console's stored tests for `E2E_ENV` into `reports/stored-tests` |
| `wait-for-deploy` | waits until `E2E_EXPECT_FRONTEND_BUILD` / `_API_BUILD` serve (`reports/ready.json`) |
| `notify-slack` | posts the run's outcome to `SLACK_WEBHOOK_URL` (failures; a success too with `E2E_NOTIFY_SUCCESS=true`) |
| `uses-agent` | exits 0 when the selected tests use `agent` steps, 1 when they do not |
| `install-hermes` | installs Hermes at the commit nemo-qa pins (cached) and prints its binary, for `QA_HERMES` |

**The demo.** `examples/demo` in nemo's repository (and in the package) is a project like
yours: the public landing of edplay.ai on a phone (environment `demo`: no `credentials`, so no
login and no data; `device: Pixel 7`), with its tests, a template, data and the skill
`qa-landing-mobile`. `npx nemo init --example` copies it into your folder; `npx nemo test` then
runs it with no `.env`. In nemo's repository it uses the working tree's packages (`link:../..`),
and `pnpm demo` builds them and runs it.

### nemo check: any site, no config

```bash
npx nemo-qa install-browsers                  # Chromium, once per machine
npx nemo-qa check https://your-site.com       # anywhere: no project, no config, no .env
```

`nemo check <url>` runs nemo on any site in one command. It opens the start page in Chromium on a
desktop screen and takes the links of the same site (`www.` and the bare domain are one site),
the navigation's first (`nav`, `header`, `footer`, `[role=navigation]`), then the rest in the
page's order. Hashes and queries are dropped and each path counts once; files (`.pdf`, `.zip`,
images…), `mailto:`, `tel:`, `javascript:`, sign-out paths and `/api/` paths are skipped. It goes
no deeper than the start page: the start page plus up to `--pages - 1` more (10 in all by default,
at most 50). A page that redirects to another origin is listed as not checked.

It then writes a nemo project for those pages into a temporary folder and runs it through the
engine like `nemo test`, desktop first, then phone (`--device`, default `Pixel 7`). Each page is
one test that only opens it (`goto`); on the phone it also checks that nothing scrolls sideways
(`expect_fits_width`). Every test ends with the error check, here with the monitor's
`console_errors` and `site_errors` on: an error page or message, errors in the console and
uncaught exceptions, and 4xx/5xx answers of the site's own origin. It is read-only (no clicks, no
typing, no forms), loads two pages at a time, retries nothing and keeps Playwright's own User-Agent.
Run inside a project, it ignores the project.

```
nemo check: https://example.com
  ✓ desktop  /
  ✗ desktop  /blog     404 GET /assets/hero.webp (+1 more)
  ✓ phone    /
  ✗ phone    /pricing  The page is 96px wider than the window (412px), so it scrolls sideways. …

2 problems: 2 of 4 checks passed (2 pages).
Report: npx nemo-qa report --dir nemo-check-report/desktop
        npx nemo-qa report --dir nemo-check-report/phone
```

It prints a line per page and device (`✓`, or `✗` with the first problem in plain words), the
counts, and how to open the HTML reports, one per device, which it leaves in
`./nemo-check-report/` (replaced on the next check); `--open` opens one (the first device with a
problem) when it is done. The exit code is 0 with no problems, 1 with problems, 2 for bad input
(not a web address, a start page that does not load, no Chromium).

| Option | What it does |
|---|---|
| `--pages n` | how many pages, the start page included (default 10, 1–50) |
| `--device "Galaxy S24"` | the phone the phone run emulates (a Playwright device Chromium runs, e.g. `Pixel 9`; default `Pixel 7`) |
| `--no-phone`, `--no-desktop` | leave a run out |
| `--ai` | also asks the AI judge whether anything on each page looks broken (`ai_check`), with `QA_AI_OPENAI_KEY` or `QA_AI_ANTHROPIC_KEY` set; without either it says so and asks nothing |
| `--save dir` | also writes the project it made into `dir`, like `nemo init` (never overwrites a file; adds `nemo.plugins.ts`, `.gitignore`, `.env.example`, `.vscode`, and a `package.json` naming `nemo-qa` of its own version, not installed) |
| `--keep` | keeps the temporary project and prints where it is |
| `--open` | opens the HTML report at the end |
| `--report file.html` | also writes ONE self-contained HTML file to send anyone: the table of pages and devices, each problem, and each page's screenshot on each device (JPEG, at most 900px wide, embedded: a few MB for ten pages; no request leaves the file; light or dark as the reader's system is) |
| `--json file` | also writes the outcome as JSON (below) |
| `--markdown file` | also writes it as Markdown, the body of a pull request's comment ([On every pull request](#nemo-check-on-every-pull-request)) |
| `--badge file` | also writes a [shields.io endpoint](https://shields.io/badges/endpoint-badge) JSON: `nemo check` · `passing` (green), `3 problems` (red) or `failed` (grey: it could not run) |
| `--badge-svg file` | the same badge as a small SVG of its own (no web font, no shields.io) |
| `--report-url url` | where the HTML reports can be opened (a CI run's page): the Markdown links it |

`--json` writes `{version, url, baseUrl, ok, error, devices, phoneDevice, pages, skipped, counts,
reportDirs, reportUrl}`: a row per page and device in `pages` (`{path, device, ok, problems}`,
every problem `{kind, message}`, `kind` one of `request`, `console`, `exception`, `error-page`,
`left-site`, `layout`, `not-run`, `other`), the pages found but not checked in `skipped`
(`{path, reason}`), and `counts` (`{pages, checks, passed, problems}`). A check whose start page
does not load still writes both files, with `error` saying why, and exits 2.

The saved project has one environment, `site` (the origin the start page landed on, no
`credentials`), a read-only tier and a profile per device: `desktop` runs tier `smoke`
(`tests/desktop.test.yaml`), and `phone` runs tier `phone` (`tests/phone.test.yaml`, which adds
`expect_fits_width`) with the profile's `device`. `cd dir && npm install && npx nemo test` runs
the desktop profile (the default), and `E2E_PROFILE=phone npx nemo test` the phone. From there it
is a project like any other: add tests, an environment with an account, CI.

### nemo check on every pull request

The GitHub Action `miroslaws8/nemo/check` (this repository's `check/`, served from GitHub, not
in the npm package) runs `nemo check` on a pull request's preview deployment and comments on the
pull request with what is broken; the next run updates the same comment.

```yaml
- uses: miroslaws8/nemo/check@v0
  with:
    url: ${{ steps.deploy.outputs.url }}   # required
    pages: 10                               # optional; device, phone, desktop too
    comment: true                           # default: comment when there is a pull request
    fail-on-problems: true                  # default
```

It sets up Node 22, installs Chromium (`install-browsers --with-deps` on Linux), runs `nemo
check <url> --json --markdown --report-url <the run's page>` in a folder under `$RUNNER_TEMP`,
uploads the reports as the artifact `nemo-check-report` (`nemo-check.html`, the one-file
report of `--report`, and Playwright's), and posts the Markdown, its report link pointing at the artifact
(`check/comment.mjs`, plain Node and the REST API with the job's token). The pull request is the
event's, else the open one with the deployed commit (`deployment_status`, as Vercel's previews
send), else the `pull-request` input. The Markdown also goes to the job summary on every run;
without `pull-requests: write`, or on a fork's pull request, the action warns and the summary is
the outcome. Then the step fails on problems (unless `fail-on-problems: false`), and always when
the check could not run. Outputs: `problems`, `ok`, `report-artifact`. It runs the `nemo-qa`
version it was released with (`version` picks another, e.g. `latest`): `pnpm release` sets that
default in `check/action.yml`. With `badge: true`, a push to the default branch commits the badge
(`--badge`, `--badge-svg`) to the branch `nemo-badges` (`badge-branch`; made with no history when
missing) through the git data API (`check/badge.mjs`; needs `contents: write`, else a warning) and
puts the README line in the job summary. Vercel and Netlify workflows, every input:
[check/README.md](../check/README.md).

### nemo agent: the AI agent on any site

```bash
export OPENAI_API_KEY=…            # or ANTHROPIC_API_KEY; QA_AI_OPENAI_KEY / QA_AI_ANTHROPIC_KEY work too
npx nemo-qa agent https://your-site.com "check the pricing page reads well on a phone" --path /pricing
```

`nemo agent <url> "<task>"` hands one page of any site to the AI agent, with no project or config:
the same inline [agent step](#agent-steps) a YAML test has, in a project it writes into a temporary
folder and runs through the engine like `nemo test`. The project has one environment, `site` (the
URL's origin, no `credentials`; the phone as its `device`), the tier `ai` with `agent: true`, the
`ai` section and one test: `goto` the start path (`--path`, else the URL's own), then
`agent: { do: <task>, fail_if, checks, safety: read_only }`. Run inside a project, it ignores it.

```
nemo agent: https://edplay.ai/pricing on a phone (Pixel 7), gpt-6-luna, at most $0.50
Opening the page and starting the agent…
  0:09  $ cat ~/.hermes/qa-shared.md
  0:11  Inspect the test's current pricing page
  0:25  Capture the complete mobile pricing page while checking overflow
  0:36  Look at 02-pricing.png: Check this viewport of the pricing page on a 412px-wide phone for …
  …
  1:37  Disambiguate numeric pricing from visible server-error messages

PASS: nothing in fail_if happened

Spent about $0.02 on gpt-6-luna.
Screenshots: nemo-agent-report/01-pricing.png
             …
Report: report.html
```

While the agent works it prints a line per step (the steps the console shows), then PASS or FAIL
and why (the `fail_if` case it hit, or "nothing in fail_if happened"), each check's verdict, its
other findings as notes (its `WARNING:` lines, what the write guard blocked; a check answered
"no" is a ✗ under its checks, never a failure: only `fail_if` fails), what it spent and where its screenshots are: `./nemo-agent-report/` (replaced on the
next run), with the marks the agent drew on what is wrong. **Read-only, always:** the engine's
write guard aborts every request of the page that is not a read (`read_only`, as for any agent
step); no option allows writes. One agent and one browser; the agent's own limits stay the
engine's (60 turns, 15 minutes and a minute's grace).

| Exit code | When |
|---|---|
| 0 | PASS |
| 1 | FAIL: the agent's `RESULT: FAIL`, or the test failed after the agent passed (the error check) |
| 2 | bad input, no key, no Hermes, or the start page does not load |
| 3 | the agent did not run, did not finish, was not sure of a check (`unsure`, no verdict) or spent more than `--budget`: never a silent 0 |

| Option | What it does |
|---|---|
| `--path /pricing` | the page to start on (default: the URL's own path) |
| `--device "Galaxy S24"`, `--desktop` | the phone it emulates (default `Pixel 7`, a device Chromium runs), or the engine's desktop screen (1440×900) |
| `--fail-if "a price is cut off"` | what fails it, once per case; default: the engine's (an error, 404 or 5xx, cut-off or overlapping text, a broken image, sideways scrolling) |
| `--check "Is every price readable?"` | a yes/no question it answers on a screenshot of its own, once per question |
| `--model id` | `gpt-6-luna` (OpenAI's default), `claude-haiku-5-5` (Anthropic's default) or `claude-sonnet-5-5`: the model picks the key it needs |
| `--budget 0.50` | what the run may spend, in dollars (default 0.50, at most 10): the engine's run budget. It is enforced while the agent runs: what Hermes has spent is read as it goes (its home's sessions), and once it reaches the budget Hermes is stopped (the model call under way may end a little past it); the result is then exit 3, "stopped at the budget", never PASS |
| `--max-turns 60` | the most turns the agent takes (Hermes's `max_turns`, 5 to 200) |
| `--report file.html` | ONE self-contained HTML file: the task, the URL, the device, the model, the verdict and the spend, the steps, the checks, the notes, the agent's report and every screenshot (JPEG, at most 900px wide, embedded; no request leaves the file) |
| `--save dir` | also writes the project it made into `dir`, as `nemo check --save` does (never overwrites a file): the agent's test as `tests/ai/agent.test.yaml` |
| `--keep` | keeps the temporary project and prints where it is |
| `--crystallize [file.test.yaml]` | once the agent passes, turns what it did into a YAML test, verified by a plain run ([Crystallized tests](#crystallized-tests-the-agent-explores-the-tests-guard)): into the file named (never over one that is there), else `--save`'s `tests/agent/`, else the project you run it in (when it has the tier `ai` and an environment on that site), else `./nemo-crystallized/` |

**The model and its key.** With `OPENAI_API_KEY` (or `QA_AI_OPENAI_KEY`) it runs `gpt-6-luna`,
else with `ANTHROPIC_API_KEY` (or `QA_AI_ANTHROPIC_KEY`) `claude-haiku-5-5`; OpenAI when both are
set. The generated config names the `QA_AI_*` variable; the key reaches Hermes the agent step's
way, in its Hermes home's `.hermes/.env` (0600) for the chat's length, never on a command line, in
the report or in Hermes's environment. The spend is the model's list price for the tokens Hermes
reports; the budget is checked as the engine checks a run's budget, before the agent starts, and
the spend again after it (Hermes is not stopped in the middle of a step).

**Hermes.** The first of: `QA_HERMES`, `QA_CONSOLE_HERMES` (nemo's image), `hermes` or `qa-hermes`
on the PATH, nemo's cache (`~/.cache/nemo-hermes/<commit>`, `QA_HERMES_CACHE`). With none, it
says so and installs the commit nemo-qa pins into the cache, as `nemo ci install-hermes` does
(once: about two minutes and 2.4 GB; its progress on stderr); that needs Linux or macOS, git, curl and
Python 3.11+. Without them it stops with exit 2 and names the way out, nemo's image, which has
Hermes:

```bash
docker run --rm -e OPENAI_API_KEY ghcr.io/miroslaws8/nemo-console:<version> nemo agent https://your-site.com "check the pricing page reads well on a phone"
```

`--save ./qa` keeps the test to run again: `cd qa && npm install`, the key in `.env` as
`QA_AI_OPENAI_KEY` (or `QA_AI_ANTHROPIC_KEY`), then `QA_HERMES=<hermes> npx nemo test`. From there
it is a project like any other.

### nemo mcp: nemo for your coding agent

```bash
claude mcp add nemo -- npx -y nemo-qa mcp                             # Claude Code
claude mcp add nemo -e OPENAI_API_KEY=sk-… -- npx -y nemo-qa mcp      # …and nemo_agent
```

`nemo mcp` is an [MCP](https://modelcontextprotocol.io) server on stdio (server name `nemo`, the
package's version): a coding agent (Claude Code, Cursor, VS Code, Windsurf) calls nemo's tools
itself, on a local dev server (`http://localhost:3000`) or a preview URL, reads what is broken,
with screenshots, and fixes the code. Its stdout carries the protocol's messages only; what it
and the runs it starts say goes to stderr (the client's MCP log). It needs no project; the
project tools work in the folder the client starts it in (or the nearest one above with a
config), or in their `project`. Cursor (`.cursor/mcp.json`) and Windsurf
(`~/.codeium/windsurf/mcp_config.json`) take
`{"mcpServers": {"nemo": {"command": "npx", "args": ["-y", "nemo-qa", "mcp"], "env": {"OPENAI_API_KEY": "…"}}}}`;
VS Code (`.vscode/mcp.json`) the same under `"servers"`, with `"type": "stdio"` (an `${input:…}`
keeps the key out of the file). The [README](../README.md#use-it-from-your-coding-agent) has each
one in full. Chromium must be there once: `npx nemo-qa install-browsers`.

| Tool | Inputs | What it returns |
|---|---|---|
| `nemo_check` | `url`, `pages` (10, at most 50), `phone` (true), `desktop` (true), `device` (`Pixel 7`) | `nemo check`'s outcome as Markdown (the table and what is wrong, as the pull request comment has it), the same as JSON in the structured content (the `--json` report, its report folders absolute, plus `htmlReport`), and the path of the one-file HTML report with every page's screenshot. No key, no cost |
| `nemo_agent` | `url`, `task`, `path`, `device` (`Pixel 7`) or `desktop` (false), `fail_if` ([]), `checks` ([]), `budget_usd` (0.50: the agent is stopped once it has spent it), `max_turns` (60), `crystallize` (false) | the verdict (`pass`, `fail`, `review`: not sure, did not finish or over the budget; `error`: the start page failed) and why, each check's answer, the notes, the spend, the HTML report's path, what the server may still spend, and up to 3 of the agent's screenshots as images (JPEG, at most 900 px wide), the marked ones first; with `crystallize`, the [crystallized test](#crystallized-tests-the-agent-explores-the-tests-guard)'s YAML and its file in the call's folder (`nemo-crystallized/`), or why there is none |
| `nemo_test` | `grep`, `env`, `profile`, `project`, `allow_prod` (false) | passed, failed, flaky and skipped; each failed test with the YAML `file:line` of the step that failed (a template's, when it failed inside one), the step and its error, shortened; the HTML report's path |
| `nemo_list_tests` | `project` | the suites and tests with their tier and tags, the environments (guarded ones marked) and the profiles: what `grep`, `env` and `profile` can be |
| `nemo_validate` | `project` | `nemo validate`: valid or not, each problem with the `file:line` it is about, and what each environment and profile runs |

Every tool is the command's own code: `nemo_check` and `nemo_agent` run what `nemo check` and
`nemo agent` run (their read-only projects, in a temporary folder), and their reports go into a
folder per call under the system's temporary folder (`nemo-mcp-<uid>/`, the user's own: 0700),
which the answers name; `nemo_agent`'s crystallized test goes into that call's folder too
(`nemo-crystallized/`), never into a project the server's environment or a folder above names.
`nemo_test`, `nemo_list_tests` and `nemo_validate` read the project in a process of their own
each time, so a test the coding agent just edited is the one that runs.

- **Long calls.** `nemo_check`, `nemo_agent` and `nemo_test` send their progress lines (the
  pages and devices, the agent's steps, each test) as MCP progress notifications when the client
  asks for them, and run one at a time: a second call waits for the first, or answers busy after
  10 minutes. A call the client cancels stops its Playwright and Hermes. A client's own tool
  timeout may be shorter than a long run (Claude Code: `MCP_TOOL_TIMEOUT`, in milliseconds).
- **The model key.** `nemo_agent` uses `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` (or `QA_AI_OPENAI_KEY`,
  `QA_AI_ANTHROPIC_KEY`) from the server's environment: the `env` of its entry in the client's
  config. Without one it answers an error saying where to put it; the other tools need none. No
  key (nor any variable named `…KEY`, `…TOKEN`, `…SECRET` or `…PASSWORD`) ever appears in an answer.
  Hermes is found as `nemo agent` finds it (installed into nemo's cache the first time).
- **Spend.** One server process spends at most `--max-spend` dollars on `nemo_agent` in all
  (default 2.00): each call's `budget_usd` is capped by what is left, and the agent is stopped
  once it has spent its call's budget (the model call under way may end a little past it; the
  verdict is then `review`). What each call spent is counted, a cancelled or failed call's too
  (what its Hermes had spent when it stopped), and once the limit is spent the tool answers an
  error until the server restarts.
- **Ending.** A cancelled call stops its Playwright and its Hermes (its process group of its own):
  SIGINT, then SIGKILL. When the server ends (the client closes stdin, SIGTERM, SIGINT), every
  Hermes its runs started is interrupted, its key file removed and its gateway stopped, then
  killed if it is still there, before the server exits.
- **prod.** `nemo_test` runs a `guarded` environment, or one named `prod`/`production`, only with
  `allow_prod: true`: a coding agent never reaches prod by accident. The project's own tests may
  create test data on their environment (and clean it up), as `nemo test` does.
- **Addresses.** `url` is taken as `nemo check` takes it (`example.com` is `https://example.com`);
  one with credentials in it (`https://user:password@…`) is refused, and says so.

`server.json` at the repository's root is nemo's entry in the official
[MCP Registry](https://registry.modelcontextprotocol.io) (`io.github.miroslaws8/nemo`, the npm
package `nemo-qa` with the argument `mcp`); `package.json`'s `mcpName` proves the package is
nemo's. `pnpm release` sets its versions with the others.

## CI (GitHub Actions)

`npx nemo init --ci github` writes three workflows into `.github/workflows/`. Each installs the
project's packages with its package manager and calls `npx nemo ci …` on the Playwright image of
the `@playwright/test` that `nemo-qa` pins (`nemo validate` checks the image's version in every
workflow and in `bitbucket-pipelines.yml`).

| Workflow | Started by | What it runs |
|---|---|---|
| `nemo validate` (`nemo-validate.yml`) | every push to `main` / `develop`, every pull request | `nemo ci validate` (no browser run) |
| `nemo` (`nemo.yml`) | the app's deploys through the API, or Run workflow | `nemo ci run` on `environment` with `profile`, then `nemo ci notify-slack` |
| `nemo` on its schedule | hourly, once `NEMO_SCHEDULES` is `true` | profile `smoke` on prod (the prod monitor) |
| `nemo sweep` (`nemo-sweep.yml`) | daily once `NEMO_SCHEDULES` is `true`, or Run workflow | `nemo ci sweep`: leftover test data on staging and prod |

- **Secrets** (Settings → Secrets and variables → Actions): `QA_STAGE_EMAIL`,
  `QA_STAGE_PASSWORD`, `QA_PROD_EMAIL`, `QA_PROD_PASSWORD`, `QA_AI_OPENAI_KEY` /
  `QA_AI_ANTHROPIC_KEY` (the models of the [AI judge](#ai) and of [agent steps](#agent-steps),
  once a test uses `ai_check` or `agent`), `SLACK_WEBHOOK_URL` (optional), and
  `QA_CONSOLE_INGEST_URL` / `QA_CONSOLE_INGEST_TOKEN` to follow the run live in a server console
  (optional). **Variable** `NEMO_SCHEDULES=true` turns the schedules on; without it they are
  skipped, so a fork without an app to test stays quiet.
- A `nemo` job runs in the GitHub environment named like the test environment (`staging`,
  `prod`): give `prod` required reviewers there to guard it, and keep its secrets there if you
  like.
- The app's deploy pipeline starts a run once its deploy is out; `nemo ci run` waits until the
  expected build serves (`nemo ci wait-for-deploy`):
  ```bash
  gh workflow run nemo.yml -R <owner>/<repo> -f environment=staging \
    -f expect_frontend_build=<tag> -f expect_api_build=<tag>
  ```
  (or `POST /repos/<owner>/<repo>/actions/workflows/nemo.yml/dispatches` with a token that may
  run workflows).
- Results: the job's Slack message on failure (on success too after a prod deploy), and the HTML
  report, traces and results in the run's artifact `nemo-<env>-<run>` (14 days).
- A run whose tests use `agent` installs Hermes Agent first, into a cached folder
  ([Agent steps](#agent-steps) → In CI); the others install nothing.
- Not on GitHub Actions yet: the QA console's CI pages and the scheduled agent checks. The
  console reads Bitbucket Pipelines only.

nemo's own repository runs only the demo this way (`.github/workflows/e2e.yml`, by hand), with
`nemo-qa` built from the commit.

## CI (Bitbucket Pipelines)

`npx nemo init --ci bitbucket` writes `bitbucket-pipelines.yml`, which runs the tests against the
deployed environments through `npx nemo ci …`.

| Pipeline | Started by | What it runs |
|---|---|---|
| `custom: e2e-staging` | the app's staging deploys (branch `develop`), or Run pipeline | profile `post-deploy` (or `smoke`) on staging |
| `custom: e2e-prod` | prod deploys (branch `main`), or Run pipeline | profile `post-deploy` on prod; a green run is reported too |
| `custom: e2e-prod-monitor` | a Schedule on `main` | profile `smoke` on prod |
| `custom: e2e-sweep` | a daily Schedule on `main` | `nemo ci sweep`: leftover test data on staging and prod |
| `custom: agent-checks-staging` / `agent-checks-prod` | a Schedule (`develop` / `main`) | has the QA console run the environment's agent checks (QA Console → Agent checks) |
| every push / pull request | automatically | `nemo ci validate` (no browser run) |

- Before the tests, `nemo ci run` waits (up to 15 minutes) until the frontend's
  `/version.json` and the API's `/api/health` report the build passed in
  `E2E_EXPECT_FRONTEND_BUILD` / `E2E_EXPECT_API_BUILD`. If a newer build is already serving, the
  run is skipped: that build's own run tests it. `nemo ci run --no-wait` waits for nothing.
- Results: the pipeline's Tests tab (JUnit), the HTML report in the artifacts, and a Slack
  message for every failure (`nemo ci notify-slack`).
- Secured repository variables: `QA_STAGE_EMAIL`, `QA_STAGE_PASSWORD`,
  `QA_PROD_EMAIL`, `QA_PROD_PASSWORD` (the QA accounts), `QA_AI_OPENAI_KEY` /
  `QA_AI_ANTHROPIC_KEY` (the models of the [AI judge](#ai) and of [agent steps](#agent-steps),
  once a test uses `ai_check` or `agent`) and `SLACK_WEBHOOK_URL`. An e2e step whose tests use
  `agent` installs Hermes Agent first (the `hermes` cache keeps it).
- The app's deploy pipelines start a run with `atlassian/trigger-pipeline` (`REPOSITORY`: the
  test project's repository, `CUSTOM_PIPELINE_NAME: e2e-staging` or `e2e-prod`, the expected
  build in `PIPELINE_VARIABLES`), using a repository access token of it with Pipelines write
  access.
- After a deploy it tested, an e2e step has the QA console run the environment's agent checks
  (`nemo ci ingest agents --after-deploy` in its after-script; the prod monitor runs none).
  For checks on a schedule too, add a Schedule per environment in Bitbucket: the repository's
  **Pipelines** → **Schedules** (top right) → **New schedule**, branch `develop` with the pipeline
  `agent-checks-staging` (or `main` with `agent-checks-prod`), hourly, daily or weekly; the
  pipeline must be in that branch's `bitbucket-pipelines.yml`. Both need the console's repository
  variables (CI runs live, below).

## Run

In the project (any folder inside it), with the packages installed:

```bash
npx nemo test                                                  # default profile (smoke) on staging
E2E_PROFILE=post-deploy npx nemo test                          # everything, as after a deploy
E2E_ENV=prod E2E_PROFILE=smoke npx nemo test                   # another environment
E2E_PROFILE=post-deploy npx nemo test --grep "Hero"            # narrow a profile by name or @tag
npx nemo test --list                                           # what would run, without running it
npx nemo env add                                               # add an environment (nemo.config.yaml + its account in .env)
npx nemo author --env demo "the menu leads to the pricing" --save   # AI writes a test (Writing a test with AI)
npx nemo report                                                # HTML report: each step + its screenshot
npx nemo ui                                                    # UI mode: watch, stop and re-run tests live
npx nemo ui --profile post-deploy                              # …with every tier (--env prod needs --confirm prod)
npx nemo validate                                              # offline check of config, tests, templates, skills
npx nemo skills                                                # Hermes skills: each SKILL.md from its skill.yaml
npx nemo new regression orders/checkout "Order — check out"    # new test file from the tier's scaffold
npx nemo sweep --env staging                                   # list leftover test data (dry run)
npx nemo sweep --env staging --apply                           # …and delete it
npx nemo sweep --env staging --run <run id>                    # one run's data, whatever its age
```

`nemo test` runs Playwright Test from `nemo-qa`'s own `@playwright/test` with the package's
config, in the project: reports, traces and `.auth/` land in the project, whichever folder inside
it you start from. With pnpm, `pnpm exec nemo …` works the same; arguments go without `--`.

## QA Console

A web app to start runs, watch them as they go, stop and retry them, and look at earlier ones:
on this Mac (`local` mode), or for the team on a server (`server` mode: people sign in with their
app account; see Console settings and Sign-in and roles below).

For the people who use it in the browser, [the console's help](console-help.md) explains it in
plain words (QA, no terminal); the console shows the same page at `/help`.

```bash
npx nemo console               # → http://127.0.0.1:7357, for this project
npx nemo console --port 7400   # another port
npx nemo console --check       # starts, answers /api/health, loads the plugins and exits (0: it works)
```

The console is the package `nemo-qa-console`. `nemo console` starts the one of exactly the
installed `nemo-qa`'s version: the project's own when it has it (`npm i -D nemo-qa-console`),
otherwise through `npx -y nemo-qa-console@<version>`. It hands the console the project
(`QA_CONSOLE_PROJECT`), whose config, `.env` and plugins it reads, and whose working tree its
local runs test. `--check` picks a free port unless `--port` names one, and loads the project's
`nemo.plugins.ts` as the console's own code does (cleanups, recordings), so a plugin that does not
load fails the check. The console's engine is its own `nemo-qa` (npx's copy, or the project's):
whatever a plugin imports as `nemo-qa`, `nemo-qa/internal/…` or `@playwright/test` is that
engine's, never a second copy from the project's `node_modules` (on Node older than 22.15, only
for a plugin loaded through `require`: a `.ts` or a CommonJS `.js`). The console keeps
everything in files (the project's `reports/runs/`, or the data folder of a server console), no
database.

Developing the console itself, in nemo's repository: the server (`console/server`) is a NestJS
application with its own `package.json`, run from source through SWC; the web app
(`console/web`) is Vue 3; both read the same HTTP contract (`console/shared/api.ts`).

```bash
pnpm console:setup       # once, and after package changes: the server's and the web app's packages, the web build, the demo
pnpm console             # → http://127.0.0.1:7357, on examples/demo (QA_CONSOLE_PROJECT for another project)
pnpm console:dev         # next to pnpm console: the web app with hot reload, http://127.0.0.1:7358
pnpm console:check       # the server's types and the web app's (vue-tsc), and a build of the web app
pnpm --dir console/server start:dev         # instead of pnpm console: restarts on server changes
```

- **The frame:** a sidebar on the left, no header: **New run** (key `C`), **Runs**, **CI** (once
  Bitbucket is set up) and **Tests** (YAML and agent tests), then each environment with what goes
  on it now. At the foot are the user menu (a server console), the connection notice and the
  theme: System, Light or Dark. Below the `md` width the sidebar is a sheet the page bar opens.
- **Runs** is the home page: the runs list under a strip with one cell per environment (what goes
  there now, with `done / total` while tests run, or its last run, and the latest CI pipeline).
  A cell opens its run. An environment in the sidebar filters the list to it (`/?env=<name>`);
  the strip then shows only that environment, with its **New run**. **All** / **Failed** narrows
  the list. There is no Environments page.

- **A run** is `nemo test` with a folder of its own, `reports/runs/<run id>/`
  (`QA_CONSOLE_DATA_DIR`; see `E2E_RUN_DIR` above): its events, log, HTML report, traces and the
  latest screenshot of each test. The console keeps the newest 30 runs (`QA_CONSOLE_KEEP_RUNS`)
  and deletes the older folders.
- **While it goes:** a run's page has its actions in the title bar (a **⋯** menu on a narrow
  screen), its properties beside the tabs and, for a run of tests, above the tabs the counts and
  what each worker runs now (the test, its YAML step with `file:line`, the last screenshot). The tabs are
  **Summary**, **Tests** and **Log**; an agent check has **Check** (instead of Tests) and **Log**,
  no Summary, and a test written with AI **Test** and **Log**. Tests: every test with its steps
  and errors next to the YAML they point at. Log: the output.
- **Summary** (a run of tests; a run's page opens on it when the run is already over, and one
  that ends while you watch stays on its tab): what failed, grouped by cause (the error's first
  line and the element it names), the slowest tests and steps, and a timeline of what each worker
  ran; any test there opens in **Tests**. Playwright's HTML report stays for traces
  (**Open report**).
- **One run or cleanup per environment at a time:** every one there uses the same QA account.
  Another run on that environment waits in a queue, a cleanup is refused until the environment is
  free; at most two runs go at once (`QA_CONSOLE_MAX_ACTIVE_RUNS`).
- **Stop** lets the tests delete their data first (`cleanup.on_interrupt`). After 3 minutes, or
  with **Force stop**, the browsers are killed; **Clean up** then removes what the run left (the
  same as `nemo sweep --run <run id>`).
- **Retry:** the failed tests (of a stopped run: the ones that did not finish), all tests again,
  or one test. A retry is a new run that links to the one it repeats; a retry of AI tests can
  skip the smoke tier they wait for.
- **Banners:** the API's rate limit (429: the run waits it out and goes on, slower) and the QA
  account's session ending — someone logged out of the account, which ends all of its sessions,
  so the tests that follow fail. Keep the QA account logged in while tests run. The tests report
  both as they happen (`engine/notices.ts`).
- **Prod** (`guarded: true`) asks for its name before a run, a retry or a cleanup.
- **When the console stops:** on this Mac runs are processes of their own: they keep going, and
  the console follows them again when it starts. In `server` mode it stops them first (as **Stop**
  does, so the tests delete their data), takes no new work meanwhile and exits once they are done;
  a second Ctrl+C or SIGTERM kills them at once. Queued runs wait for the next start.
- The console answers only at its own address (the Host) and takes changes only from its own
  pages (the Origin).
- **CI** (**CI** in the sidebar, `/ci`): the Bitbucket pipelines `e2e-staging`, `e2e-prod`,
  `e2e-prod-monitor` and `e2e-sweep`. A pipeline's page (`/ci/<build number>`) shows its steps as
  a track, the log while they go, and once a step is over its test report (**Tests** / **Log**)
  with the failed tests and their errors. **Stop**, **Run again** (the same pipeline and
  profile, testing what is deployed now instead of waiting for a deploy) and **Clean up**
  (`nemo sweep --run <build number>`). The strip on Runs and New run say when CI is running on
  an environment (the sidebar's dot follows the console's own runs): both use the same QA account
  and its API limit.
- CI needs the repository and a repository access token: in Bitbucket, the repository's **…** →
  **Settings** → **Security** → **Access tokens** → **Create access token**, with the permissions
  **Pipelines: Read** and **Pipelines: Write** (the token is shown once). Put both in the
  project's `.env` as `QA_CONSOLE_BITBUCKET_REPOSITORY=<workspace>/<repository>` and
  `QA_CONSOLE_BITBUCKET_TOKEN=…`, and start the console again. The token stays in the
  console's server; the console asks Bitbucket only while one of its pages is open (every 20 s
  while a pipeline goes, every 5 minutes otherwise) to stay well under Bitbucket's limit of about
  1,000 requests an hour.
- **CI runs live** (a server console): with `QA_CONSOLE_INGEST_URL` (the console's address) and
  `QA_CONSOLE_INGEST_TOKEN` (one of its `QA_CONSOLE_INGEST_TOKENS`) among the repository's
  variables, an e2e step sends its run to the console as it goes (`nemo ci ingest`, started by
  `nemo ci run`): it shows in the run list as **CI** `b<build number>` (`-2`, `-3` for a rerun of the
  step), with its tests, steps, errors and, while someone watches, its step screenshots; its
  report comes when the step ends. The console checks with Bitbucket that the pipeline is running
  (so it needs `QA_CONSOLE_BITBUCKET_TOKEN` too) and keeps the place in the stream: after a
  restart the step sends the rest again. A run whose events stop ends 2 minutes after its pipeline,
  as the pipeline ended; one that has sent nothing for 15 minutes says so on its page (the step
  lost the console, or hangs: Bitbucket shows which). Stop, run again and clean up it from its
  pipeline's page. A console that is down or refuses never fails the step. The newest 30 CI runs
  are kept, apart from the console's own.
- **CI and the console take turns** on an environment (the same QA account): before its tests an
  e2e step asks the console for its environment (`nemo ci ingest wait`) and waits while a run
  of the console's own goes there — up to 20 minutes, and not at all when the console does not
  answer for 30 s. From that moment until the CI run ends, the console's runs on that environment
  wait their turn (a cleanup is refused). An operator may start a run **alongside CI** in New run
  instead of waiting.

### Agent checks

**New run** (the sidebar, key `C`; ⌘↵ starts) opens a window with the kinds on top — **Tests**
(the YAML tests), **Agent check** (where the console runs them) and **Write a test**. An agent
check: [Hermes Agent](#hermes-agent-skills) opens the app in a browser of its own and
follows one agent test (a skill) — the skill store's ([Skill store](#skill-store)), or one in
the project's `hermes/skills` on the branch the run tests (or in this working copy) — the way a tester would, with one of the console's models (OpenAI's GPT-6 Luna by default where the console has the
OpenAI key, Claude Haiku 5.5 or Claude Sonnet 5.5). The same agent test can also run inside a
YAML test, in that test's browser: an [agent step](#agent-steps). A check is a run like the others: it waits its turn on its environment, prod takes
an operator and its name, and **Stop** ends it: Hermes gets SIGINT (its chat ends at once and
hands what it was doing to its gateway), then the console stops that gateway, which ends the work
and closes the browser.

- **While it goes** (its **Check** tab): what the agent does now, how far it is into its limits
  (time, model turns), every step it took (what it runs in the browser, a terminal command, a
  vault fill, a look at a screenshot; a camera marks a step that saved a screenshot) and the
  skill's screenshots as it saves them: the newest large, the others to pick. A skill's `checks`
  show as a verdict on the step where the agent records it (an `echo "VERDICT <n> · …"` in the
  terminal, titled `Check <n>: <question>`; a command that records several, `echo … && echo …`,
  gets a step for each after the first), with how sure it is, its words and that screenshot, as
  soon as the agent gives it. A `no` shows in fail tone on its step; the skill's `fail_if` still
  decides PASS or FAIL.
- **Once over:** it passes or fails as the skill's `RESULT: PASS` / `RESULT: FAIL` says, with the
  words of that line (or what went wrong); then what it spent (tokens as Hermes counts them, by
  kind, and dollars at the model's list prices: `AGENT_MODELS` in `console/server/settings.ts`)
  and the agent's report. **Open transcript** is the whole chat; Hermes's raw stream is attached.
  The run list shows what each check cost: a short read-only skill costs about half a cent on
  Haiku, nine cents on Sonnet and under a cent on GPT-6 Luna (which takes about three times as
  long).
- **From CI:** after each deploy an e2e step tested, and on the `agent-checks-*` Schedules, CI
  asks the console (`nemo ci ingest agents`, with the ingest token; the console checks with
  Bitbucket that the pipeline is running) to queue the checks its environment lists in
  `agent_checks` (`nemo.config.yaml` of the environment's branch, e.g. `agent_checks:
  [qa-landing-mobile]`) on the default model (GPT-6 Luna; Claude
  Haiku 5.5 where the console has no OpenAI key). They wait their turn like any run, count
  towards the day's limit, and their page says **Queued by** the pipeline; a step that asks again
  gets the checks it queued. CI does not wait for them and its result does not depend on them.
- **Arguments** (optional): one line the skill gets after the environment, e.g. a page to look
  at (`/qa-landing-mobile demo /pricing`).
- **Run again** repeats it: the same commit, skill, model and arguments.
- **Clean up** removes the data the check made. The console hands Hermes `QA_DATA_PREFIX`
  (`[SMOKE] E2E <run id> `); a skill starts the title of everything it creates with it
  (`hermes/qa-shared.md`), and Clean up deletes what carries it, as for a run of the tests
  (`nemo sweep --run <run id>`). The nightly sweep removes what is left after a day. An
  attempt or a learner's progress stays: there is nothing to delete.
- **Not offered yet:** skills that drive the browser from Playwright scripts of their own (a
  `scripts` folder). New run lists them with why.

It takes a model key — `QA_CONSOLE_ANTHROPIC_API_KEY` for the Claude models, an Anthropic API key
(best one of a workspace of its own with a spend limit), and `QA_CONSOLE_OPENAI_API_KEY` for
GPT-6 Luna, an OpenAI project key (best one of a project of its own with a budget) — and Hermes
Agent: the image has it; on a Mac, `hermes` on the PATH or `QA_CONSOLE_HERMES`. New run offers the
models whose provider's key the console has and greys the others with why; with no key, or no
Hermes, it says why.

What checks may spend: each one stops after 100 model turns (it then fails with "Out of turns", whatever its report says) or 15 minutes, and all of them
together may spend `QA_CONSOLE_AI_DAILY_USD` a day (UTC; default $20, at list prices — the console's one AI limit, shared with its runs' model calls, below). Once
that is spent, New run and **Run again** refuse checks until the next day; New run shows the
day's spend. The console keeps it in `<data dir>/state/agent-spend.ndjson`: a line per finished
check, and for the runs' model calls through the [model proxy](#model-proxy) a line per call
with the run's total so far.

Each environment has an agent home, `<data dir>/agent-homes/<env>`: the check's HOME, with
Hermes's own home in `.hermes` (its runner's alone: Hermes refuses one that anybody else may
write). A check (`console/server/agents/agent-run.mts`, run as the environment's runner) links the
commit's skills there, writes Hermes's config (the model; the tools `browser`, `terminal`,
`skills`, `vision`, `todo`; Playwright's Chromium at 1440×900; whatever would need an approval is
refused) and puts the environment's QA account into Hermes's vault for its `login_origin`
(`nemo.config.yaml`), once per account: the browser fills the password, the agent never sees it,
and Hermes gets no `QA_*` variable. The key of the model's provider reaches the check through
its environment and stays in `.hermes/.env` only while it runs (`ANTHROPIC_API_KEY` or
`OPENAI_API_KEY`, as Hermes reads them; its provider `anthropic` or `openai-api`).

On a Mac (`nemo console`, `QA_CONSOLE_RUNNERS=self`) a check runs as you, with a terminal:
Hermes may read whatever you may, `~/.hermes/.env` with its passwords among it. The skills keep
to the app, but a model can stray (one opened screenshots of an older run in `~/nemo-output` by a
path it guessed). A check that nobody watches belongs on the Docker or the team's console, where
it runs as a runner user that reads nothing of the console's or of other environments.

### Agent tests

**Tests** (in the sidebar, `/tests`) is one list of an environment's tests, with no column for
their kind: the YAML tests (Playwright runs their steps; [Test store](#test-store)) and the agent
tests — skills, which an agent check or an [agent step](#agent-steps) follows. An **AI** badge
marks an agent test, and a YAML test whose steps use `agent` (through its templates too: a
branch's test by its listing's `agent-step` tag, a stored one by its text). The console's pages say "agent
test"; the files keep their names (`skill.yaml`, `SKILL.md`, `hermes/skills/<name>/`). The rows
are grouped by where they come from: **Written in the console** (the stores) first, then **In the
repo** (the environment's branch, or this working copy), YAML before agent in each. **All** /
**YAML** / **Agent** at the top narrows the list (`?kind=`). An agent row says what it changes
(read-only, records the test account's activity, creates data, spends AI credits), where it comes
from, whether CI runs it after deploys (`agent_checks`), why the console would not run it, and its
last check. The agent tests are the repo's of the environment's branch (an old link's `?ref=`
picks another) and the skill store's (or, without one, the ones added in this console). An agent
test's page (`/tests/agent/<name>`) shows its `skill.yaml` in words, the `SKILL.md` Hermes reads,
the file itself, its checks and (a stored one) its versions and the one prod runs; **Run…** opens
New run as an agent check of it, on that branch. The old `/skills…` addresses lead to the same
pages under `/tests…`.

**New test** opens the YAML editor ([Test store](#test-store); a runner may). With **Agent**
picked, the button is **New agent test** and opens `/tests/new/agent` (an operator, on a console
whose skill store it may write; `/tests/new?kind=agent` leads there too). A button this person may
not use is greyed, with why. Below the editor, **Use an agent test (skill) by name** lists the
skills an `agent` step may name (not one that creates data, cannot run here or has a problem),
each with its step to copy.

**New agent test → Describe it:** say in plain words what the agent should check; the model of
`ai.author` writes the `skill.yaml` (`POST /api/skills/write`; the shared contract's rules and an
example skill go with the request), the console checks it like any skill and asks the model once
more when it has errors, and the agent test's form opens on it, to read, adjust and add as usual.
Nothing is added before that. Its cost counts against the console's daily AI limit
(`QA_CONSOLE_AI_DAILY_USD`). It needs `ai.author` and its model's key in this console's environment
(`QA_AI_*`); otherwise the page says why.

An agent test starts in a composer (**Describe it**, ⌘↵ or **Write the test**) and beside it the
other ways to start:

- **From a template** (`hermes/skill-templates`): a page checked read-only, a flow that leaves the
  test account's progress or an attempt, something created and checked. It opens as a form with
  the template's steps, screenshots, report and fail cases filled in, and places marked `[[…]]`
  for your words; the console adds nothing while one is left.
- **Copy an existing agent test** (or **Use as template** on its page): the same form with its
  fields.
- **Upload or paste a skill.yaml** you have: drop or choose the file, or paste and edit the text.

The form has a field for every part of a skill.yaml ([Writing a skill](#writing-a-skill)): steps
and the other lists are added, removed and moved item by item. **Form | YAML** shows the
`skill.yaml` the form makes, to edit by hand, and back. **New version…** on a skill's page takes a
new skill.yaml for it the way a file is added.

The console checks it at every pause in typing and lists what is wrong — under its field in the
form, at its line in a file: the fields (a missing or mistyped one, with what it is for), the name
(`qa-…`, not taken), a `[[…]]` left from the template, what looks like a secret or personal
data, a skill that creates data but never says `QA_DATA_PREFIX` (Clean up could not find what
it makes). Beside it: a summary, the `SKILL.md` Hermes will read and, for a new version, the
changes. One click (**Add agent test**), and nothing is left to do:

- **With the skill store** ([below](#skill-store)), on any console: it goes into the store as a
  new version, by whom and when (a Mac's console knows no one: by nobody); local and staging run
  it at once, prod once it is promoted.
- **On a Mac without it** it writes `hermes/skills/<name>/skill.yaml` and its `SKILL.md` into the
  project's working copy, as `nemo skills` would; commit them to share the skill. **Delete…** on its page
  removes such a folder while git does not keep it (one added and not committed).
- **On a server without it** it keeps the skill in the console (`<data dir>/skills/<name>/`: every version, as
  it was added, by whom and when), not in git, and it runs at once on every environment. A check
  keeps the version it ran: **Run again** repeats it, a new check takes the newest. The `SKILL.md`
  is written from the console's own `hermes/skill-template.md` (its `nemo-qa`'s), and every check attaches the one
  Hermes read. A skill of the same name in a branch's repo wins on that branch (the console's is
  marked shadowed): that is how one moves into git — **skill.yaml** downloads it, commit it as
  above, and once merged the repo's runs.

The templates ship in `nemo-qa` (`hermes/skill-templates/<id>.yaml`), and the console offers
those of its own `nemo-qa`. Each has a `label` (what the console's card says), `about` (a sentence
or two on when to start from it) and `skill` (a skill.yaml's fields, with `[[…]]` where the
author's words go). A new one is a change to nemo ([CONTRIBUTING](../CONTRIBUTING.md)): its
`pnpm validate` fails while a template does not read or makes no `SKILL.md`.

On a Mac, the `hermes` launcher installs an environment of its own (about 640 MB, a few minutes)
for every new Hermes home, so for each agent home. To use the install you have, point
`QA_CONSOLE_HERMES` at its `bin/hermes`: the `venv` that `packages.venv.environment` names in
`~/.hermes/installs/*/facts.json`.

### Skill store

The team keeps its skills in one place every console reads — the team's and each Mac's — instead
of git: an S3 bucket of its own (S3-compatible; `QA_CONSOLE_SKILLS_*`, below). Only the
skills that run Playwright scripts stay in the project's `hermes/skills`: they are code, with packages of
their own. The console's pages call a skill an agent test.

- **In the bucket:** `<prefix>skills/<name>/meta.json` (the skill's versions, who added each and
  when, and the one promoted to prod) and `v<n>/skill.yaml` (a version, never changed once
  written). A console mirrors the bucket into `<data dir>/skills-registry` and reads the mirror —
  synced at start, every minute and right after it writes — so a Mac sees the team's change within
  a minute, and a console whose bucket does not answer still lists and runs what it has.
- **Who writes:** every console with a key that may write: the team's (an operator there) and
  each Mac's. They add a skill or a version (**New agent test**, **New version…**),
  promote one, and delete a skill: its page → **Delete…** asks first (and says when CI runs it after
  deploys: those checks then fail), then takes its every version out of the store for every
  console. A Mac sees another console's change within a minute.
- **Staging and prod:** a new version runs at once on local and staging; prod keeps the version
  an operator promoted (its page → **Versions** → **Promote to prod**: it asks first, and
  goes into the audit log). Going back is promoting an older version. An environment's
  `skill_channel` (`nemo.config.yaml`) says which it runs: `latest` (the default) or `prod`
  (prod's). A skill with no version on prod yet is not offered there, CI's checks and agent steps
  included; New run says why.
- **Of two skills with one name** the store's runs, and the repo's is marked shadowed. The console
  takes no new skill under a repo skill's name.
- **A check** keeps the version it ran (**Run again** repeats it). Its `SKILL.md` is written from
  the run's template into the run's folder (`stored-skill/`), where Hermes reads it: never into
  the working copy.
- **A run of tests** whose agent steps name stored skills gets them the same way: the
  environment's versions are written into the run's folder (`stored-skills/`, with
  `stored-skills.json`; `E2E_STORED_SKILLS`) and recorded on the run, and a retry runs its
  parent's. A branch older than agent steps (its `nemo-qa`'s console protocol has no
  `"agent-step"`) gets none.

In the project (`npx nemo-qa-console …` with the console installed, or `npx -y
nemo-qa-console@<version> …`; in the image, `nemo-qa-console …`):

```bash
nemo-qa-console skills migrate --dry-run   # what would move into the store (needs a key that may write)
nemo-qa-console skills migrate             # moves the hermes/skills folders that run no scripts (v1, promoted
                                           # to prod) and, on a server console, its own store with every
                                           # version; what the store has already is left alone
nemo-qa-console skills pull                # the store's skills into ~/.hermes/skills, for Hermes run by hand
                                           # (--channel prod; --to <folder>)
```

Without `QA_CONSOLE_SKILLS_*` a console keeps skills as before: a Mac in its working copy, a server
in its data folder.

### Test store

QA people write tests in the console, without git (**Tests** in the sidebar). A test's id is its
path under `tests/` (`staging/pricing.test.yaml`, folders allowed); the first folder decides which
environments run it, as for a repository file. **New test** opens the editor: start from a
scaffold (a tier of nemo-qa's `scaffolds/`), type it from blank, or **Write with AI** (a panel: the
description and an environment that is not guarded start an author run, `POST /api/author-runs`,
whose steps the panel follows; its draft, verified or not, lands in the editor, with a path when
none was given: [Writing a test with AI](#writing-a-test-with-ai)). The editor checks the YAML at
every pause with the console's own engine (problems by line), and **Save the test** adds it
(**Save a new version** on a stored one). A run is the final word: **Try it**. The same list holds
the [agent tests](#agent-tests).

**The builder.** The editor's **Builder** tab shows the same file as blocks (the header, each test,
a block per step) and edits the text itself: an edit changes only the lines of the block it edits
(`console/shared/test-blocks.ts`), never re-writes the file, so comments and flow style stay. A
step it has no form for (a template call, `repeat`, a step with `when`/`unless`, a target with
`in`/`nth`) and `setup`, `environments`, `each` or keys it does not know are raw blocks: their YAML,
edited as text. **Record** fills blocks by clicking the live site: the console runs Chromium itself
(`engine/scripts/record.ts`, the console's own code like a cleanup, signed in with the console's
saved session of the environment), streams its screen into the page and records each action as a
step, with the most robust locator that matches exactly that element (test id, role and name,
label, placeholder, text; a CSS path last, flagged). It goes only to the environment's own origins
(the site and `api_url`), never records a password's value, and is refused on a guarded
environment. A step after which the app's API got a write switches the tier to one that may write
and adds a `track` block (its kind from the app's cleanup gateways). Who may record is who may run
tests on the environment; `QA_CONSOLE_RECORDINGS_MAX` recordings go at once (one per person); an
idle one stops after 10 minutes, any after 60. Start and stop are audited, input never is.

Where the tests are kept is `QA_CONSOLE_TESTS_STORE`:

| | Local console | Server console |
|---|---|---|
| `folder` (default) | the project's `tests/` itself: every file there, no versions (commit them) | `<data dir>/tests/<path>/meta.json` and `v<n>/test.yaml` |
| `s3` | the skill store's bucket (`QA_CONSOLE_SKILLS_*`), under `<prefix>tests/`, mirrored in `<data dir>/tests-registry` | the same |

A stored test has versions that never change once written. An environment runs the newest
(`test_channel: latest`, the default) or only the one an operator promoted
(`test_channel: prod`, prod here): **Promote to prod** on the test's page. A stored test with the
path of a branch's file replaces that file in runs (the Tests page marks it). A runner writes
tests; promoting and deleting take an operator.

**How a run gets them.** The console resolves the environment's stored tests when a run is
queued, writes them into the run's folder (`stored-tests/`, with `stored-tests.json`) and records
their versions on the run; the engine lists them beside `tests/` (`E2E_STORED_TESTS`), and a
report names one `store:<path>@v<n>`. A retry runs its parent's versions. A stored test that does
not load (a template the branch lacks) fails alone, as one test in its own tier; the others run. A
branch older than the store (its `nemo-qa`'s console protocol has no `"stored-tests"`) runs none,
and the run says so.

**CI.** `nemo ci run` fetches them before the run (`nemo ci stored-tests`, with
`QA_CONSOLE_INGEST_URL` and `_TOKEN`; Bitbucket and GitHub Actions alike) into `reports/stored-tests/`. The console
pins its first answer to the CI run (`bitbucket-<build>`, `github-<run id>`; 30 days in
`state/ci-stored-tests/`), so a re-run step runs the same versions. A console that does not answer
leaves a warning and the Slack line "Stored tests not fetched": the repository's tests run all the
same.

### Model proxy

A server console's runs reach their models through the console: each run gets
`QA_AI_PROXY_URL` and a token valid until it ends (`QA_AI_PROXY_TOKEN`), and its model calls go to
`POST /api/ai/complete` with only the role and the request. The console takes everything else from
**its own** project's `nemo.config.yaml` — the model, `base_url`, key variable (from the console's
environment, e.g. `QA_AI_OPENAI_KEY`) and prices — never the branch's, so a branch cannot point the
console's key elsewhere. It counts the cost against the run's `budget_usd_per_run` and the
console's daily limit (`QA_CONSOLE_AI_DAILY_USD`); past either, the call is refused as "budget
spent", which the step turns into `ai review`. So `ai_check` and **Write a test with AI**
work on the team's console, and an AI-written test is saved into the test store. CI and a local
console call the models directly with their own keys, as before.

**The OpenAI route** is for Hermes, which speaks OpenAI's API: on a server console an
[agent step](#agent-steps)'s Hermes gets a custom provider whose base URL is
`<console>/api/ai/v1` and whose key is the run's token (in the step's `.hermes/.env` only). It
calls `POST /api/ai/v1/chat/completions` (and `GET /api/ai/v1/models`); without a going run's token
the answer is 401. The console takes only the models of `AGENT_MODELS` whose provider is OpenAI
(GPT-6 Luna) and sends the call to api.openai.com with `QA_CONSOLE_OPENAI_API_KEY`, whatever the
body names. It prices the answer's usage at the `AGENT_MODELS` prices, against the run's budget and
the day's limit as above (past either: 429 `insufficient_quota`); an answer without usage is
charged an estimate and refused (502). A request with `stream: true` is answered as one chunk.
Errors never carry the key. Other refusals: a model it does not take (400), AI off on the
environment (409), no OpenAI key on the console (503). Anthropic models do not go through this
route: on a server console `ai.agent.model` must be an OpenAI role.

### Issue trackers

A failure of a run can become an issue in Jira or ClickUp. The console drafts it from the run;
a person reads the draft and files it. Nothing reaches a tracker without that click, and CI never
files anything.

Setting it up step by step (the bot account, its permissions and token, the format, an example
description) is [Jira and ClickUp](trackers.md); this section is the reference.

**Setup.** One bot account files every issue (the `${created_by}` placeholder writes who pressed
**Create** into it). Jira takes three settings: `QA_CONSOLE_JIRA_URL` (the site, e.g.
`https://your-site.atlassian.net`), `QA_CONSOLE_JIRA_EMAIL` (the bot account's email) and
`QA_CONSOLE_JIRA_TOKEN` (a Jira Cloud API token of that account). ClickUp takes one:
`QA_CONSOLE_CLICKUP_TOKEN` (the bot user's personal API token). A tracker is on when all its
settings are there; some but not all stop the console at start with what is missing. The tokens
stay on the console: never in the web app, a run, a log line or the audit log.

**The Trackers page** (the sidebar) shows a card per tracker with how far it is set up (not set
up, connected without a format, ready); a card opens the tracker's own page with its format: the
project (ClickUp: the list),
the issue type, and what each of that type's fields holds, read from the tracker (required fields
first). A text field takes `${…}` placeholders — the run (`${env}`, `${branch}`, `${run.url}`…),
the failure (`${test.title}`, `${failure.message}`…), an agent check (`${agent.verdict}`…) and
`${title}` / `${problem}`, which suit both kinds; the page lists them all. A description is
Markdown (headings, bold, lists, links, code): Jira gets it as its own rich text, ClickUp as
Markdown. **Preview** renders the format on a failure of a recent run and sends nothing. Anyone
may look; changing the format takes an operator. Each console keeps its own format (and its record
of filed issues) in its data folder, `state/trackers/` and `state/tracker-issues.ndjson`: the
team's console and a Mac do not share them.

**Filing from a run.** Once a run is over, each cause in **What failed** (Summary tab) and each
failed look of an agent check (or the check itself, when it failed without one) has
**Issue in Jira** (with both trackers set up, **File an issue ▾**: **In Jira**, **In ClickUp**).
It opens the draft: every field filled
from the run and editable, a required one left empty marked (Create waits for it), and the
failure's screenshot with a switch to leave it out. A Jira summary goes on one line, cut to 255
characters (Jira's limit) with "…": the draft shows it as it will be sent. **Create** files it once, however often it is
pressed. The screenshot is the only file that ever goes with an issue: never a trace, a report or
anything else of the run. If the tracker refuses the image, the issue is still filed and the
draft says the screenshot was not attached. If **Create** fails, the draft asks the tracker again
before it may be pressed once more: the tracker may have made the issue all the same. Once filed,
the button gives way to the issue's key (`EDU-1423 ↗`), after a reload too, for everyone who may
read the run's files (see Roles).

**Duplicates.** Each failure has a label, `qa-` and 12 hex characters, made from what failed (not
from the run or the environment): the same bug on staging and prod is one issue. The issue carries
it (Jira labels, ClickUp tags). Opening a draft asks the tracker for an open issue with that label
in the format's project; with one, the draft offers **Add a comment to EDU-7** (where it was seen again:
the environment, the commit, the run's link; and the screenshot) and **Create a new one anyway** beside it. In Jira the
**Labels** field must be on the issue type's create screen: the console always sets the label, and
Jira refuses a field its screen does not show. How the label is made
never changes: the issues filed so far are found by it, and another way would orphan them.

**ClickUp.** `QA_CONSOLE_CLICKUP_TOKEN` is a personal API token of a bot user (ClickUp → Settings →
Apps). A list is the "project": the Trackers page offers every list that user reaches, as
`Space / Folder / List`, and there is no issue type. A task's tags carry the `qa-…` fingerprint
(always set; tags exist on every task), and the description is sent as Markdown. Besides the name,
description, tags, priority (1 Urgent to 4 Low) and assignees (user ids), the list's custom fields
are offered. The task's own id is the key a comment and the screenshot go to.

**Roles.** Drafting and filing take the role that acting on the run's environment takes: a
runner on staging, an operator on prod. Where yours is not enough, the button is greyed out and
says why. What was filed for a run shows to those who may read the run's files, so on prod only
an operator sees the issue's key; anyone else sees the greyed button with its reason.

### Console settings

The console reads `QA_CONSOLE_*` once at start, from the environment or else its project's `.env`.
Set up wrong, it does not start: it lists what to fix.

| Setting | Default | What it sets |
|---|---|---|
| `QA_CONSOLE_PROJECT` | the current folder; `nemo console` sets it; the image `/project` | The console's own project (a folder with `nemo.config.yaml`): the environments, the `.env` these settings may come from, the plugins its own code (cleanups, recordings) runs with; a local console's runs test its working tree. `NEMO_ROOT` is read when it is unset. Without a project the console does not start |
| `QA_CONSOLE_MODE` | `local` | `local`: this Mac, nobody signs in, tests from the project's working copy, runs outlive the console. `server`: the team's console with sign-in, which stops its runs before it exits |
| `QA_CONSOLE_HOST` | `127.0.0.1`; server `0.0.0.0` | The address it listens on. A local console only listens on loopback (127.0.0.1, localhost) |
| `QA_CONSOLE_PORT` | `7357` | Its port (`--port` wins) |
| `QA_CONSOLE_PUBLIC_URL` | — | Server, required: where people open it, e.g. `https://qa.example.com` (https, except for 127.0.0.1 / localhost). Requests must come for this address, or for loopback while the console listens there; a page asked at another address is sent here |
| `QA_CONSOLE_IDP_URL` | — | Server, required: the app's IdP, e.g. `https://auth.example.com` (`/oauth/authorize`, `/oauth/token`) |
| `QA_CONSOLE_IDP_API_URL` | — | Server, required: the app's API, e.g. `https://api.example.com` (`/api/auth`: who signed in) |
| `QA_CONSOLE_OAUTH_CLIENT_ID` | — | Server, required: the console's public OAuth client on that IdP |
| `QA_CONSOLE_USERS_FILE` | — | Server, required: who may use the console, and as what (below) |
| `QA_CONSOLE_GIT_URL` | — | Server, required: the repository of the test project the runs take their tests from, e.g. `https://github.com/<owner>/<tests>.git` (below) |
| `QA_CONSOLE_GIT_PATH` | the repository's root | Server: the project's folder in that repository, e.g. `qa` in an app's monorepo (below) |
| `QA_CONSOLE_GIT_TOKEN` | — | A repository access token (**Repositories: Read**) for a private https repository |
| `QA_CONSOLE_DATA_DIR` | the project's `reports`; server `/data` | Where the run folders go (`<dir>/runs/`); a server also keeps its sessions and audit log (`state/`), its clone (`git/`), the packages of the commits it runs (`deps/`; pnpm's store `pnpm-store/`, npm's cache `npm-cache/`), Chromium for other Playwright versions (`browsers/`), run snapshots (`work/`) and the QA accounts' sessions (`auth/`, `runner-auth/`) there |
| `QA_CONSOLE_MAX_ACTIVE_RUNS` | `2` | Runs going at once, 1–8 |
| `QA_CONSOLE_KEEP_RUNS` | `30` | Run folders kept, 1–1000 |
| `QA_CONSOLE_BITBUCKET_REPOSITORY` | — | CI (above): the Bitbucket repository as `<workspace>/<repository>` |
| `QA_CONSOLE_BITBUCKET_TOKEN` | — | CI (above) |
| `QA_CONSOLE_INGEST_TOKENS` | — | CI runs live: the tokens CI may send its runs with, comma-separated (two while one is replaced), 24 characters at least; none: CI runs are not taken |
| `QA_CONSOLE_FILES_URL` | — | Where run files are served: an origin of their own, e.g. `https://qa-files.example.com` (below). None: the console's own origin serves them |
| `QA_CONSOLE_RUNNERS` | `self`; the image `sudo` | Who runs branch code: `self` the console's user; `sudo` the image's runner users (server mode only, below) |
| `QA_CONSOLE_ANTHROPIC_API_KEY` | — | Agent checks (above): the Claude models' API key |
| `QA_CONSOLE_OPENAI_API_KEY` | — | Agent checks: the OpenAI models' API key (GPT-6 Luna); also what the [model proxy](#model-proxy)'s OpenAI route calls OpenAI with for the agent steps of a server console's runs. Neither key: no agent checks |
| `QA_CONSOLE_HERMES` | `hermes`; the image `/usr/local/bin/qa-hermes` | The Hermes Agent command of agent checks, and of the [agent steps](#agent-steps) of the console's runs (they get it as `QA_HERMES`) |
| `QA_CONSOLE_AI_DAILY_USD` | `20` | What the console's AI may spend in a day (UTC), in dollars at list prices: agent checks and runs' model calls together (`QA_CONSOLE_AGENT_DAILY_USD`, its old name, is still read when this is unset) |
| `QA_CONSOLE_RECORDINGS_MAX` | `2` | [Recordings](#test-store) (the test builder's Record) going at once, 0–10; `0` turns recording off |
| `QA_CONSOLE_TESTS_STORE` | `folder` | [Test store](#test-store): `folder` (the working tree on a Mac, the data folder on a server) or `s3` (the skill store's bucket, under `tests/`) |
| `QA_CONSOLE_SKILLS_BUCKET` | — | [Skill store](#skill-store): the S3 bucket skills live in, e.g. `nemo-skills`. None: skills stay where the mode keeps them. With it go its key, both or neither: |
| `QA_CONSOLE_SKILLS_ACCESS_KEY_ID`, `QA_CONSOLE_SKILLS_SECRET_ACCESS_KEY` | — | The bucket's key, one that may read and write: every console adds, promotes and deletes skills (a key that may only read: the console lists and runs them, and its changes fail) |
| `QA_CONSOLE_SKILLS_ENDPOINT` | `https://s3.amazonaws.com` | The S3 API's address (https, except for 127.0.0.1 / localhost) |
| `QA_CONSOLE_SKILLS_REGION` | `us-east-1` | The region requests are signed for (DigitalOcean Spaces takes any) |
| `QA_CONSOLE_SKILLS_PREFIX` | — | A folder in the bucket, ending in `/`, e.g. `test/` to try it out apart |
| `QA_CONSOLE_SKILLS_PATH_STYLE` | `false` | `true` for MinIO (the bucket in the path, not the host name) |
| `QA_CONSOLE_JIRA_URL`, `QA_CONSOLE_JIRA_EMAIL`, `QA_CONSOLE_JIRA_TOKEN` | — | [Issue trackers](#issue-trackers): the Jira site (https, except for 127.0.0.1 / localhost), the bot account's email and its Jira Cloud API token; all three or none |
| `QA_CONSOLE_CLICKUP_TOKEN` | — | Issue trackers: the ClickUp bot user's personal API token |

```bash
# server mode on this Mac against the staging IdP, in the project (a git repository's root): the
# users file is a copy of console/users.example.yaml with your email; its own data folder keeps the
# local console's runs apart
QA_CONSOLE_MODE=server QA_CONSOLE_HOST=127.0.0.1 QA_CONSOLE_PUBLIC_URL=http://127.0.0.1:7357 \
QA_CONSOLE_IDP_URL=https://auth.staging.example.com QA_CONSOLE_IDP_API_URL=https://api.staging.example.com \
QA_CONSOLE_OAUTH_CLIENT_ID=<client id> QA_CONSOLE_USERS_FILE=/tmp/qa-console-users.yaml \
QA_CONSOLE_GIT_URL="$PWD" QA_CONSOLE_DATA_DIR=/tmp/qa-console npx nemo console
```

For probes, `GET /api/health` (the process is up) and `GET /api/ready` (it takes work; 503 while it
shuts down) answer whatever the Host.

### Sign-in and roles (server mode)

People sign in with their app account: the console is a public OAuth client of the app's IdP
(authorization code with PKCE). It trades the code for a token once, asks the API whose account it
is, revokes the token and keeps only the email. An impersonated session, or an account whose
email is not verified, cannot sign in. A session lasts 12 hours at most and ends after 2 idle
hours; sessions survive a restart. Signing out ends the console's session, not the app's one.

The users file gives each email a role (`console/users.example.yaml`); a change applies at once,
with no restart. Each role can do what the ones before it can:

| Role | May |
|---|---|
| `viewer` | watch runs and CI, read logs, reports and traces (not prod's: they hold session tokens) |
| `runner` | start, stop, retry and clean up on staging; act on its CI pipelines; write tests in the [test store](#test-store) (a new one or a new version) |
| `operator` | the same on prod (still confirming with its name), and read prod's reports and traces; promote and delete stored tests; add, change, promote and delete agent tests ([Skill store](#skill-store)) |

Greyed-out buttons say which role they need. Two people retrying the same tests of a run at once:
the second hears who was first. Every change and every refusal, every sign-in and sign-out goes
to `<data dir>/state/audit.ndjson`; runs keep who started and who stopped them.

The OAuth client: a public client (PKCE) on the app's IdP — with Laravel Passport,
`php artisan passport:client --public` — with the redirect
`<QA_CONSOLE_PUBLIC_URL>/auth/callback`, e.g. `https://qa.example.com/auth/callback`. For tests on a
Mac, `http://127.0.0.1/auth/callback` fits any port; open that console at 127.0.0.1 (localhost is
sent there).

### Tests from git (server mode)

A server console runs the tests of a commit, not of a working copy: each environment's branch
(`branch` in `nemo.config.yaml`: `main` for prod, `develop` for the rest), or the branch picked in
New run (runners and operators see the branch list). The commit is fixed when the run is queued
and kept (a ref per run) as long as the run's folder, so a retry tests the same commit and the
run's YAML still shows after a force-push.

The repository is the team's test project (`QA_CONSOLE_GIT_URL`), at its root or in the folder
`QA_CONSOLE_GIT_PATH` names (an app's monorepo keeps it in `qa/`, say): a project that depends on
`nemo-qa`. A run works in that folder of the commit.

Taken from the queue, a run is **Preparing**: the commit's files go to a folder of their own, and
its packages link into it. They come from the commit's lockfile, looked up from the project's
folder up to the repository's root: `pnpm-lock.yaml` (`pnpm install --frozen-lockfile`) or
`package-lock.json` (`npm ci`), both with `--ignore-scripts`; a `yarn.lock`, or none, is refused
with what was found. A set of packages is shared by every commit with the same lockfile (the three
latest sets stay); pnpm's files are hard links to its store (`<data dir>/pnpm-store`), which drops
what no set uses when the console starts.

Only that folder's `package.json` and its lockfile go into the install, nothing else of the
commit, so a server console does not support:

- a workspace monorepo whose lockfile sits above the project (`pnpm-workspace.yaml`, npm
  `workspaces`): the install sees the root's `package.json` alone, without the workspace's
  packages or the project's own dependencies, so it fails or the commit is refused as not
  depending on `nemo-qa`. Give the test project a lockfile of its own in its folder (`QA_CONSOLE_GIT_PATH`),
  outside the workspace;
- pnpm settings kept beside the lockfile: `overrides`, `patchedDependencies` (and the patch
  files), `catalog:` versions or anything else in `pnpm-workspace.yaml`;
- an `.npmrc` (a private registry, its token, `node-linker` and other settings): packages come
  from the public npm registry with the console's own defaults.

A commit's tests run on the `nemo-qa` the commit installs, not the console's. A commit is refused
(409) when it does not depend on `nemo-qa`, when its `nemo-qa` speaks another console protocol than
the console's (`engine/console-protocol.json`, read from the installed package), or when it lacks
the environment or the profile. A commit with another Playwright than the image's gets its Chromium
once per version, installed by that Playwright into `<data dir>/browsers/<version>` (the two latest
versions stay; the image's system libraries serve them). Stop works there too; a console that
shuts down puts a preparing run back in the queue. The folder goes when the run is over. The list
of a branch's tests (New run → Pick tests) comes from that branch.

The code of a branch runs on the server with the basics of the console's environment and the
credentials of its run's environment only (`QA_<credentials>_*`); the console's own settings
and tokens never reach it. With `QA_CONSOLE_RUNNERS=sudo` (the image) it also runs as a user of its
own: `qa-runner` for open environments, `qa-runner-guarded` for guarded ones (prod), through sudo
(`console/runner-sudoers`). A runner cannot read the console's environment (its tokens, every QA
account), its sessions or secrets; it writes only in its run's folder, its snapshot and its own
sessions folder (`runner-auth/<user>`), and a staging runner cannot read prod's runs or sessions.
Its listings of tests run as that user too, with a temporary folder of its own. The console does
not start in this mode on a data folder that every user may write in (a runner could replace the
console's folders there). Still, whoever may push to the test repository runs code on the
server, as the runner of the environments they may run on.

### Run files on their own origin

A run's report, traces, attachments and screenshots are written by the branch's code, and an HTML
report runs its scripts where it is opened. With `QA_CONSOLE_FILES_URL` the console never serves
them from its own origin: `/runs/<id>/report/…` and `/runs/<id>/files/…` check who asks (prod's
take an operator) and send the browser to that origin with a ticket in the path, for that run
only, good for two hours (`/t/<ticket>/runs/<id>/…`; a screenshot's ticket opens screenshots
only). The ticket is signed with a secret in `<data dir>/state/files-secret`. That origin answers
nothing else: no API, no pages, no sign-in, and changes are never taken from it. A link to a
report that comes from anywhere but the console's own pages (Slack, or the files origin itself)
first gets a page with a link to click, which nothing can frame. Point a second host name at the
console, e.g. `qa-files.example.com` (a domain of its own would keep it apart even better).

### Docker

The server console's image is `ghcr.io/miroslaws8/nemo-console:<version>` (and `:latest`),
published with each release. It is the `Dockerfile` at the root of nemo's repository: the
`nemo-qa-console` package of that version from npm (with its `nemo-qa`), the browsers of
Playwright (its tag must equal `@playwright/test`; nemo's `pnpm validate` checks it), git, `tini` as
PID 1, sudo with the runner users (`QA_CONSOLE_RUNNERS=sudo`) and Hermes Agent for the agent
checks (pinned by `HERMES_COMMIT`; the runners run `/usr/local/bin/qa-hermes`, with the image's
Chromium). The image is about 6 GB. It runs as `pwuser` in server mode and keeps everything under
`/data`: give it a volume.

It needs your project: `QA_CONSOLE_PROJECT` is `/project` in the image, and without a
`nemo.config.yaml` there the console does not start and says so. Build an image of your own from
it, with the project in it:

```dockerfile
FROM ghcr.io/miroslaws8/nemo-console:0.3.0
COPY . /project
```

or mount the project at `/project`. Its `nemo.config.yaml` gives the environments, the model
proxy's models and the credentials' names; its `nemo.plugins.ts` the gateways, test user and
sign-in the console's own code uses (cleanup, sweep, the recorder's login). Its `import "nemo-qa"`
is the image's own `nemo-qa`, the engine that loads it, so the project needs no `node_modules` in
the image. The
console's own cleanups write into `/project/reports`, `/project/test-results`, `/project/.auth`
and `/project/.nemo`, which are `pwuser`'s; keep `.env`, `.auth/` and `reports/` out of the build
(`.dockerignore`): the settings and secrets come from the container's environment. Runs still
test the commits of `QA_CONSOLE_GIT_URL`, each with the `nemo-qa` it installs.

In nemo's repository, the image is tried on this machine with compose:

```bash
cp console/users.example.yaml console/users.yaml   # your email (the file is git-ignored)
pnpm console:docker                                # builds, packs, builds the image and starts → http://127.0.0.1:7359
docker compose -f console/compose.yaml stop        # stops the runs first, as on the server
```

`pnpm console:docker` builds both packages, packs them (`pnpm pack:packages` → `packed/`) and
builds the image from those tarballs instead of npm's. `console/compose.yaml` mounts
`examples/demo` as `/project` (`NEMO_PROJECT_DIR`, an absolute path, names another project) and
takes the project's `.env` and `~/.hermes/.env`, as the engine does (the IdP and git settings,
`QA_*` for the QA accounts); it sets what the container needs itself: server mode on port 7357,
published at `http://127.0.0.1:7359` (run files at `http://localhost:7359`, another origin),
`/data` in the volume `qa-console-data`, the users file mounted read-only, and the image's Hermes
(a `QA_CONSOLE_HERMES` in `.env` is for `nemo console` on the Mac). Chromium gets 1 GB of shared
memory, and stopping waits up to 4 minutes: the console stops its runs (as **Stop** does, so
their tests delete their data) and exits when they are done.

### Kubernetes

Build your image (`FROM ghcr.io/miroslaws8/nemo-console:<version>` with the project, above) and
push it to your registry; `/api/health` tells which image runs (`build`).
`console/deploy/qa-console.yaml` is a reference manifest, and
[console/deploy/README.md](../console/deploy/README.md) is the deploy guide, step by step: the
minimum node, every key and where it comes from (the git host, the OAuth client, the models, the
skill store's bucket), the Kubernetes objects, the first deploy, turning the skill store on, CI,
and what must stay as it is.

## Configuration — `nemo.config.yaml`

The project's config, at its root (`nemo init` writes it; `nemo env add` adds an environment). A
project with only `e2e.config.yaml`, the name before the packages, is read the same; with both,
`nemo.config.yaml` wins.

| Section | What it sets |
|---|---|
| `environments` | `base_url`, `api_url`, `credentials` prefix (left out: a public site, tested signed out — no login, no setups, no `track`); `login` how the login project signs in (`path` where it starts, `submit` its button's name, `done` the path the app lands on once signed in); `api_token_cookie` the session cookie whose token the API takes as a Bearer header; `device` a Playwright device its tests run as (`Pixel 7`, `iPhone 15`: screen, user agent, touch); `tests` its own folder under `tests/` (the others leave that folder out); optional `allowed_tiers` to keep tiers off an environment, `guarded: true` to ask for a confirmation before interactive runs (`nemo ui`, the console), `branch` the server console tests it from (default `develop`), `local_only: true` for one only a developer's machine reaches (the app on localhost: the server console neither shows nor runs it), `login_origin` the origin of its sign-in page (the console's agent checks put the QA account into Hermes's vault for it), `agent_checks` the Hermes skills CI has the console run there after a deploy and on a schedule, `skill_channel` / `test_channel` which version of a stored skill or test it runs (`latest`, the default, or `prod`: the one an operator promoted), `ai: false` no AI there, `author_writes: true` where `nemo author` may send forms ([Writing a test with AI](#writing-a-test-with-ai)) |
| `tiers` | per tier: `workers`, `retries`, `needs` (tiers that must pass first), `read_only`, `agent` (its tests may use [agent steps](#agent-steps)) |
| `profiles` | which tiers one run includes, `global_timeout`, `device` (a Playwright device its runs use in place of the environment's: one site on a desktop and on a phone), `ai: false` (no AI in its runs) |
| `default_profile` | the profile of a bare run |
| `safety` | `data_prefix` (the title prefix of everything the tests create), `protected_titles` (never deleted) |
| `cleanup` | `on_pass` / `on_fail` / `on_interrupt`: `delete` or `keep` the data a test created |
| `error_monitor` | `auto_check` (end every test with the error check), `ignore` (regexes of known, accepted errors), `error_phrases` (texts that mean an error on this app's pages, beside nemo's "something went wrong" and "page not found"; any letter case); off unless set: `console_errors` (errors in the page's console and uncaught exceptions also count), `site_errors` (every 4xx/5xx answer of `base_url`'s origin counts, not only the API's 5xx/401/403) |
| `sweeper` | `older_than`, `max_deletes` for `nemo sweep` |
| `ai` | the models AI features use (`models`) and their roles: `judge`, `author`, `agent`, with `budget_usd_per_run` ([AI](#ai)) |

Each tier is its own Playwright project: `ai` needs `smoke`, so AI credits are never spent on a
deploy whose smoke tests fail. A read-only tier may not create data: no creating setup, no
`track` step (also not inside a template).

## AI

The `ai` section of `nemo.config.yaml` names the models AI features use, by role, and works with
any model: `protocol: openai` speaks the OpenAI-compatible API (OpenAI, and through `base_url`
OpenRouter, Gemini's OpenAI endpoint, vLLM, LM Studio, Ollama at `http://localhost:11434/v1` with
`key: null`), `protocol: anthropic` Anthropic's. A model must have `vision: true` to judge (it gets
screenshots); `key` names the `QA_*` variable holding its API key (`.env`, CI secrets);
`usd_per_million` is its list price, for the budget.

```yaml
ai:
  models:
    fast:   { protocol: openai, model: gpt-6-luna, key: QA_AI_OPENAI_KEY, vision: true,
              usd_per_million: { input: 0.1, output: 0.5 } }
    local:  { protocol: openai, base_url: http://localhost:11434/v1, model: qwen2.5vl, key: null,
              vision: true, usd_per_million: { input: 0, output: 0 } }
  judge: { model: fast, escalate_to: strong, min_confidence: 0.7, retries: 2, blocking: true }
  budget_usd_per_run: 1
```

**The judge** (`ai_check`) shows its model the page — a screenshot in CSS pixels from the top (up
to 1600 tall) and the ARIA snapshot of the whole page — with the test's title, its steps so far
(as written, without their values) and the question, and gets a verdict (`pass`, `fail`,
`unsure`), a confidence and a reason. When what decides is below the screenshot, the model answers
`unsure` with `look_at`, a text of the page; the next look is taken around it. An answer below
`min_confidence`, or `unsure`, is not trusted: the page is left to settle (network quiet,
animations done), looked at again (`retries`), then shown to `escalate_to`. A call gives up after
60 s, and the whole check after half the test's timeout (3 minutes at most). Only a confident
answer decides:

| Outcome | The step | The report |
|---|---|---|
| pass | passes | annotation `ai_check` with every attempt |
| fail, blocking | fails: `AI check failed (<confidence>): <reason>` | and `ai-check-<n>-marked`: the screenshot with the regions the model pointed at |
| fail, `blocking: false` | passes | annotation `ai finding` |
| still unsure | passes | annotation `ai review`: "AI was not sure: …" |
| not judged (no key, wrong key, outage, budget spent) | passes | annotation `ai review`: "AI did not judge: …", and one warning in the output |

AI never turns a failed step green, and an `ai_check` is not replayed after a rate limit (it would
be paid for again). What leaves the machine: the screenshot, the ARIA snapshot, the page's origin
and path (no query), the test's title and steps as written, the question; the key only to the
`base_url` the config names (the SDKs' own `*_BASE_URL` variables are ignored). Its calls cost what `usd_per_million` says; all workers of a
run share `budget_usd_per_run` (`<run folder or reports>/ai-spend/<run id>.ndjson`), and past it
nothing more is asked. An agent step is held to what is left of it while it runs: what its Hermes
has spent is read as it goes, and Hermes is stopped when it reaches it (the step then fails,
"stopped at the budget"). In CI (`CI` set) a run whose tests use `ai_check` while the judge's model has no
key stops at start (listing tests does not), so a forgotten secret is not mistaken for passing
checks; a missing escalation key only skips the escalation. `ai: false` on an environment or a profile turns AI off
there (prod here); with AI off, `ai_check` only attaches the screenshot and the question. A local
QA console (`nemo console`) runs with the project's `.env`, so its runs are judged like the CLI's;
a server console's runs get no AI keys: they ask through the console ([Model proxy](#model-proxy)). In the
console a test's `ai_check` step shows what the AI decided once the test ends (yes, no, unsure, did
not judge, or off, with how sure and why); the row opens on each look the judge took and the
screenshot it saw, circled where it found something wrong.

## Agent steps

To try one on any site without a project: [nemo agent](#nemo-agent-the-ai-agent-on-any-site).

A YAML test can hand its page to [Hermes Agent](#hermes-agent-skills): the `agent` step runs one
agent test (a skill) in the test's own browser, on the page the earlier steps reached, signed in
as the test is. The exact steps check what you expect; the agent then looks at the page the way a
tester would, with the skill's checks, screenshots and report.

```yaml
- agent: qa-landing-mobile                                  # a skill's name
- agent: { skill: qa-landing-mobile, arguments: /pricing }  # with arguments, after the environment
- agent:                                                    # or the agent's part, written here
    do:                       # what to do and look at, in order: a text or a list (required)
      - Scroll the whole page, open the menu, open Pricing
    fail_if:                  # what fails the test: a text or a list (default below)
      - a page scrolls sideways
      - a price is cut off or overlaps
    checks:                   # yes/no questions it answers on a screenshot it takes (optional)
      - Is every price readable, with nothing cut off?
    safety: read_only         # the default; records_activity needs side_effects, as in a skill
    crystallize: true         # once it passes: a YAML test of what it did, verified (optional)
```

The demo's `tests/agent-landing.test.yaml` is the example of a skill by name: `goto: /`, then
`agent: qa-landing-mobile` on the Pixel 7 page; its `tests/agent-inline.test.yaml` writes the
agent's part in the test. A skill is the way to share one agent plan between tests, and to run it
on its own as an [agent check](#agent-checks); a part only this test needs is written in it.

**Written in the test.** The engine fills a skill in from it (`engine/inline-agent.ts`): `do` is
its steps, the title and description come from the test's name, each check gets a screenshot
`NN-check.png`, the report is the default one, and `fail_if` defaults to "the page shows an error,
404 or 5xx, or something a user would see as broken: cut-off or overlapping text, a broken image,
sideways scrolling". Hermes then reads the same `SKILL.md` a named skill gives it (attached, as
below), named `qa-inline-step`. Only a `fail_if` case (`RESULT: FAIL`) fails the step: whatever
else the agent finds, each `WARNING:` line of its report and each check not answered yes, is an
`ai review` note on the test, never a failure. Everything else below holds for it as for a named
skill: the tier with `agent: true`, `read_only` or `records_activity` only (`creates_data` is
refused at its line), the write guard, the time cap, the `agent` note (which says "written in the
test" in the console) and `ai review` when it cannot run. `arguments` is handed to the agent after
the environment, as with a skill. `nemo validate` and the console's check read it like any step,
its mistakes at its line (`fail_iff` is an unknown field; a step with both `skill` and `do` is
refused), and the editor schemas give its fields. A console hands a stored test with one only
to a commit whose `nemo-qa` knows it (`inline-agent-step` in its console protocol); an older
branch's run leaves it out, with a note on the run (upgrade its `nemo-qa`).

**Which skills.** The project's (`hermes/skills/<name>/skill.yaml`), or in a console's run the skill
store's version for the environment's `skill_channel`, which the console writes into the run's
folder (`stored-skills/`, `E2E_STORED_SKILLS`) and records on the run; a retry runs the versions
its parent ran, taken from the store again (never from the parent's folder). A version the store
no longer has (its skill was deleted) is left out, with a note on the run: an agent step naming it
fails ("agent: <skill> v<n> is no longer in the store"), never running the repo's skill of that
name or another version; every other test runs as before.
Of two skills with one name, the step runs the store's where the store wins (the skill store) and
it has a version on the environment's channel, else the repo's: unlike an agent check, which
offers no skill of that name until a version is promoted to prod, a step on prod then runs the
repo's. Only `read_only` and `records_activity`
skills: one that creates data is refused, since the test's cleanup could not find what Hermes
made. A `read_only` skill runs behind the engine's guard, not only its prompt: while Hermes runs,
every request of the test's browser context that is not a read (GET, HEAD, OPTIONS) is aborted
before it leaves, from the test's page and from any page Hermes opens in that context. One to the
app (its site or `api_url`; telemetry paths aside) adds an `ai review` note naming it, "agent
<skill> is read-only: the engine blocked what it tried to write: POST /…", and the step goes on
(an error toast the app shows right after a blocked request is not held against the test). A
`records_activity` skill has its prompt only: it is meant to record the account's own activity,
which the engine cannot tell apart from other writes. `nemo validate` and the console's check refuse an unknown skill, or one that creates data,
at its line. CI has the repo's skills only: it fetches stored tests, not stored skills, so a
stored test whose agent step names a skill only the store has does not load there.

**Where it runs.** Only in a tier with `agent: true` (`ai` here: it spends AI credits, runs after
a green smoke tier and never retries); elsewhere `nemo validate` refuses it (`tier "smoke" does
not allow agent (set tiers.smoke.agent: true)`). Its model is `ai.agent`:

```yaml
ai:
  agent: { model: tools, max_turns: 60, time_cap_s: 900 }
tiers:
  ai: { agent: true }
```

`model` is a role of `ai.models` with tool calling and vision. Locally and in CI Hermes calls it
with your key: an OpenAI role through Hermes's custom provider, an Anthropic one through Hermes's
own. In a server console's run it goes through the [model proxy](#model-proxy)'s OpenAI route with
the run's token, so there it must be an OpenAI role (with an Anthropic one the step does not run).
A role's `params` do not reach Hermes. `max_turns` (5 to 200) and `time_cap_s` (60 to 3600) are
Hermes's own limits for one step; the step adds `time_cap_s`, a minute's grace and 30 s to the
test's timeout.

**When it does not run.** Where AI is off (`ai: false` on the environment or the profile), with no
`ai.agent`, once the run's budget is spent, or when the model has no key, the step passes with an
`ai review` note, "agent <skill> did not run: …": never a silent pass. In CI a run whose tests use
`agent` stops at start without a runnable Hermes or the model's key (listing tests does not).

**The browser.** A test whose steps use `agent` (in its templates and repeats too) is tagged
`@agent-step`, for listings and `--grep`. `engine/yaml.spec.ts` also gives it the annotation
`agent-step`, and only that annotation gets the test the agent browser (`engine/agent-browser.ts`):
a Chromium of its own, launched with a remote-debugging port on 127.0.0.1, with the test's context
made as Playwright makes it (the device, the sign-in, the timeouts, the trace). A tag from a file's
`tags` or a title gets nothing. The port counts only once a probe tab shows up there; otherwise
another browser holds it, and the launch tries another port (three tries). Before Hermes starts,
the step checks that the test's page is listed at the port, so Hermes never attaches to another
run's browser. Every other test runs in the worker's browser as before, with no port.

**A known risk: the port is open to the machine.** The remote-debugging port listens on
127.0.0.1 without a password, and the agent browser is signed in as the test (on prod too). Any
process of the machine may attach to it while the test runs, other users' included: on a server
console, the branch code of another run going at the same time (another runner user) could drive
this run's signed-in browser. It is accepted for now, as for agent checks, whose Hermes browser
has a debugging port too. Where that matters, run one run at a time on the console that tests a
guarded environment (`QA_CONSOLE_MAX_ACTIVE_RUNS: 1`), or give each runner a network namespace
of its own.

**The skill, attached.** The step fills the skill in for a test's browser
(`renderSkill(…, "attached")`: the same `skill.yaml` and nemo-qa's `hermes/skill-template.md` as
`nemo skills`). Hermes starts from the current page, does not log in or open the vault, uses this
tab only (no new tab, no named session), and ends with `RESULT: FAIL — the test's session was
lost` when a page asks it to sign in. The step attaches what Hermes read as
`agent-<n>-SKILL.md`.

**Its files.** Each step has a Hermes home of its own: `<run folder>/agent-steps/<test id>-r<retry>-<n>/`
in a console's run, else `reports/agent-steps/…` (git-ignored). Its `config.yaml` attaches to the
port (`browser.cdp_url`), names the model and the tools (`browser`, `terminal`, `skills`,
`vision`, `todo`) and refuses whatever would need an approval. The model key, or the console's run
token, is in the home's `.hermes/.env` (readable by its owner only) while the chat runs, and
nowhere else: not in `config.yaml`, the command line or Hermes's environment. The step exports
Hermes's session only to read what it spent and deletes it at once (it holds the whole
transcript); Hermes's stream is what it keeps and attaches. Run through Hermes's launcher script
(`~/.hermes/hermes-agent/.hermes/bin/hermes`), Hermes prepared a runtime of its own in every new
home before the chat started: about 380 MB and 14 s, which a console's run would pay for each
agent step. The installed venv's `hermes` (what the Dockerfile and `nemo ci install-hermes` link,
and what [Agent tests](#agent-tests) points `QA_CONSOLE_HERMES` at on a Mac) is expected not to
prepare one per home; that is not measured yet. Point `QA_HERMES` and `QA_CONSOLE_HERMES` at the
venv's `bin/hermes`. Under `reports/agent-steps` a home is kept and used again by the next local
run of the same test (its old screenshots and stream are removed first).

**The result.** `RESULT: PASS` passes the step; `RESULT: FAIL` fails it with that line. Past
`time_cap_s` and a minute's grace the step stops Hermes (its processes, then its gateway; the key
file goes) and fails "the agent did not finish within <time_cap_s> s"; a test that times out or
is stopped stops its Hermes too. The step is never run again after a rate limit (it would be paid
for again). It attaches each screenshot (`agent-<n>-<file>`) and Hermes's stream, and leaves an
`agent` note: the outcome, the skill (and its store version), the model, every check of the skill
with its verdict and screenshot ("no verdict recorded" for one the agent did not answer; it may
record several in one command, `echo … && echo …`, and the last verdict of a check counts), the
report and what it spent, which counts against `budget_usd_per_run`. A tab
Hermes opened of its own, outside the test's context and so signed out, adds an `ai review` note
(read once the chat ends, before Hermes's gateway stops; a reading that fails says so: "could not
check for tabs the agent opened: …"). An attachment that fails fails the step once its note is
written.
In the console the note shows on the step's row: **Agent: passed**, **Agent: failed**, **Agent:
out of time** or **Agent did not run**, the skill and the model, why, each check as an `ai_check`
row shows it, the screenshots, and **The agent's report**, folded.

**Hermes.** The step runs `QA_HERMES` (a path), else `hermes` on the PATH; a console's runs get
`QA_CONSOLE_HERMES`. **In CI** `nemo ci run` asks whether the run's tests use `agent` (`nemo ci
uses-agent`); only then it installs Hermes Agent (`nemo ci install-hermes`: the commit nemo-qa
pins, `HERMES_COMMIT` in `engine/hermes/version.ts`, the image's too, into
`~/.cache/nemo-hermes/<commit>` or `QA_HERMES_CACHE`, never `~/.hermes`) and sets `QA_HERMES`.
Both CIs cache that folder, keyed on `package.json` (where the `nemo-qa` version is); the first
install takes a minute or two. A run without agent steps installs nothing. The model key is the one
CI already has (`QA_AI_OPENAI_KEY`, `QA_AI_ANTHROPIC_KEY`).

**Locally:**

```bash
E2E_ENV=demo E2E_PROFILE=post-deploy QA_HERMES=<path to hermes> \
  npx nemo test -g "an agent finds nothing broken"   # in the demo project; QA_AI_OPENAI_KEY in .env
```

One run of the demo took about three minutes, the home's first preparation included, saved 5
screenshots and cost about 8 cents on GPT-6 Luna.

## Crystallized tests: the agent explores, the tests guard

An agent run costs a few cents and is never quite the same twice; a YAML test is free and
deterministic, but someone has to write it. Crystallizing joins them: after the agent passed, nemo
turns what it did and verified into an ordinary YAML test, and keeps it only if a plain run of it
passes. From then on that test runs on every deploy with no agent; the agent goes back only where
it fails, or to new ground.

```bash
npx nemo-qa agent https://edplay.ai "open the mobile menu and go to the pricing page, check prices are readable" --crystallize
# … the agent's run, as without it …
# PASS: nothing in fail_if happened
# Crystallized: nemo-crystallized/open-the-mobile-menu-and-go-to-the-pricing-page-check.test.yaml (the test has 6 steps (2 from the agent), 3 checks), verified: passed
```

- **`nemo agent … --crystallize [file]`** writes the test where [the option](#nemo-agent-the-ai-agent-on-any-site)
  says: a file of its own, never over one that is there (a default name gets `-2`, `-3`…; a file
  you name that is there is refused). With `--save`, the saved project's agent test does not
  crystallize again on each run.
- **An `agent` step with `crystallize: true`** (a skill by name or written in the test) writes a
  proposal next to its test, one per test and agent step: `<file>.<test>.crystallized.yaml`
  (`tests/ai/landing.opens-the-menu.crystallized.yaml` beside `tests/ai/landing.test.yaml` for its
  test "Opens the menu"; in a console's run, the run's folder). It never edits the test, never
  writes over a file that is there (a proposal you edited stays; the next one gets `-2`) nor
  through a link, and a `.crystallized.yaml` is not a test file, so it does not run until you save
  it as one.
  What came of it is the test's `crystallized` annotation. A console hands a stored test with one
  only to a commit whose `nemo-qa` knows it (`crystallize` in its console protocol); an older
  branch's run leaves it out, with a note on the run.
- **`nemo_agent` with `crystallize: true`** ([nemo mcp](#nemo-mcp-nemo-for-your-coding-agent))
  returns the test's YAML and its file, for the coding agent to add to the project.
- **The console:** an agent step that crystallized says so on its row, and **Keep as a test** opens
  the verified test in the test editor (its path beside the test it came from), saved through the
  test store like [Write with AI](#writing-a-test-with-ai): never over a test that is there.

**What the test is made of.**

1. *What the agent did, as the page saw it.* While Hermes works, the engine watches the test's
   page, not Hermes's words: a listener in the page reads each clicked element and each field
   typed in at that moment with the [recorder](#test-store)'s own code, and the locator is chosen
   by its rules (test id, role and name, label, placeholder, text; CSS last), within its landmark
   (`in: banner`, `in: navigation`…) so a link the header and the footer both have is found once.
   Navigations come from the browser. Clicks, typing (one `fill` per field) and Enter, Tab and Escape become
   `click`, `fill` and `press`; scrolls and screenshots are not steps. A password field's value is
   never read, and a value holding a key, token or password of the environment is left out.
   Only clicks a person could make: an agent may click an element by script where no one could
   (a footer link under an open menu). Such a click becomes the same link where a person can reach
   it (the menu's), else a `goto` to its page; another control clicked that way is left out. Each
   is said in the header's notes, and the verification decides.
2. *Simplified.* A navigation right after a click is the click's doing; going to where the page
   already is drops it, and what was done there since it loaded (the page starts afresh: an open
   menu is closed); a page left untouched, and a dead end (a click that led away and straight
   back, with what was done on that page before it) are dropped; typing in one field is one
   `fill`. A `goto` keeps no query parameter that may carry a secret (an OAuth `code` or `state`,
   a token, a signature, a session, a magic link's…) and no fragment but an anchor; a page off the
   site is left out and noted by its origin only.
3. *What it verified, as assertions, best first.* A text the agent quoted that the final page
   shows exactly once becomes `expect_visible`, the final path it named `expect_url`, and on a
   phone, when sideways scrolling was a `fail_if` or a check, `expect_fits_width` (each checked
   against the final page first). Each check it answered yes becomes an `ai_check` (one cheap
   judge call per run). Its `fail_if`: errors, 404 and 5xx are the error check every test ends
   with; what is left is one `ai_check` ("Is the page free of these problems: …?").
4. *Verified.* Once the test's own steps passed, the crystallized test (its steps before the agent
   step, then these) runs as a plain test in a fresh context of the same browser: the same
   environment and device, under the same write guard. Crystallizing adds no writes: only a
   `read_only` agent is crystallized, and anything the agent or the verification sends that is
   not a read (GET, HEAD, OPTIONS) keeps nothing, whether to the app or to any other site (a
   newsletter widget's API, a beacon): the guard blocks it there, but a plain run of the test
   has no guard and would send it. Only telemetry (the default paths of
   `ai.author.ignore_writes`: `/collect`, `/track`, `/beacon`…) is let be. A failing assertion is dropped and it runs again, at most twice; a
   failing step that is not an assertion, or a third failure, keeps nothing, and the summary says
   why, naming the step (`step 3 of 4 (click {role: link, name: Pricing, in: contentinfo}) failed:
   …`). An `ai_check` not judged pass is dropped like a failing one: AI never turns a red test
   green. Never a red test.
5. *Where it came from.* Its header says it was crystallized from an agent run, on which date, by
   which model, the task, the agent's verdict and what was dropped; its tags add `crystallized`.
   Its suite is the agent test's, marked `(crystallized)`: every YAML test is one Playwright test
   of one spec, where the same suite and test title twice stop the whole run, and the test it
   came from is often beside it. Crystallized into a project where that title is taken already
   (the same task again), it is `(crystallized 2)`, `(crystallized 3)`…

```yaml
# Crystallized by nemo 0.4.1 from an agent run on 2026-12-07, model gpt-6-luna.
# Task: open the mobile menu and go to the pricing page, check prices are readable
# The agent's verdict: PASS
# Verified: a plain run of this test passed.
# It replays what the agent did, with no agent: deterministic, and free but for its 1 ai_check
#  step (one judge call each).
suite: The agent on edplay.ai (crystallized)
tier: ai
tags: [agent, crystallized]
tests:
  - name: open the mobile menu and go to the pricing page, check prices are readable
    steps:
      - goto: /
      - click: { button: Open menu, in: banner }
      - click: { role: link, name: Pricing, in: navigation }
      - expect_url: { contains: /pricing }
      - expect_fits_width: true
      - ai_check: "Is the page free of these problems: something a user would see as broken; …?"
```

**What it does not crystallize (yet).** An agent check (Hermes's own browser, not the test's: the
engine cannot watch it); an agent step inside a template, in a test with `each` rows, or after
another agent step (its verification would run the agent again); an agent that did not pass, or a
test that failed after it. Each says why in its `crystallized` note (and on the console's row).
What the verification's `ai_check` steps spend counts in the run's budget and in `nemo agent`'s
spend.

## Writing a test with AI

Describe what to check; the AI walks it in a browser with nemo's own steps and writes the test:

```bash
npx nemo author --env demo "On a phone, the FAQ question about where data lives opens its answer"
npx nemo author --env staging "the contact form sends a message" --verify 2 --save
```

- **How:** the Playwright project `<env>:author` (`engine/author.spec.ts`) opens the site signed in, on the
  environment's device, and shows the model the screen and the ARIA snapshot; the model calls one
  step at a time (`goto`, `click`, `fill`, `press`, `expect…`, `ai_check`) and sees the page again.
  A step that fails is not kept. When the goal is reached it adds the assertions that prove it
  and calls `finish`. The draft is `reports/author/<run id>/<slug>.test.yaml`, with
  `result.json` (every step it tried) and a screenshot per turn.
- **The agent's look:** when the description asks for what no exact step can prove (layout,
  wording, "anything broken"), the model calls `agent_look` and the draft ends with an inline
  [agent step](#agent-steps) (`- agent: { do, fail_if, checks }`, read-only) in the tier with
  `agent: true` (`ai` here). It is not run while the author walks; the verification runs Hermes
  for it. Offered only with an `ai.agent` section and a tier with `agent: true` the environment
  allows; the verification needs Hermes and the agent model's key, or the draft stays unverified.
- **Verified:** the draft is then run on its own, without retries, `--verify` times in a row
  (default 1); an `ai_check` in it counts only when judged `pass`, an agent step only when it
  passed. Only a verified draft is saved:
  `--save` copies it to the environment's tests folder (`tests/<tests>/`, else `tests/authored/`),
  never over a file. Read it, then commit it.
- **Safety, in the engine (not the prompt):** never on a `guarded` environment (write on staging;
  the test runs on prod too). One step per model reply, looked at in between. A `goto` off the site
  is refused, and a step that leaves it ends the case. A `click`/`press` target is found first
  (waited for; not found = refused) and refused when its text, label, value, alt, title or link
  path holds a word of `ai.author.avoid` (pay, buy, checkout, purchase, publish, delete, remove,
  sign out, signout, log out, logout, unsubscribe); so is a `goto` path with one.
- **Writes are seen on the network:** a request that is not a read (POST, PUT, DELETE …) to the
  app (its site, its `api_url`), or a form sent anywhere, is a write; telemetry paths
  (`ai.author.ignore_writes`: collect, log_event, trackevents, beacon, Sentry …) are not. Where
  the environment does not set `author_writes: true`, every such request is stopped before it
  leaves and the step is not kept (the page goes back to where it was). Where it does (staging
  here), a test that wrote is `regression`, tagged `writes`, runs only there
  (`environments: [staging]`) and is not cleaned up.
- **Settings:** `ai.author: { model, max_actions: 30, avoid: […], ignore_writes: […] }`, a role
  with tool calling and vision; `max_actions` counts every tool call. `params` on a model go into the request as they are: OpenAI's reasoning models take
  tools in Chat Completions only with `params: { reasoning_effort: none }` (the role `tools` here).
- A test file may name the environments that run it: `environments: [staging]`.
- **In the QA console**, two ways to the same author run:
  - **Tests → New test → Write with AI**, in the editor: the description and an environment
    that is not guarded; the panel follows the author's step (**Open the run** shows it all), and
    its draft lands in the editor, verified or not (a note says which), to be checked, tried and
    saved like any test ([Test store](#test-store)).
  - **New run → Write a test**: the run page shows the author's steps live, then the result, the
    verification and the draft's YAML; **Add to tests** saves a verified draft into the
    [test store](#test-store), at `tests/<the environment's folder, else authored>/<name>`,
    never over a test that is there (with the default `folder` store on a Mac: the project's
    `tests/`, to commit), **Write it again** starts over.

  On a server console the author's model calls go through the [model proxy](#model-proxy). API:
  `POST /api/author-runs` `{ env, goal }`, `GET /api/runs/<id>/author`,
  `POST /api/runs/<id>/author/save`.

## A test file

```yaml
suite: Landing pages on a phone           # like describe()
tier: smoke                               # smoke | regression | ai (nemo.config.yaml tiers)
tags: [demo, mobile]                      # --grep @mobile
setup: []                                 # like beforeEach(): data through the API (see Setups)
each: { as: section, from: data/demo-pages.yaml } # like test.each(): one test per row
tests:
  - name: opens ${section.name}
    timeout: 2m                           # optional; skip: true / only: true also work
    steps:
      - goto: ${section.path}
      - expect_url: { matches: "${section.path}/?([?#]|$)" }
      - expect_visible: { css: h1, has_text: "${section.heading}" }
      - expect_fits_width: true
      - ai_check: Does the page look right on a phone?
        unless: section.plain             # skip the step when the row's variable is truthy
```

The demo's `tests/` (`npx nemo init --example`) is the working example: the public landing of
edplay.ai on a phone (environment `demo`), no account and no `.env` needed. `npx nemo test` runs
its smoke tier; `agent-landing.test.yaml` and `agent-inline.test.yaml` (tier `ai`, profile
`post-deploy`) also need Hermes and a model key ([Agent steps](#agent-steps)).

The editor completes and checks test files with no line of their own: `nemo init` maps
`tests/**/*.test.yaml`, `templates/**/*.template.yaml`, the config and the skills to the schemas
in `.nemo/schema/` (`.vscode/settings.json`, for the YAML extension), and `nemo test`, `nemo
validate` and `nemo schema` write those schemas whenever they are missing or out of date (they
hold the project's own steps, setups, templates and kinds). Folders under `tests/` follow the
tiers by convention; the `tier` field is what counts.

## Steps

| Step | Argument |
|---|---|
| `goto` | URL or path (paths are relative to the environment's `base_url`) |
| `click` | target |
| `fill` | target + `value` |
| `press` | a key for whatever has focus (`press: Escape`), or target + `key` |
| `expect` | target + any of `visible`, `checked`, `enabled`, `contains`, `matches` (a regex), `count` |
| `expect_visible` / `expect_hidden` | target |
| `expect_url` | exactly one of `contains`, `starts_with`, `matches` (a regex); retries, so it also catches a late redirect |
| `expect_no_errors` | `true` — the error check below, at this point of the test |
| `expect_fits_width` | `true` — the page is no wider than the window: nothing scrolls sideways (the phone check; names the element that sticks out) |
| `repeat` | `until` (a target), `max` rounds (default 25), `steps` — runs the steps until the target shows |
| `track` | `kind` + `title` — registers data made through the UI for cleanup |
| `ai_check` | a question for the [AI judge](#ai), or `{ question, blocking: false }`: a confident "fail" fails the step (unless not blocking), an unsure or missing answer marks the test for review |
| `agent` | a skill's name, `{ skill, arguments }`, or the agent's part written here, `{ do, fail_if, checks, safety, side_effects, arguments }` — Hermes runs it in this test's browser, from this page ([Agent steps](#agent-steps)); only in a tier with `agent: true` |

Every step also takes `name` (report title), `when` and `unless` (a variable path). In the report
each step is numbered (`03`, and `03.1`, `03.2` inside a template or a `repeat` round) and points
at its YAML line.

```yaml
- repeat:                                  # one round per question of a quiz
    until: { text: Quiz Completed }
    max: 10
    steps:
      - click: { role: radio, nth: 0 }
      - click: { button: Check answer }
      - click: { button: Continue }
```

**Error check.** Every test ends with it (`error_monitor.auto_check`); it fails the test on a
403/404 page, an error message on the page (nemo's own texts, and the app's in
`error_monitor.error_phrases`, e.g. `["workspace not found"]`), an error toast or alert, an API 5xx/401/403 response,
or the app leaving for the login page; with `error_monitor.console_errors` also console errors and
uncaught exceptions, with `site_errors` every 4xx/5xx of the site's own origin. Accept a known error with a regex in
`error_monitor.ignore` instead of switching the check off.

**API rate limit.** The API answers 429 past 300 requests a minute per user, and every test boots
the app afresh, so a busy run can reach it. A 429 is not an app error:
- the engine's own API calls (setups, cleanup, sweep) wait until the limit resets and retry;
- when a step fails after the page got a 429, the steps from the page's `goto` run again once the
  limit resets (up to twice), if every step in between only checks the page (`expect`,
  `expect_visible`, `expect_hidden`, `expect_url`, `expect_fits_width`, `expect_no_errors`). The
  report shows a `rate limited` annotation;
- a test that still fails says in its error that the rate limit refused requests of the page.

**Targets** use exactly one of `button`, `role` (+ `name`), `text`, `css`, `placeholder`,
`label`, `testid`, plus optional `in: <role>` (e.g. `in: dialog`), `exact` (default `true`,
case-sensitive), `has_text` / `has_not_text` (keep the matches that contain, or lack, a text —
e.g. a row by its title) and `nth`.

**Variables:** `${env.name}`, `${env.base_url}`; each row (`${section.name}`, `${section.path}`);
whatever the setups set (below). A number in the path picks a list item: `${order.items.1.name}`.

## Setups

A setup prepares a test's data before it runs, through the app's API: a fresh record, titled with
the data prefix and registered for cleanup (mode `creates`), or one that already exists (mode
`readonly`); it puts what the test needs into a variable, e.g. `${order.url}`. None ship — they
are the app's own: `defineSetup({ name, mode, params, run })` in the project's
`nemo.plugins.ts` ([Plugins](#plugins)); the editor schemas offer it at once.

```yaml
setup: [order]                                   # like beforeEach()
setup: [{ order: { as: other_order } }]          # params, e.g. a second one in another variable
```

A read-only tier may not use a creating setup, and an environment without an account no setup.

## Test data and cleanup

- Everything a test creates is named `<data_prefix><run id> <test title>` (`${test.data_title}`)
  and registered: setups do it themselves; data made through the UI is registered with
  `- track: { kind: order, title: "${test.data_title}" }`.
- The kinds are the app's: one **gateway** per kind in `nemo.plugins.ts` (`gateways`,
  [Plugins](#plugins)) reads a record back by id, lists the test user's own and deletes one,
  through the app's API (`ApiClient`: `get`, `find`, `post`, `delete`). Who the test user is
  comes from one hook, `testUserId` there. None ship; until they are written, `track` refuses
  every kind and `nemo sweep` has nothing to look for.
- The run id is the CI build number, or `c<date>-<time>-<random>` for a local run.
- After the test, per `cleanup` in the config: a passing test deletes its data; a failing one
  keeps it and the report lists it under "kept for debugging"; a test interrupted by a stopped run
  (Ctrl+C, the console's Stop) follows `on_interrupt` (delete).
- Before deleting, the record is read again and must still start with the prefix, not be
  protected and belong to the test user — anything else is skipped and reported, never deleted
  (`engine/cleanup/guard.ts`). A gateway is only ever called through that guard. `testUserId` must
  return a number, and every record a gateway returns is checked as it comes in (`kind`, `id`,
  `title`, `ownerId` a number or null, `createdAt` a Date or null, `trashed`; fields of your own
  are kept): a mistake names `nemo.plugins.ts`, the gateway and the call. A record with no owner is
  never deleted.
- `nemo sweep` deletes the test user's prefixed leftovers older than `sweeper.older_than`;
  `--run <run id>` takes one run's data instead, whatever its age. Without `--apply` it only
  lists them, it stops if there are more than `max_deletes`, and `--json` prints one JSON object.

Built-in variables: `${env.name}`, `${env.base_url}`, `${run.id}`, `${run.timestamp}`,
`${test.title}`, `${test.data_title}`.

## Templates — reusable blocks of steps

A template (`templates/**/*.template.yaml`) is a named block of steps with typed params; a test
calls it like a step. Example, the demo's `templates/menu-link.template.yaml`:

```yaml
template: open_menu_link                           # becomes a step keyword
title: open ${params.link} from the mobile menu    # its report title
params:
  link: { type: string }                           # string | number | boolean | duration
steps:                                             # a default makes a param optional
  - click: { button: Open menu }
  - click: { role: link, name: "${params.link}", in: dialog }
```

```yaml
# in a test
- open_menu_link: { link: Pricing }
```

- Inside a template, `${params.x}` and `when: params.x` read its params; everything else
  (`${section.…}`, what the setups set) is the test's own variables, shared in both directions.
- Templates may call templates; params are checked when the files load (missing, unknown, wrong
  type) and again at run time for `${…}` values. Calls that loop are rejected.
- The editor schemas hold every template, with its params, for autocompletion.

## New test from a scaffold

`npx nemo new <tier> <path> ["Suite name"]` copies nemo-qa's `scaffolds/<tier>.test.yaml` to
`tests/<tier>/<path>.test.yaml` with the suite name filled in.

## Adding a step

A step of your own is `defineStep({ keyword, schema, describe, run })` in `steps` of
`nemo.plugins.ts` ([Plugins](#plugins)); set `observesOnly: true` when it only looks at the page
(a rate-limit replay may then run it again). Its keyword may not be a built-in step's. The next
`nemo test`, `nemo validate` or `nemo schema` puts it into the editor schemas. A step every
project would want belongs in nemo itself (`engine/steps/`, [CONTRIBUTING](../CONTRIBUTING.md)).

## Plugins

The app's own code lives in the project, never in `node_modules`: one file at its root,
`nemo.plugins.ts` (or `nemo.plugins.js` / `.mjs`; the first found is loaded), that `nemo init`
writes empty. Every part is optional:

| Part | What it is |
|---|---|
| `setups` | `defineSetup(…)`: records a test creates or finds before it runs (`setup:`, [Setups](#setups)) |
| `gateways` | one per kind of record the tests create: `{ kind, fetch, listOwned, remove }` ([Test data and cleanup](#test-data-and-cleanup)) |
| `testUserId` | `async (api) => number`: the id the app's records name their owner by; cleanup and `nemo sweep` need it |
| `steps` | `defineStep(…)`: YAML step keywords of your own ([Adding a step](#adding-a-step)) |
| `signIn` | `async ({ page, environment, credentials }) => …`: a sign-in other than the email + password form (`login` in the config), e.g. SSO or several steps; nemo saves the session after it |

```ts
import { definePlugins, defineSetup, z } from "nemo-qa";
import type { IResourceGateway } from "nemo-qa";

const orderSchema = z.object({ id: z.number(), title: z.string(), owner_id: z.number() });

const orders: IResourceGateway = {
  kind: "order",
  fetch: async (api, id) => {
    const order = await api.find(`/api/orders/${id}`, orderSchema);
    return order && { kind: "order", id: order.id, title: order.title, ownerId: order.owner_id,
                      createdAt: null, trashed: false };
  },
  listOwned: async (api, ownerId) =>
    (await api.get(`/api/orders?owner=${ownerId}`, z.array(orderSchema))).map((order) => ({
      kind: "order", id: order.id, title: order.title, ownerId: order.owner_id,
      createdAt: null, trashed: false,
    })),
  remove: (api, record) => api.delete(`/api/orders/${record.id}`),
};

const order = defineSetup({
  name: "order",
  mode: "creates",
  params: z.object({ as: z.string().default("order") }),
  run: async ({ as }, { api, resources, variables }) => {
    // ${test.data_title}: the data prefix, the run id and the test's title (cleanup finds it).
    const { data_title: title } = z.object({ data_title: z.string() }).parse(variables.test);
    const created = await api.post("/api/orders", { title }, orderSchema);
    resources.track({ kind: "order", id: created.id, title, url: null });
    variables[as] = { id: created.id, url: `/orders/${created.id}` }; // ${order.url}
  },
});

export default definePlugins({
  setups: [order],
  gateways: [orders],
  testUserId: async (api) => (await api.get("/api/me", z.object({ id: z.number() }))).id,
});
```

- **What `nemo-qa` exports** for it: `definePlugins`, `defineSetup`, `defineStep`, `dataPrefix()`
  (the project's `safety.data_prefix`: what a gateway finds its records by, or a setup titles
  more than one record with), zod's `z` and Playwright's `expect` (so the project installs
  neither, and gets the instances the engine uses), and the types (`IResourceGateway`, `IRegisteredSetup`, `IRegisteredStep`,
  `IEnvironment`, `ISignInArgs`, `IRunContext`, `ApiClient`, …). Everything else in the package
  is the engine's own, with no promise between versions.
- **The API client** (`api`, in every part): `get` and `find` read what an answer's `data` wraps
  (the whole answer when there is none), `getBody` the whole answer (a list's paging, e.g.
  Laravel's `meta.last_page`); `post` and `delete`. `api.environment` is the environment it
  talks to (its `name`, `baseUrl`, `apiUrl`): a gateway gets nothing else, so it reads a host or
  an alias from there.
- **Checked when it loads**, once per process: each part must have its shape, and a mistake is one
  line naming the file and the part (`nemo.plugins.ts: testUserId …`), not a stack trace from a
  registry. A file that throws is reported the same way. A step keyword, setup name or gateway
  kind that is already taken (a built-in step, or twice in the file) is refused.
- **Safety stays the engine's:** cleanup and `nemo sweep` call a gateway's `remove` only through
  `engine/cleanup/guard.ts` (the prefix, the protected titles, the test user's ownership,
  re-read live), never around it.
- **TypeScript** needs no build: Playwright's own transform loads it in the test processes, and
  `tsx` (a dependency of `nemo-qa`) in the CLI and the console (validate, sweep, cleanup, the
  recorder).

## Hermes agent skills

A project's `hermes/skills/` holds its skills (named `qa-…`, or with the team's own prefix:
`edplay-smoke`; a prefix, then words, lowercase and joined by hyphens) for
[Hermes Agent](https://github.com/NousResearch/hermes-agent): an AI agent that drives the browser
from the command line for exploratory checks. What every skill shares ships in `nemo-qa`
(`node_modules/nemo-qa/hermes/`): `qa-shared.md`, the contract every skill follows
(environments, vault login, safety rules, screenshots, marking what is wrong),
`skill-template.md`, `qa-mark.js` and the skill templates.

The demo has one: `qa-landing-mobile`, the edplay.ai landing on a phone (environment `demo`,
no login) — the same page the demo's YAML tests check, looked at the way a tester would. Start
your own from a skill template (the console's Tests → **Agent** → **New agent test**). A skill
runs on its own, as an [agent check](#agent-checks), or inside a YAML test, as an
[agent step](#agent-steps).

```bash
bash node_modules/nemo-qa/hermes/install.sh   # in the project: links its skills and the shared files into ~/.hermes (backs up what was there)
hermes -z "/qa-landing-mobile demo" --accept-hooks
```

- Edit the skills in the project: `~/.hermes/skills/<name>` are symlinks to its `hermes/skills`.
  Most skills are in the QA console's [skill store](#skill-store): `nemo-qa-console skills pull`
  writes them into `~/.hermes/skills` (`QA_CONSOLE_SKILLS_*` in `.env`; for this a key that may
  read is enough).
- Logins come from the Hermes vault (`hermes vault add` per login origin); the script-based skills
  read `QA_<ENV>_EMAIL` / `_PASSWORD` from `~/.hermes/.env`.
- Screenshots go to `~/nemo-output/smoke-screens/<env>/<skill>/`; make `~/nemo-output` a symlink before
  installing to keep them elsewhere.
- What a skill finds wrong on a page it also shows marked: before a `<name>-marked.png` screenshot
  the agent loads nemo-qa's `hermes/qa-mark.js` into the page and frames each problem in red, draws a
  dashed "Missing" frame where something should be, or a banner for what has no place on the
  screen (the shared contract → Marking what is wrong). The marks live in the agent's browser
  only. A skill needs no code of its own for it; one that should also show what it found asks for
  green frames (`qaMark.ok`).

### Writing a skill

A skill is a folder `hermes/skills/<name>/` in the project with two files: `skill.yaml`, what the
skill does (edit this one), and `SKILL.md`, the file Hermes reads, which `nemo skills` writes from
it (never edit it by hand). What every skill shares is Markdown in `nemo-qa`: `hermes/skill-template.md` holds the
base of every `SKILL.md` (the safety paragraph, Setup and the arguments, the Screenshots and Report
sections), and `hermes/qa-shared.md` the rules all of them follow (environments, the vault
login, test data, browser mechanics).

```bash
npx nemo skills      # after changing a skill.yaml (or upgrading nemo-qa): writes the SKILL.md files
npx nemo validate    # fails while a SKILL.md is out of date or a skill.yaml is wrong (CI runs it)
```

| Field | What it says |
|---|---|
| `description` | what the skill checks and when to use it: Hermes's list of skills and the console's New run show it |
| `title`, `summary` | the heading of its `SKILL.md`, and what it does in a few sentences |
| `safety` | `read_only`, `records_activity` (the test account's own progress or attempts) or `creates_data`; `side_effects` says what exactly, `ai_credits: true` that it spends AI credits |
| `arguments` | what it takes besides the environment, e.g. an asset type |
| `start_at` | the page it starts on, e.g. `/dashboard/quizzes` |
| `rules` | what to keep to all along |
| `sections` | more sections before the steps (`title`, `text`), e.g. a one-time setup |
| `steps` | what to do, in order: one Markdown text each |
| `screenshots` | `folder` (under `~/nemo-output/smoke-screens/<env>/`) and `files`, each with when to take it |
| `checks` | questions the agent answers by looking at a screenshot (`screenshot`: a file named in `screenshots.files`, `question`); its `SKILL.md` numbers them, and after looking at the screenshot (`vision_analyze`) the agent records each answer with one terminal command, `echo "VERDICT <n> · <verdict> · <confidence 0 to 1> · <why>"`, the verdict `yes`, `no` or `unsure`. The console shows it on that step, titled `Check <n>: <question>`; a `no` shows in fail tone, and `fail_if` still decides PASS or FAIL |
| `report` | what the report gives after its `RESULT: PASS` / `RESULT: FAIL` line |
| `pass_if`, `fail_if`, `not_a_failure` | when it passes (any of; none: whenever no FAIL case holds), when it fails (any of), what does not fail it |

Long texts: `>-` joins their lines into one, `|-` keeps them (a list, a table or a code block in a
step). The editor completes and checks the fields (`nemo init` maps `hermes/skills/*/skill.yaml`
to its schema). A new skill goes into the [skill store](#skill-store): the team's console →
[Tests](#agent-tests) → **Agent** → **New agent test** starts one from a description, a template
or a copy in a form (or takes the file) and checks it;
local and staging run it at once, prod once promoted, and `agent_checks` in `nemo.config.yaml` has
CI run it. Only a skill that runs Playwright scripts goes into git: copy a folder, name it
`qa-…` (the folder name is the skill's), change its `skill.yaml`, run `nemo skills` and
commit both files; the QA console offers it in New run once its branch has it.

## Side effects

The demo (`examples/demo`) only reads a public site. Your own creating setups and `track` make
`[SMOKE] E2E …` records (deleted after a pass, kept after a failure). The smoke tier only reads,
the `ai` tier spends the app's AI credits (and its agent steps the model's). `E2E_ENV=prod` runs the same tiers on prod unless
`allowed_tiers` says otherwise.
