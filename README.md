<div align="center">

<img src="docs/assets/nemo-logo.png" alt="nemo: a pixel-art clownfish" width="120" height="120" />

<h1>nemo</h1>

<p><strong>End-to-end tests for web apps, written in YAML and run by Playwright.<br />
Let an AI agent test your app like a human tester, record tests by clicking through your live
site, and run it all from a console your team shares.</strong></p>

<p>Try it on your own site, no config: <code>npx nemo-qa check https://your-site.com</code></p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License: Apache-2.0" /></a>
  <a href="https://github.com/miroslaws8/nemo/actions/workflows/validate.yml"><img src="https://github.com/miroslaws8/nemo/actions/workflows/validate.yml/badge.svg" alt="Validate" /></a>
  <a href="https://www.npmjs.com/package/nemo-qa"><img src="https://img.shields.io/npm/v/nemo-qa?label=nemo-qa&logo=npm" alt="nemo-qa on npm" /></a>
  <a href="https://www.npmjs.com/package/nemo-qa"><img src="https://img.shields.io/npm/dm/nemo-qa?label=downloads&logo=npm" alt="nemo-qa downloads a month" /></a>
  <img src="https://img.shields.io/github/package-json/dependency-version/miroslaws8/nemo/@playwright/test?label=Playwright&logo=playwright&color=2EAD33" alt="Playwright version" />
  <img src="https://img.shields.io/badge/node-22%2B-339933?logo=node.js&logoColor=white" alt="Node.js 22 or newer" />
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs welcome" /></a>
</p>

<p>
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#features"><strong>Features</strong></a> ·
  <a href="docs/getting-started.md"><strong>Getting started</strong></a> ·
  <a href="docs/guide.md"><strong>Guide</strong></a> ·
  <a href="CONTRIBUTING.md"><strong>Contributing</strong></a>
</p>

<img src="docs/assets/agent.gif" alt="An agent check in the nemo console, the waiting sped up: New run, Agent check, qa-landing-mobile on the demo environment with GPT-6 Luna; the agent's steps and its screenshots of edplay.ai on a phone arrive one by one; it passes, having spent about $0.01, and its screenshot opens large with the Log in link marked as a tap target only 23 px tall" width="900" />

</div>

<br />

nemo tests web apps where they are **deployed** (staging, prod, a public site on a phone). A test
is a short **YAML** file, not code, and **Playwright Test** runs it. Write it by hand, build it
from blocks, or **record** it: click through the live site in the console and each click becomes
a step. An **AI agent** goes through your app the way a human tester would, on its own or as a
step in the middle of a test, and reports PASS / FAIL with the problems marked on its screenshots.
The **console** is where the team starts runs, watches them live, retries, cleans up and writes
tests without git. Before you write anything, `npx nemo-qa check https://your-site.com` opens
your pages on a desktop and on a phone and lists what is broken: error pages, console errors,
failed requests, pages that scroll sideways.

<p align="center">
  <img src="docs/assets/check.gif" alt="A terminal: npx nemo-qa check https://edplay.ai --pages 5 finds five pages, checks each on a desktop and on a phone, and reports no problems: 10 checks passed" width="860" />
</p>

**On every pull request**, the same check runs as a GitHub Action on the preview deployment and
comments with what is broken: a table of pages on a desktop and a phone, the problems in plain
words, one comment updated on each push. It needs `permissions: pull-requests: write`; Vercel and
Netlify workflows are in [check/README.md](check/README.md). `badge: true` on pushes to your
default branch adds a `nemo check | passing` badge for your README.

```yaml
- uses: miroslaws8/nemo/check@v0
  with:
    url: ${{ steps.deploy.outputs.url }}
```

