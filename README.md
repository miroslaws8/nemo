<div align="center">

<img src="docs/assets/nemo-logo.png" alt="nemo: a pixel-art clownfish" width="120" height="120" />

<h1>nemo</h1>

<p><strong>End-to-end QA for web apps: tests in YAML, a live console for the team,<br />
and AI agents that check your app like a tester, alone or as a step of a test.</strong></p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License: Apache-2.0" /></a>
  <a href="https://github.com/miroslaws8/nemo/actions/workflows/validate.yml"><img src="https://github.com/miroslaws8/nemo/actions/workflows/validate.yml/badge.svg" alt="Validate" /></a>
  <img src="https://img.shields.io/github/package-json/dependency-version/miroslaws8/nemo/dev/@playwright/test?label=Playwright&logo=playwright&color=2EAD33" alt="Playwright version" />
  <img src="https://img.shields.io/badge/node-24-339933?logo=node.js&logoColor=white" alt="Node.js 24" />
  <img src="https://img.shields.io/badge/pnpm-10-F69220?logo=pnpm&logoColor=white" alt="pnpm 10" />
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs welcome" /></a>
</p>

<p>
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="#features"><strong>Features</strong></a> ·
  <a href="docs/getting-started.md"><strong>Getting started</strong></a> ·
  <a href="docs/guide.md"><strong>Guide</strong></a> ·
  <a href="CONTRIBUTING.md"><strong>Contributing</strong></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/console-run-dark.webp" />
  <img src="docs/assets/console-run-light.webp" alt="The nemo console: a run of nine smoke tests, all passed, with the slowest tests and steps" width="900" />
</picture>

</div>

<br />

nemo runs end-to-end tests against your **deployed** environments (staging, prod, a public
site on a phone). You write tests in **YAML**, and **Playwright Test** runs them. The
**console** lets the team start runs, watch them live, then stop, retry and clean up, and write
tests without git: from blocks, by clicking through the site while it records, or with AI. In **agent checks**, an LLM agent goes through the app like a tester and
reports PASS / FAIL with marked-up screenshots; an **agent step** hands it the page in the middle
of a YAML test, in the test's own signed-in browser.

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

A test is a YAML file; `engine/yaml.spec.ts` turns each one into a Playwright test.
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
Anthropic, with a budget per run. `pnpm author` writes a test from a description and keeps it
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

</td>
</tr>
</table>

<details>
<summary><strong>See an agent check</strong>: the agent marked a tap target that is too small on a phone</summary>
<br />
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/agent-check-dark.webp" />
  <img src="docs/assets/agent-check-light.webp" alt="An agent check in the console: passed, what it spent, and a screenshot on which the agent marked a 20 px tall tap target" width="900" />
</picture>
</details>

<details>
<summary><strong>See the test builder</strong>: a test recorded by tapping through the site on a phone</summary>
<br />
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/test-builder-dark.webp" />
  <img src="docs/assets/test-builder-light.webp" alt="The console's test editor on the Builder tab: Go to and Click blocks on the left, the live site on a phone recording on the right, its menu opened by the recorded tap" width="900" />
</picture>
</details>

## How it works

```
tests/**/*.test.yaml ─┐
templates/            ├─► engine/ (YAML → Playwright Test) ─► reports/ (HTML, traces, JUnit)
data/                 │     steps · setups · cleanup · error monitor
e2e.config.yaml ──────┘     agent step ─► Hermes Agent in the test's own browser (CDP)
                             ▲                    ▲
          ci/ + .github/workflows/        console/ (NestJS + Vue)
          bitbucket-pipelines.yml               ├─► test store and skill store (a folder or S3)
                                                ├─► model proxy for a server console's runs
                                                └─► hermes/ skills → agent checks (Hermes Agent)
```

CI and the console both run the engine. The console hands a run the tests and skills written in it
(its stores); CI fetches the stored tests from the console. Hermes runs on its own in an agent
check, or inside a test as an agent step; CI installs it only for a run whose tests use one.

## Quick start

> **Requirements:** Node.js 24 and pnpm 10 (`npm install -g pnpm@latest-10`).

```bash
git clone https://github.com/miroslaws8/nemo.git && cd nemo
pnpm install
pnpm onboard                        # the setup wizard: asks a few questions and sets everything up
```

`pnpm onboard` installs Chromium, creates your `.env` (and asks for the AI keys), adds your
app's environments (`pnpm onboard env` adds one later), checks the setup and offers to run the
demo. To do the same by hand, or step by step, see [Getting started](docs/getting-started.md):

```bash
pnpm exec playwright install chromium
pnpm validate                       # offline: config, tests, templates, schemas, skills
pnpm demo                           # the demo: edplay.ai's landing on a phone, no .env needed
pnpm report                         # its HTML report: each step and its screenshot
```

The demo (`tests/demo/`, environment `demo` in `e2e.config.yaml`) tests a public site, signed
out, on an emulated Pixel 7: the home page, the mobile menu, the FAQ and six pages, each checked
for errors and for scrolling sideways.

### Point it at your app