Built at [Edplay](https://edplay.ai), where it tests Edplay's own apps, and shared as open source
for everyone who tests web apps.

```yaml
suite: Landing on a phone
tier: smoke                       # read-only: also the scheduled prod monitor
tests:
  - name: the menu opens and leads to the pricing
    steps:
      - goto: /
      - click: { button: Open menu }
      - click: { role: link, name: Pricing, in: dialog }
      - expect_url: { matches: "/pricing/?([?#]|$)" }
      - expect_visible: { css: h1 }
      - expect_fits_width: true   # nothing scrolls sideways on the phone
```

## Features

<table>
<tr>
<td width="50%" valign="top">

### 📝 Tests without code

A test is a YAML file; nemo turns each one into a Playwright test.
Data-driven tests (`each:`), reusable templates, tags, and editor autocompletion from JSON
Schemas. In the console, a QA person who does not know YAML builds a test from blocks, or
records it by clicking through the live site
([Build a test from blocks](docs/console-help.md#build-a-test-from-blocks)).

</td>
<td width="50%" valign="top">

### 🛡️ Safe on real environments

Everything a test creates carries a prefix in its title and is cleaned up afterwards. Deletion
re-reads each record and refuses anything the test user does not own or that is protected. A
sweeper removes what failed runs left behind.

</td>
</tr>
<tr>
<td valign="top">

### 🚨 Fails on what users would see

Every test ends with an error check: API 5xx/401/403, error toasts and alerts, error pages, a
redirect to the login page. Known errors are accepted by regex. Rate limits (429) are waited
out, not reported.

</td>
<td valign="top">

### 📱 Phones and public sites

An environment can run as a device (`device: Pixel 7`) and without an account;
`expect_fits_width` fails a page that scrolls sideways.

</td>
</tr>
<tr>
<td valign="top">

### 🖥️ A console for the team

Start runs, watch each step live with its screenshot, stop, retry the failed tests, clean up,
follow CI runs, file a failure in [Jira or ClickUp](docs/trackers.md) in two clicks. QA people
write, version and promote tests right in the console (in YAML, from blocks, recorded on the live
site, or with AI), no git needed
([Test store](docs/guide.md#test-store)); CI fetches them too. Locally with no sign-in, or on a
server with OAuth sign-in, roles (viewer, runner, operator), guarded environments and an audit
log.

</td>
<td valign="top">

### 🎚️ Tiers and profiles

`smoke` (read-only, also the prod monitor), `regression` (creates data) and `ai` (spends
credits, so it runs only after a green smoke tier), combined into profiles such as
`post-deploy`.

</td>
</tr>
<tr>
<td valign="top">

### 🤖 An AI judge, with any model

`ai_check: <question>` asks a vision model about the page; when unsure, it looks again and
asks a stronger one. OpenAI-compatible servers (OpenAI, OpenRouter, Gemini, Ollama, vLLM) and
Anthropic, with a budget per run. `npx nemo author` writes a test from a description and keeps it
only if it passes a run of its own; in the console, **Write with AI** puts the draft in the test
editor and says whether it passed. A server console's runs
reach the models through the console ([model proxy](docs/guide.md#model-proxy)), within one
daily AI limit.

</td>
<td valign="top">

### 🐠 AI agents, alone or in a test

[Hermes Agent](https://github.com/NousResearch/hermes-agent) follows a written skill in a real
browser with an OpenAI or Anthropic model, marks what is wrong on its screenshots and reports what
it spent. On its own it is an agent check; as a step (`agent: qa-landing-mobile`, or
`agent: { do, fail_if, checks }` written in the test) it works in the test's signed-in browser,
and the engine blocks every write of a read-only one ([Agent steps](docs/guide.md#agent-steps)).
With `crystallize: true` what it did becomes a plain YAML test, verified by a run of its own.

</td>
</tr>
</table>

<details>
<summary><strong>See a run</strong>: nine smoke tests in the console, with the slowest tests and steps</summary>
<br />
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/console-run-dark.webp" />
  <img src="docs/assets/console-run-light.webp" alt="The nemo console: a run of nine smoke tests, all passed, with the slowest tests and steps" width="900" />
</picture>
</details>

<details>
<summary><strong>See an agent check</strong>: the agent marked a tap target that is too small on a phone</summary>
<br />
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agent-check-dark.webp" />
  <img src="docs/assets/agent-check-light.webp" alt="An agent check in the console: passed, what it spent, and a screenshot on which the agent marked a 20 px tall tap target" width="900" />
</picture>
</details>

<details open>
<summary><strong>See the test builder</strong>: a test recorded by tapping through the site on a phone</summary>
<br />
<img src="docs/assets/record.gif" alt="The console's test editor: Record on the demo environment opens the live site on a phone beside the blocks; a tap on the menu becomes a Click on the button Open menu, a tap on a link becomes a Click on the link Workforce Intelligence" width="900" />
</details>

## How it compares

As of December 2026, from each project's docs and repository:

| | nemo | Playwright | Maestro | Midscene |
|---|---|---|---|---|
| Tests written in | YAML | code (TS, JS, Python, Java, .NET) | YAML flows | JS/TS SDK or YAML |
| Web | yes | yes | beta, Chromium only | yes, plus Android, iOS, HarmonyOS, desktop |
| Record by clicking | yes, in the console | yes (codegen) | yes (Maestro Studio: free, closed source) | no (unverified) |
| AI writes a test from a description | yes, kept only if it passes a run | partly: generator agent, through your coding agent (since 1.56) | partly: through Maestro MCP and your coding agent | partly: through your coding agent (Skills) |
| AI assertions on the page | yes, any model | none built in | partly: `assertWithAI`, experimental, needs Maestro Cloud | yes (`aiAssert`, any model) |
| An AI agent tests the app | yes | partly: the planner explores and writes a plan, the healer fixes tests | no (unverified) | partly: `aiAct` goal-based flows |
| Team console | self-hosted: live runs, retry, cleanup, roles, OAuth | no: HTML report and trace viewer (paid cloud: Azure Playwright Workspaces) | paid cloud (Maestro Cloud) | no: an HTML report per run |
| License | Apache-2.0 | Apache-2.0 | Apache-2.0 (CLI) | MIT |

[Shortest](https://github.com/antiwork/shortest) (tests as plain-English strings, run on
Playwright) is left out: its last release on npm was 0.4.9, on 2025-04-01.

Where nemo is weaker: it is a new project with no community yet, and it tests the web only, in
Playwright's browsers (a phone is an emulated device, not a native app). Its AI features need a
model key, and agent checks need Hermes Agent installed.

<sub>Sources: Playwright [test agents](https://playwright.dev/docs/test-agents) and
[release notes](https://playwright.dev/docs/release-notes) · Maestro
[web support](https://docs.maestro.dev/platform-support/web-desktop-browser) and
[assertWithAI](https://docs.maestro.dev/api-reference/commands/assertwithai) · Midscene
[repository](https://github.com/web-infra-dev/midscene) and
[YAML scripts](https://midscenejs.com/automate-with-scripts-in-yaml) ·
[Shortest](https://github.com/antiwork/shortest).</sub>

## How it works

```
your project                        nemo-qa (npm)
tests/**/*.test.yaml ─┐
templates/, data/     ├─► nemo test ─► the engine (YAML → Playwright Test) ─► reports/
nemo.config.yaml      │                  steps · setups · cleanup · error monitor
nemo.plugins.ts ──────┘                  agent step ─► Hermes Agent in the test's own browser
hermes/skills/                              ▲                     ▲
                       nemo ci … (GitHub Actions,         nemo console ─► nemo-qa-console (npm)
                       Bitbucket Pipelines)                 ├─► test store and skill store (a folder or S3)
                                                            ├─► model proxy for a server console's runs
                                                            └─► hermes/skills → agent checks (Hermes Agent)
```

Your tests, config and app code live in your project; nemo comes from npm as two packages released
together: `nemo-qa` (the engine and the `nemo` command) and `nemo-qa-console` (the console, which
`nemo console` starts at the same version). CI and the console both run the engine. The console hands a run the tests and skills written in it
(its stores); CI fetches the stored tests from the console. Hermes runs on its own in an agent
check, or inside a test as an agent step; CI installs it only for a run whose tests use one.

## Quick start

> **Requirements:** Node.js 22 or newer, and npm, pnpm or yarn.

### Try it on your site

```bash
npx nemo-qa install-browsers                 # Chromium, once per machine
npx nemo-qa check https://your-site.com      # its pages on a desktop and on a phone, no config
```

`nemo check` opens your site, takes the start page and the pages its navigation links to (10 in
all; `--pages 20` for more), and checks each one on a desktop screen and on an emulated Pixel 7:
error pages, errors in the console, 4xx/5xx answers of your site's own requests and, on the phone,
anything that scrolls sideways. It only opens pages: no clicks, no forms, two at a time. You get
a line per page and device, and an HTML report in `./nemo-check-report/`.
`--save ./qa` keeps the project it made, to run again with `npx nemo test` and grow into a real
suite. Every option: [nemo check](docs/guide.md#nemo-check-any-site-no-config).

### Try the agent on your site

```bash
export OPENAI_API_KEY=…                      # or ANTHROPIC_API_KEY
npx nemo-qa agent https://your-site.com "check the pricing page reads well on a phone" --path /pricing
```

`nemo agent` hands your page to the AI agent ([Hermes Agent](https://github.com/NousResearch/hermes-agent))
on an emulated Pixel 7 (`--desktop` for a desktop screen): it does what you asked, marks what is
wrong on its screenshots and answers PASS or FAIL, printing each step as it goes. It is read-only:
the engine blocks every write the agent tries. You get why it passed or failed, its findings, what
it spent (a few cents; `--budget` caps it, $0.50 by default: the agent is stopped there) and its screenshots; `--report
agent.html` puts them into one file to send anyone. The first run installs Hermes into
`~/.cache/nemo-hermes` (it needs git, curl and Python 3.11+; nemo's Docker image has Hermes
already). Every option: [nemo agent](docs/guide.md#nemo-agent-the-ai-agent-on-any-site).

**The agent explores, the tests guard.** Add `--crystallize` and nemo turns what the agent did
and verified into an ordinary YAML test: the clicks and typing the page saw, the texts and URL it
confirmed as assertions, its yes-answered checks as `ai_check`. It keeps the test only if a plain
run of it passes, then writes it into your project (or `./nemo-crystallized/`), never over a test.
From then on it runs on every deploy with no agent: deterministic, and free but for a cheap judge
call per `ai_check` ([Crystallized tests](docs/guide.md#crystallized-tests-the-agent-explores-the-tests-guard)).

### Use it from your coding agent

[Nemo on Glama](https://glama.ai/mcp/servers/miroslaws8/nemo)

`nemo mcp` is an MCP server: Claude Code, Cursor, VS Code or Windsurf can then run nemo itself.
Say "check I didn't break anything on localhost:3000" and the coding agent runs `nemo_check` (or
`nemo_agent`, or your project's tests with `nemo_test`), reads what is broken, with screenshots,
and fixes the code.

```bash
npx nemo-qa install-browsers                                          # Chromium, once per machine
claude mcp add nemo -- npx -y nemo-qa mcp                             # Claude Code
claude mcp add nemo -e OPENAI_API_KEY=sk-… -- npx -y nemo-qa mcp      # …with a key for nemo_agent
```

Cursor (`.cursor/mcp.json`) and Windsurf (`~/.codeium/windsurf/mcp_config.json`):

```json
{
  "mcpServers": {
    "nemo": {
      "command": "npx",
      "args": ["-y", "nemo-qa", "mcp"],
      "env": { "OPENAI_API_KEY": "sk-…" }
    }
  }
}
```

VS Code (`.vscode/mcp.json`; it asks for the key once and keeps it out of the file):

```json
{
  "inputs": [
    { "type": "promptString", "id": "openai-key", "description": "OpenAI key for nemo_agent", "password": true }
  ],
  "servers": {
    "nemo": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "nemo-qa", "mcp"],
      "env": { "OPENAI_API_KEY": "${input:openai-key}" }
    }
  }
}
```

The key (`OPENAI_API_KEY` or `ANTHROPIC_API_KEY`) is only for `nemo_agent`; leave `env` out and
every other tool works. The server spends at most $2.00 on the agent (`nemo mcp --max-spend 5`
for more). Its tools: `nemo_check`, `nemo_agent`, `nemo_test`, `nemo_list_tests`, `nemo_validate`
([nemo mcp](docs/guide.md#nemo-mcp-nemo-for-your-coding-agent)).

### A project of your own

```bash
mkdir qa && cd qa
npm init -y
npm i -D nemo-qa
npx nemo init --example      # a project: config, the demo's tests, .env.example; installs Chromium
npx nemo test                # the demo: edplay.ai's landing on a phone, no .env needed
npx nemo report              # its HTML report: each step and its screenshot
npx nemo console             # the QA console → http://127.0.0.1:7357
```

`nemo init` makes the folder a nemo project: `nemo.config.yaml`, `nemo.plugins.ts`, a test,
`.env.example`, the `.gitignore` lines and the editor's schemas. It never overwrites a file. In a
terminal it asks for your app's first environment; `--example` starts from the demo instead (its
tests run a public site signed out, on an emulated Pixel 7: the home page, the mobile menu, the FAQ
and six pages, each checked for errors and for scrolling sideways), `--ci github` or
`--ci bitbucket` adds the CI files. In a folder that already has a `package.json` (an app's
repository, a `qa/` folder in it), skip `npm init`. Step by step, with what to do when something
goes wrong: [Getting started](docs/getting-started.md).

New versions come with `npm update nemo-qa`. `nemo console` always starts the console of the
same version, so there is nothing else to update.

### Point it at your app

1. **`nemo.config.yaml`:** your environments (`base_url`, `api_url`, the sign-in origin, a
   `device` to test as a phone), tiers, profiles and safety settings
   (`npx nemo env add` asks for one and adds it). See
   [Configuration](docs/guide.md#configuration--nemoconfigyaml).
2. **`.env`** (git-ignored; start from `cp .env.example .env`): the QA account of each
   environment, by its `credentials` name (a public site needs none):
   ```bash
   QA_STAGE_EMAIL=qa@example.com
   QA_STAGE_PASSWORD=…
   ```
3. **Run:**
   ```bash
   npx nemo validate                         # offline: config, tests, templates, skills
   npx nemo test                             # the default profile (smoke) on staging
   E2E_PROFILE=post-deploy npx nemo test     # every tier
   npx nemo report                           # the HTML report: each step and its screenshot
   npx nemo ui                               # Playwright's UI mode
   ```
4. **Open the console:**
   ```bash
   npx nemo console                          # → http://127.0.0.1:7357
   ```

> [!TIP]
> To write a new test from a description, run
> `npx nemo author --env demo "On a phone, the menu leads to the pricing page" --save`. AI walks
> the page in the browser and saves the test only after it passes a run of its own
> ([Writing a test with AI](docs/guide.md#writing-a-test-with-ai)). To start from a scaffold
> instead: `npx nemo new smoke home "Home page"`. In the console: **Tests** → **New test** →
> **Builder** → **Record**, and click through the site.

## Adapting it to your app

Everything generic ships in the packages; everything about your app lives in your project. You
never edit a file in `node_modules`:

| Part | Ships in nemo-qa | You write in your project |
|---|---|---|
| Tests | the format, steps, tiers, templates, scaffolds, signed-out and phone environments | `tests/`, `data/`, `templates/` |
| Sign-in | the login project for an email + password form (`login` in `nemo.config.yaml`), `QA_<ENV>_*` credentials | a sign-in of another kind: `signIn` in `nemo.plugins.ts` |
| Test data | the API client, the registry, cleanup guard, sweeper, data prefix | in `nemo.plugins.ts`: setups, one cleanup gateway per kind of record, who the test user is |
| Steps | every step of the format | steps of your own: `steps` in `nemo.plugins.ts` |
| Agent checks and steps | the console's runner, the `agent` step, the skill format and linter, the skill template and starters | `hermes/skills/` (or the skill store) |
| Console sign-in | OAuth 2 authorization code with PKCE, roles, audit | the IdP's settings (`QA_CONSOLE_IDP_*`) |

`nemo.plugins.ts` is one file at the project's root (`.js` or `.mjs` also work), loaded by every
nemo command, the tests and the console. Every part is optional:

```ts
import { definePlugins, z, type IOwnedRecord } from "nemo-qa";

// One kind of record the tests create: how cleanup and `nemo sweep` read it back, list the test
// user's own and delete one. They delete only behind the safety guard (the data prefix, the
// protected titles, records the test user owns).
const quizSchema = z.object({ id: z.number(), title: z.string(), user_id: z.number() });
const asRecord = (quiz: z.infer<typeof quizSchema>): IOwnedRecord => ({
  kind: "quiz",
  id: quiz.id,
  title: quiz.title,
  ownerId: quiz.user_id,
  createdAt: null,
  trashed: false,
});

export default definePlugins({
  gateways: [
    {
      kind: "quiz",
      fetch: async (api, id) => {
        const quiz = await api.find(`/api/quizzes/${id}`, quizSchema);
        return quiz === null ? null : asRecord(quiz);
      },
      listOwned: async (api, ownerId) =>
        (await api.get(`/api/quizzes?user_id=${ownerId}`, z.array(quizSchema))).map(asRecord),
      remove: (api, record) => api.delete(`/api/quizzes/${record.id}`),
    },
  ],
  // The id the app's records name their owner by.
  testUserId: async (api) => (await api.get("/api/me", z.object({ id: z.number() }))).id,
});
```

A mistake in it names the file and the part (`nemo.plugins.ts: testUserId: must be a function`),
and a step, setup or kind whose name is already taken is refused. Setups (`defineSetup`), steps
(`defineStep`) and `signIn`: [the guide → Plugins](docs/guide.md#plugins).

<details>
<summary><strong>Layout</strong></summary>
<br />

**Your project** (`nemo init` writes it):

| Path | What it is |
|---|---|
| `nemo.config.yaml` | environments, tiers, profiles, safety, cleanup, error monitor, sweeper (`e2e.config.yaml` is read when there is none) |
| `nemo.plugins.ts` | your app's code: setups, cleanup gateways, the test user, steps, a sign-in |
| `tests/`, `templates/`, `data/` | YAML tests, reusable blocks of steps, test data |
| `hermes/skills/` | your agent skills |
| `.env` | credentials and keys (git-ignored; `.env.example` lists them) |
| `.nemo/`, `reports/`, `test-results/`, `.auth/` | written by nemo (git-ignored): editor schemas, reports, traces, signed-in sessions |

**This repository** (nemo itself):

| Path | What it is |
|---|---|
| `engine/` | the engine and the `nemo` command (nemo-qa): loader, runner, steps, setups, cleanup, error monitor, plugins, `nemo ci` |
| `console/` | the console (nemo-qa-console): `server` (NestJS), `web` (Vue 3 + Vite + Tailwind), `shared` (the HTTP contract), `deploy` (Kubernetes reference) |
| `scaffolds/` | what `nemo init` and `nemo new` write: starter files, test scaffolds, CI files |
| `hermes/` | the skills' shared contract, template, page-marking helper and starters (shipped) |
| `examples/demo/` | the demo, a project that uses the packages (`nemo init --example` copies it) |
| `ci/`, `scripts/`, `.github/workflows/` | this repository's own checks, build, packing and release |

</details>

## Documentation

| Document | What it covers |
|---|---|
| 🚀 [Getting started](docs/getting-started.md) | From an empty machine to tests running and the console open, step by step, with what to do when something goes wrong |
| 🧭 [Console help](docs/console-help.md) | The console in plain words, for the QA people who use it in the browser (also inside the console, at `/help`) |
| 📖 [Guide](docs/guide.md) | The full reference: [CI](docs/guide.md#ci-github-actions) · [Run](docs/guide.md#run) · [Console](docs/guide.md#qa-console) · [Agent checks](docs/guide.md#agent-checks) · [Test store](docs/guide.md#test-store) · [Model proxy](docs/guide.md#model-proxy) · [Agent steps](docs/guide.md#agent-steps) · [Writing a test with AI](docs/guide.md#writing-a-test-with-ai) · [Plugins](docs/guide.md#plugins) · [CLI](docs/guide.md#the-project-and-the-cli) · [Configuration](docs/guide.md#configuration--nemoconfigyaml) · [A test file](docs/guide.md#a-test-file) · [Steps](docs/guide.md#steps) · [Setups](docs/guide.md#setups) · [Test data and cleanup](docs/guide.md#test-data-and-cleanup) · [Templates](docs/guide.md#templates--reusable-blocks-of-steps) · [Hermes agent skills](docs/guide.md#hermes-agent-skills) |
| 🎫 [Jira and ClickUp](docs/trackers.md) | Filing a run's failures as Jira issues or ClickUp tasks: the bot account, its token, the format, duplicates |
| ☸️ [Deploying on Kubernetes](console/deploy/README.md) | The console as the team's server |
| 🤝 [CLAUDE.md](CLAUDE.md) | Conventions for AI coding agents working in this repository, and a good summary of the architecture for people too |

## Contributing

Issues and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) for the setup, the
conventions and the checks to run. Open pull requests against `develop`.

## Security

- Credentials come only from the environment, the git-ignored `.env` or your CI's secrets.
  `.auth/`, `reports/` and `test-results/` hold session tokens: never commit them.
- Run the tests against environments and accounts set aside for testing: a QA account in a
  workspace of its own, not real users' data.
- Report a vulnerability privately through GitHub's **Security** → **Report a vulnerability**,
  not in a public issue. See [SECURITY.md](SECURITY.md).

## License

Copyright 2026 miroslaws8. Licensed under the [Apache License, Version 2.0](LICENSE); see
also [NOTICE](NOTICE). Originally developed at [Edplay](https://edplay.ai).

<div align="center">
<br />
<img src="docs/assets/nemo-logo.png" alt="" width="32" height="32" />
</div>