1. **`e2e.config.yaml`:** your environments (`base_url`, `api_url`, the sign-in origin, a
   `device` to test as a phone), tiers, profiles and safety settings. See
   [Configuration](docs/guide.md#configuration--e2econfigyaml).
2. **`.env`** (git-ignored; start from `cp .env.example .env`): the QA account of each
   environment, by its `credentials` name (a public site needs none):
   ```bash
   QA_STAGE_EMAIL=qa@example.com
   QA_STAGE_PASSWORD=…
   ```
3. **Run:**
   ```bash
   pnpm exec playwright test                          # the default profile (smoke) on staging
   E2E_PROFILE=post-deploy pnpm exec playwright test  # every tier
   pnpm report                                        # the HTML report: each step and its screenshot
   pnpm ui                                            # Playwright's UI mode
   ```
4. **Open the console:**
   ```bash
   pnpm console:setup && pnpm console                 # → http://127.0.0.1:7357
   ```

> [!TIP]
> To write a new test from a description, run
> `pnpm author --env demo "On a phone, the menu leads to the pricing page" --save`. AI walks the
> page in the browser and saves the test only after it passes a run of its own
> ([Writing a test with AI](docs/guide.md#writing-a-test-with-ai)). To start from a scaffold
> instead: `pnpm new smoke home "Home page"`. In the console: **Tests** → **New test** →
> **Builder** → **Record**, and click through the site.

## Adapting it to your app

The engine, the console and the skill framework are generic. Everything else that ships is a
demo of a public landing page on a phone: `tests/demo/`, `data/demo-pages.yaml`,
`templates/demo/` and the skill `qa-landing-mobile`. For your own app you write:

| Part | Ships, generic | You write for your app |
|---|---|---|
| Tests | the format, steps, tiers, templates, scaffolds, signed-out and phone environments | `tests/`, `data/`, `templates/` |
| Sign-in | the login project for an email + password form (`login` in `e2e.config.yaml`), `QA_<ENV>_*` credentials | a sign-in of another kind: `engine/auth.setup.ts` |
| Test data | the API client, the registry, cleanup guard, sweeper, data prefix | setups (`engine/setups/`), one cleanup gateway per kind of record (`engine/cleanup/gateways.ts`), who the test user is (`engine/cleanup/test-user.ts`) |
| Agent checks and steps | the console's runner, the `agent` step, the skill format and linter, `hermes/skill-template.md`, `hermes/skill-templates/` | `hermes/skills/` (or the skill store), the environments in `hermes/qa-shared.md` |
| Console sign-in | OAuth 2 authorization code with PKCE, roles, audit | the IdP's "who am I" call (`/api/auth`, `console/server/auth/`) |

Steps, setups and cleanup gateways are registries: a new one is a file plus one line in its
`index.ts` ([Adding a step](docs/guide.md#adding-a-step)).

<details>
<summary><strong>Project layout</strong></summary>
<br />

| Path | What it is |
|---|---|
| `engine/` | the TypeScript engine: loader, runner, steps, setups, cleanup, error monitor, scripts (`validate`, `new`, `sweep`, `ui`) |
| `tests/`, `templates/`, `data/`, `scaffolds/` | YAML tests, reusable blocks of steps, test data, new-test scaffolds |
| `e2e.config.yaml` | environments, tiers, profiles, safety, cleanup, error monitor, sweeper |
| `schema/` | JSON Schemas for editor autocompletion (`pnpm schema` writes them) |
| `console/` | the console: `server` (NestJS), `web` (Vue 3 + Vite + Tailwind), `shared` (the HTTP contract), `deploy` (Kubernetes reference) |
| `hermes/` | agent skills for Hermes Agent, their shared contract and template |
| `ci/` | CI scripts: run, validate, sweep, wait for a deploy, Slack, live ingest into the console, fetching stored tests, installing Hermes when a run needs it |
| `.github/workflows/`, `bitbucket-pipelines.yml` | CI on GitHub Actions and on Bitbucket Pipelines |

</details>

## Documentation

| Document | What it covers |
|---|---|
| 🚀 [Getting started](docs/getting-started.md) | From an empty machine to tests running and the console open, step by step, with what to do when something goes wrong |
| 🧭 [Console help](docs/console-help.md) | The console in plain words, for the QA people who use it in the browser (also inside the console, at `/help`) |
| 📖 [Guide](docs/guide.md) | The full reference: [CI](docs/guide.md#ci-github-actions) · [Run](docs/guide.md#run) · [Console](docs/guide.md#qa-console) · [Agent checks](docs/guide.md#agent-checks) · [Test store](docs/guide.md#test-store) · [Model proxy](docs/guide.md#model-proxy) · [Agent steps](docs/guide.md#agent-steps) · [Writing a test with AI](docs/guide.md#writing-a-test-with-ai) · [Configuration](docs/guide.md#configuration--e2econfigyaml) · [A test file](docs/guide.md#a-test-file) · [Steps](docs/guide.md#steps) · [Setups](docs/guide.md#setups) · [Test data and cleanup](docs/guide.md#test-data-and-cleanup) · [Templates](docs/guide.md#templates--reusable-blocks-of-steps) · [Hermes agent skills](docs/guide.md#hermes-agent-skills) |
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
