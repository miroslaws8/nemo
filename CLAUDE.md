# CLAUDE.md

Guidance for AI coding agents working in this repository.

## What this repo is

nemo: QA automation for web apps, run against deployed environments (staging, prod), published as
two npm packages released together with one version (both start at 0.1.0):

- **`nemo-qa`** (the root `package.json`): the engine (`engine/`) and the CLI `nemo`
  (`engine/cli.ts`, its commands in `engine/cli/commands.ts`), compiled by `pnpm build` (tsc,
  `tsconfig.build.json`, CommonJS; `.mts` stay ES modules) into `dist/`. It ships what its `files`
  list names: `dist`, `scaffolds/`, the shared Hermes files, `examples/demo/`. Public API:
  `engine/index.ts` (`definePlugins`, `defineSetup`, `defineStep`, `z`, `expect`, types); the rest
  is `nemo-qa/internal/*`, with no promise between versions.
- **`nemo-qa-console`** (`console/server/package.json`): the QA console, compiled with SWC by
  `pnpm console:build` (`console/server/scripts/build.mts`) into `console/server/dist/`, its
  engine imports rewritten to `nemo-qa/internal/engine/…`, the web app copied into `public/`. It
  depends on `nemo-qa` at exactly its own version: `"link:../.."` in this repository, the exact
  version only in the tarball (`pnpm pack:packages`, `scripts/pack.mts`, which puts the file back).

A team never forks or edits nemo: it installs `nemo-qa` into its own project (`npx nemo init`),
a folder with `nemo.config.yaml` (`e2e.config.yaml` is the fallback). Two roots replace the old
`E2E_ROOT` (`engine/paths.ts`): `PACKAGE_ROOT`, the installed package (scaffolds, the shared Hermes
files, `console-protocol.json`), and the project, `projectRoot()` (`NEMO_ROOT`, else the nearest
folder upward from the cwd with a config): its config, `tests/`, `templates/`, `data/`,
`hermes/skills/`, `.env`, `.auth/`, `reports/`, `.nemo/schema/`. Use `projectRoot()` lazily inside
functions, never at module top level (`init` runs with no project). An app's own code lives in the
project's `nemo.plugins.ts` (`engine/plugins.ts`; `.js`/`.mjs` too): setups, one cleanup gateway per
kind of record, `testUserId`, its own steps and a `signIn` of another kind than the email +
password form (`login` in the config). Never add an app's setup, gateway, step or sign-in to the
engine's registries: the registries are functions (`steps()`, `setups()`, `gateways()`) that merge
what ships with the plugins, refuse a taken name and name the plugin file in every error.

This repository's demo is `examples/demo/`: a project that uses both packages through links
(`link:../..`), the public landing of edplay.ai on a phone (environment `demo`: no `credentials`,
so no login and no data; `device: Pixel 7`). `pnpm demo` builds `nemo-qa` and runs `nemo test`
there; `nemo init --example` copies it into a user's project (without its package.json and lock).
The repository root is not a test project; the unit tests use `engine/__fixtures__/project/`.

End-to-end tests are written in YAML (`tests/**/*.test.yaml`) and run by Playwright Test through
the engine: `nemo test` runs the Playwright of `nemo-qa` with `dist/engine/playwright.config.js`.
The config holds environments, tiers, run profiles, safety and cleanup settings. `docs/guide.md`
documents the test format, the plugins and the CLI.

CI runs as `nemo ci <run|validate|sweep|ingest|stored-tests|wait-for-deploy|notify-slack|uses-agent|install-hermes>`
(`engine/cli/ci.ts`, the code in `engine/ci/`; `ingest.mts`, `notify-slack.mts` and
`stored-tests.mts` stay dependency-free, run by plain `node`: keep their imports type-only;
`notify-slack.mts` knows both CIs through `CI_PROVIDERS`). `nemo init --ci github|bitbucket` writes
a project's CI files from `scaffolds/ci/`. `nemo ci run` installs Hermes Agent (`install-hermes`:
`HERMES_COMMIT` in `engine/hermes/version.ts`, cached, never `~/.hermes`; it exports `QA_HERMES`)
only when `uses-agent` says the run's tests use `agent`. This repository's own CI
(`.github/workflows/`, `bitbucket-pipelines.yml`, `ci/validate.sh`, `ci/pack-smoke.sh`) builds
`nemo-qa` and runs the demo through `nemo ci`. The Playwright image tag (this repository's CIs and the console's
`Dockerfile`; the CI scaffolds get it filled in by `nemo init --ci`) must equal `@playwright/test`
in package.json, and the
Dockerfile's `ARG HERMES_COMMIT` must equal `HERMES_COMMIT`: the validate checks them.

`console/` is the QA Console (docs/guide.md → QA Console): a web app that starts runs, shows them live,
stops, retries and cleans up after them — on a developer's machine (`local` mode) or for the team
on a server (`server` mode). `console/server` (NestJS on Express, its own package.json),
`console/shared` (the HTTP contract and the run reducer), `console/web` (Vue 3 + Vite + Tailwind +
shadcn-vue, its own package.json, not installed in CI).

`hermes/` holds what every Hermes Agent skill shares, shipped in `nemo-qa`: the contract
`hermes/qa-shared.md`, the template, the starters and `hermes/install.sh`, which symlinks them and
a project's skills into `~/.hermes`. A project's skills (agent-driven exploratory checks) are its
own `hermes/skills/<name>/skill.yaml` (what it does: steps, screenshots, report, PASS/FAIL;
schema `engine/skill-schema.ts`; the demo's is `examples/demo/hermes/skills/qa-landing-mobile`),
filled into the Markdown base every skill shares, `hermes/skill-template.md`: `nemo skills` writes
its `SKILL.md`, the file Hermes reads. Never edit a `SKILL.md` by hand; the validate fails while
one is out of date. The templates the
QA console starts a skill from are `hermes/skill-templates/<id>.yaml` (docs/guide.md → Agent tests).
A skill runs on its own (an agent check, below) or inside a YAML test (the `agent` step, AI
section); the console's pages call it an agent test.
Keep them free of personal data and machine paths: use `~/.hermes/…` and `~/nemo-output/…`.
`hermes/qa-mark.js` is the helper an agent loads into the page to mark what is wrong before a
screenshot (`qaMark`; the shared contract → Marking what is wrong): one JavaScript expression,
which the validate parses; the console links it into each check's home beside the contract
(`SHARED_FILES` in `engine/hermes/home.mts`), `hermes/install.sh` into `~/.hermes`.
What a skill creates is titled with `QA_DATA_PREFIX` when it is set (the console's agent checks,
whose Clean up deletes it); the shared contract says how. A console check's HOME is an agent home,
not the account's: a skill builds paths from `$HOME` and hands `vision_analyze` only paths its
`browser_exec` printed.

## Commands (repo root)

```bash
pnpm install
pnpm typecheck && pnpm format:check && pnpm unit   # engine and console code; unit tests on the source
NEMO_ROOT=examples/demo pnpm validate              # offline: the demo's config, tests, templates, schemas, skills
pnpm schema                                        # regenerate schema/ (the console's web app reads it)
pnpm build                                         # nemo-qa → dist/
pnpm demo                                          # build, then nemo test in examples/demo (10 passed)
pnpm demo:install                                  # build, then install examples/demo's links
pnpm console:setup && pnpm console                 # QA Console on examples/demo → http://127.0.0.1:7357
pnpm console:check                                 # server types (Nest) + web app: vue-tsc + build
pnpm console:build                                 # nemo-qa-console → console/server/dist and public/
pnpm pack:packages                                 # both tarballs → packed/ (build both first)
bash ci/pack-smoke.sh                              # build, pack, check the tarballs, install them in a new project and run it (and the console as npx runs it)
pnpm release <version> [--dry]                     # both versions, the Dockerfile's NEMO_VERSION, the action's nemo-qa, server.json
pnpm console:docker                                # server console in Docker (packed tarballs, the demo as /project) → http://127.0.0.1:7359
# The console image: the Dockerfile at the root, published as ghcr.io/miroslaws8/nemo-console
# (console/deploy: a team's image FROM it, and reference manifests for Kubernetes)
```

In a project (a user's, or `examples/demo`): `npx nemo init | check | agent | mcp | install-browsers | env add | test |
validate | new | author | sweep | schema | skills | ui | report | console | ci …` (`nemo help`). Every command but
`init`, `check`, `agent`, `mcp`, `install-browsers`, `report --dir`, `help` and `--version` needs a project and says `run \`npx nemo init\`` without one.
`nemo check <url>` (`engine/check/`, `engine/scripts/check.ts`) runs nemo on any site with no config: discovery
(a pure function over the start page's links, `discovery.ts`, plus a thin Playwright part, `browse.ts`) picks
the pages, `project.ts` generates a project (one environment `site`, a profile per device: a profile's
`device` replaces the environment's; the phone's tier and test file add `expect_fits_width`; the error
monitor's opt-in `console_errors` and `site_errors` on) into a temporary folder, run like `nemo test`;
`--save` writes it with `writeGeneratedProject` (never overwrites). Read-only, two workers, no retries.
`--report` writes one self-contained HTML file (`html.ts`, pure; screenshots made JPEG by
`screenshots.ts`, taken with `E2E_SCREENSHOTS=on`), `--badge`/`--badge-svg` a badge (`badge.ts`).
`--json`/`--markdown` write its outcome (`report.ts`, a zod schema; `markdown.ts`, a pure function: the
pull request comment, marked `<!-- nemo-check -->`). `check/` is the GitHub Action
`miroslaws8/nemo/check@v0` (served from GitHub, never in the tarball: `check-tarball.mts` fails on it):
a composite `action.yml` whose inputs reach its scripts only through `env`, and `comment.mjs` (plain
Node, no packages; `github.mjs` what it shares with `badge.mjs`, which commits `--badge` to a branch
through the git data API) that posts or updates the comment; its default `version` is the release's
(`pnpm release` sets it).
`nemo agent <url> "<task>"` (`engine/agent-cmd/`, `engine/scripts/agent.ts`) runs the AI agent on any site the
same way: a generated project (environment `site`, tier `ai` with `agent: true`, one test: `goto`, then the
inline `agent` step, `read_only`, never a flag for writes) run quietly; the parent follows the step's
`stream.ndjson` for its progress lines and reads the `agent` note from results.json (`outcome.ts`: exit 0
PASS, 1 FAIL, 2 bad input/no key/no Hermes/start page, 3 not run, not finished, unsure or over `--budget`).
Its providers are rows (`models.ts`: `OPENAI_API_KEY` → `QA_AI_OPENAI_KEY` in the run's environment only);
its Hermes is the first of `hermes.ts`'s rows, else installed into the cache (`installHermes`).
Both are callable functions (`runCheck`, `runAgent`: options, an `IRunIo` with the log, the spawner, the
folder they write in and an AbortSignal); `main` keeps only the terminal's parts (--save, --keep, --open).
`--crystallize` sets the generated step's `crystallize: true`; `agent-cmd/crystallize.ts` places the
test it made (the named file, `--save`'s project, the cwd's project with tier `ai` on that site, else
`./nemo-crystallized/`), never over a file.
`nemo mcp` (`engine/mcp/`, `engine/scripts/mcp.ts`; docs/guide.md → nemo mcp) serves them to coding agents
over stdio with `@modelcontextprotocol/sdk` (exact version): a tool registry (`registry.ts`, one file per
tool in `tools/`, `defineMcpTool`; inputs and outputs zod, the MCP schemas generated from them) of
`nemo_check`, `nemo_agent`, `nemo_test`, `nemo_list_tests`, `nemo_validate`. stdout carries only the
protocol: the entry sends `console.*` to stderr and every child runs piped (`spawn.ts`, its own process
group, stopped on cancel: SIGINT, then SIGKILL). What the tools run is `IMcpRunners` (`runners.ts`;
fakes in `server.unit.ts`, never a browser or a model there): check and agent in the server's process,
the project's commands in a process per call (`nemo test` with `E2E_SUMMARY_JSON`, whose reporter
`reporters/summary-reporter.ts` writes each failure's YAML file:line; `project-worker.ts` for list,
validate and the run's target), since the engine caches a project per process. Heavy calls queue
(`queue.ts`), `nemo_agent` spends at most `--max-spend` per process (`spend.ts`), `nemo_test` refuses a
guarded or prod environment without `allow_prod`, and `blankResult` blanks every key, token or password
of the server's environment out of every answer. `server.json` (repository only) is the MCP Registry's
entry, `mcpName` in package.json its proof; `pnpm release` sets its versions.

Packages: pnpm 10 (`npm install -g pnpm@latest-10`, no `packageManager`
field) for this repository. Four projects, each with its own `pnpm-lock.yaml`: the root
(`nemo-qa`), `console/server`, `console/web` and `examples/demo`. Never add a
`pnpm-workspace.yaml`: with one at the root, `pnpm install` in a sub-folder installs into the root.
Script arguments go without `--` (pnpm passes it on). A user's project may use npm, pnpm or yarn.
The server console installs a commit's packages from its lockfile, found from the project's folder
(`QA_CONSOLE_GIT_PATH`) up to the repository's root: `pnpm-lock.yaml` or `package-lock.json`
(`npm ci`), both `--ignore-scripts`, yarn refused (`console/server/workspaces/deps-cache.ts`,
store `<data dir>/pnpm-store`; only that folder's `package.json` and lockfile: no workspace
packages, `pnpm-workspace.yaml` settings or `.npmrc`); a commit without `nemo-qa` is refused, and
its protocol is read from its installed `nemo-qa`, the one its runs and listings use
(`installedNemo`), never one checked in under the project. `supports()` rejects with why a
commit's packages do not install, never reads it as a missing feature. It reads its Playwright from `@playwright/test`: pnpm keeps
`playwright-core` out of the top `node_modules`.

## Writing tests

- Tests are YAML only. Never add a TypeScript spec per test; `engine/yaml.spec.ts` turns every
  YAML test into a Playwright test (from `node_modules/nemo-qa/dist/engine/`: a project has no
  spec file of its own).
- Every test file declares `tier` (smoke | regression | ai). Smoke is read-only: no setup that
  creates data and no `track` step, because smoke also runs as the scheduled prod monitor.
- A flow used by more than one test becomes a template in `templates/` (`${params.x}` inside).
- Data a test creates is named with `${test.data_title}`; data created through the UI is
  registered with `- track: { kind, title }` so it is cleaned up.
- Every test ends with the error check (`error_monitor` in the config). Accept a known error with
  an `ignore` regex; never switch `auto_check` off to get a test green.
- Reach a page by its route (`goto: /dashboard/quizzes`), not by sidebar labels: the sidebar is
  regrouped often. Click through the UI only when the click is what the test checks.
- Never add waits or retries for the API rate limit (429): the engine waits it out (docs/guide.md →
  API rate limit).
- After changing a step, setup, template or the tiers: `pnpm schema` (the validate fails while
  `schema/` is stale). A project's editor schemas (`.nemo/schema/`, git-ignored, with its plugins'
  steps and setups) are written by `nemo test`, `nemo validate` and `nemo schema` when missing or
  stale, never a failure; `.vscode/settings.json` maps them, so a test needs no `$schema` comment.

## AI (`engine/ai/`)

- Model-agnostic: models are roles in the config (`nemo.config.yaml`) → `ai`, spoken to through protocols
  (`engine/ai/protocols/`: OpenAI-compatible and Anthropic, a strategy map), never an `if` on a
  provider. Keys are `QA_*` variables, never `QA_CONSOLE_*`; a server console's runs get none
  (they ask through its model proxy, `QA_AI_PROXY_*`: QA Console code below); a local console's
  runs use the developer's `.env`. The protocols pass the base URL explicitly, so
  the SDKs' own environment variables never redirect a key.
- Every model answer is validated with zod (`parseJsonAnswer`); every call counts against the
  run's budget (`engine/ai/spend.ts`). AI never turns a failed deterministic step green; an
  answer it is unsure of, or none, is an `ai review` annotation, never a silent pass.
- `nemo author` (`engine/author.spec.ts`, `engine/ai/author/`) writes a test from a description:
  the model calls the step registry's steps as tools; guards (site, `ai.author.avoid`, forms only
  where `author_writes`) run in the engine before a step, never only in the prompt; its
  `agent_look` (offered only with `ai.agent` and a tier with `agent: true`) is never run while it
  walks: it ends the draft with an inline `agent` step, which the verification runs; a draft is
  saved only after it passed a run of its own (verified inside the author run, which writes into
  the run folder when it has one). In the console it is a run kind of its own, `author`
  (`console/server/authoring/`, `IRunKind`; `record.author`); adding a draft to the tests goes
  through the test store (`saveAuthoredTest`, `ITestStore.add`; with the default `folder` store
  the project's tests/ on a developer's machine), never over a test that is there.
- The `agent` step (`engine/steps/agent.ts`, docs/guide.md → Agent steps) runs Hermes with a skill
  in the test's own browser, attached over CDP: a skill by name, or the agent's part written in the
  step (`agent: { do, fail_if, checks }`), which `engine/inline-agent.ts` fills into a skill.yaml
  and renders like a named one (never a second path for Hermes); only its `fail_if` fails, the
  rest it finds is an `ai review` note. `engine/hermes/` holds what it shares with agent
  checks (the dependency-free `.mts` modules: config, stream, verdicts, screenshots, spend) and
  its own `step.ts` (a Hermes home per step under the run folder, the time cap, the kill). Only a
  test that `yaml.spec.ts` annotates `agent-step` (`caseDetails` in `engine/step-tree.ts`) gets
  the agent browser (`engine/agent-browser.ts`); the `@agent-step` tag is for listings and CI. It
  is allowed only in a tier with `agent: true` (a setting, never a tier's name), with the model
  `ai.agent`, and only for `read_only` and `records_activity` skills: checked when the files load
  and again when the step runs. The model key, or a server console's run token (the proxy's
  OpenAI route), reaches Hermes only through the step's `.hermes/.env` (0600) for the chat's
  length: never `config.yaml`, argv or Hermes's environment. A `read_only` skill runs behind the
  engine's write guard on the test's whole context (`withWritesBlocked`, `WRITE_GUARDS` by the
  skill's safety): a blocked write is an `ai review` note, never only the prompt; the guard comes
  off when the step ends, thrown or not. The step is never `observesOnly` and never replayed; one that cannot run passes with a `not_run` note and `ai review`. Its result is
  the `agent` note (`agentNoteSchema`), shown on the step's row.
- Crystallizing (`engine/crystallize/`, docs/guide.md → Crystallized tests): an `agent` step with
  `crystallize: true` records what the agent does from the page's side (`capture.ts`: the
  recorder's `readElementFacts`, `locatorCandidates` and `findsOnlyMarked`, never a fork and never
  Hermes's words; no second path for Hermes), only while Hermes runs (off when the step ends, thrown
  or not). Once the agent passed, `prepare.ts` simplifies it and grounds the assertions against the
  final page; `yaml.spec.ts` then runs `step.ts` once the test's steps passed (it runs steps, which
  the agent step cannot import): a fresh context of the same browser, the agent's write guard,
  dropping a failing assertion at most `MAX_DROPS` times, an `ai_check` not judged pass counting as
  failing. Never a red test, never over a file (a proposal `<file>.<test>.crystallized.yaml` per
  test and agent step, the run's folder in a console, `writeProposal`; `nemo agent` places a new
  file, `writeNew`: both `wx`, never through a link), a password's value never read,
  secrets (`secretValues`) never written; nothing in it changes the step's outcome. What came of it
  is the `crystallized` annotation (`engine/crystallize/note.ts`, zod only: the web app bundles it),
  shown on the step's row with "Keep as a test" (the test editor, saved through the store). A
  stored test with one goes only to a commit whose protocol has `crystallize` (`storedTestsOfRun`).
- Unit tests are `engine/**/*.unit.ts`, `console/server/**/*.unit.mts`, `scripts/**/*.unit.mts` and `check/**/*.unit.mts` (`node:test`, `pnpm unit`); they call no real model and no real Hermes (a fake one: `engine/hermes/fake-hermes.ts`).

## Engine code (TypeScript)

- `strict`; never `any`; no `as` type assertions except narrowing `unknown` after a runtime
  check; no non-null assertions (`!`).
- Interfaces start with `I` and live in `engine/types/index.ts`; explicit return types on exported
  functions; no `enum` (use `as const` arrays and derived types).
- Descriptive names — no single-letter or abbreviated variables; braces on every `if`.
- Dispatch by type through registries and strategy maps (steps, setups, resource gateways), not
  chains of inline conditionals.
- A step that only looks at the page (no click, typing or data) sets `observesOnly: true`, so a
  rate-limit replay may run it again; anything else must not.
- Validate anything external (YAML files, API responses) with zod, and make errors point at
  `file:line`.
- Format with Prettier (`pnpm format`).

## QA Console code (`console/`)

- The engine code rules above apply here too. Web-only types live in `console/web/src/types.ts`.
- A run's events are `engine/reporters/live-events.ts`. A new event needs the schema, the reducer
  (`console/shared/reducer.ts`; its `never` check fails until the event is handled) and, if it
  shows, the web app. A change older consoles can't read bumps `engine/console-protocol.json`:
  the hosted console runs only commits whose protocol version it knows.
- What differs between a developer's machine and the server comes from `QA_CONSOLE_*` settings,
  read and checked once at start in `console/server/config.ts` (zod; a console set up wrong does
  not start). What depends on the mode is a strategy map keyed by it (`MODES` there, `SHUTDOWNS`
  in `main.ts`), never `if (mode === …)`. Fixed values stay in `console/server/settings.ts`.
- The server is a NestJS application (`app.module.ts`, started by `main.ts`). The domain services
  (RunManager, SseHub, CiSource, IngestService, workspaces, runners, access) are plain classes
  that know nothing of Nest; `core/core.module.ts` builds them, and the rest injects them (by
  class, or by a token in `core/tokens.ts`). Each feature is a module with a controller
  (`runs/`, `ci/`, `ingest/`, `events/`, `files/`, `system/`, `auth/`, `web/` last: its
  catch-all answers the GETs nothing else does); controllers stay thin and call the services.
  Cross-cutting HTTP rules live once: `common/request.middleware.ts` (Host, Origin, JSON body,
  who sends it, audit), `common/access.guard.ts` (the role of each route),
  `common/console-exception.filter.ts` (`{error}` answers). Request bodies are validated with
  the shared zod schemas through `ZodBodyPipe`, not class-validator DTOs.
- In this repository it runs from source through SWC (`@swc-node/register`;
  `console/server/tsconfig.json`), not tsx: Nest's dependency injection needs the decorator
  metadata tsx does not emit. The package is the same code compiled by SWC with decorator
  metadata (`pnpm console:build`), which fails on an import that leaves `dist/` or names a package
  its manifest does not depend on: the server's packages go into `console/server/package.json`.
  Its code is CommonJS (the engine it imports uses `__dirname`); Nest itself is ESM, loaded with
  Node's `require(esm)`. Find the console's own files from `__dirname` the way `settings.ts` does
  (source and `dist/` both work), never from the repository's layout.
- The console's own project is `QA_CONSOLE_PROJECT` (else `NEMO_ROOT`, else the cwd; `nemo console`
  sets it), checked at start: its config, `.env`, plugins and the reports of its own cleanups.
  `nemo console` starts the project's `nemo-qa-console` when its version is `nemo-qa`'s, else
  `npx -y nemo-qa-console@<version>`; `--check` starts, answers `/api/health` once, loads the
  project's plugins (as `/api/config` does) and exits. A plugin's `nemo-qa`, `nemo-qa/internal/*`
  and `@playwright/test` are the engine that loads it (`withOwnCopies` in `engine/plugins.ts`,
  Node's resolve hooks for the load only), never a copy in the project's `node_modules`: two
  `@playwright/test` in one process make Playwright throw. In a project with no `node_modules`
  (one baked into the image) the console's children find its `nemo-qa` too (`own-nemo.ts`,
  NODE_PATH, never a server's runs).
- A server console signs people in (`console/server/auth/`, docs/guide.md → Sign-in and roles). Every
  route declares its access with `@Access("open" | <role>)` (AccessGuard refuses one that does
  not); a route acting on an environment or reading its files also calls `requireOnEnvironment`
  (prod takes an operator). The rule lives once in `console/shared/access.ts`: the server
  enforces it, the web app greys out what a role cannot do. Never keep the IdP token, and never
  let secrets reach the audit log.
- Where a run's tests come from is its workspace (`console/server/workspaces/strategies.ts`): the
  project's folder (local) or a snapshot of the run's commit (server). Read a run's files, list its
  tests and build its environment through the workspace, never from `projectRoot()` directly; branch
  code gets `runnerEnvironment()` only, never the console's own environment.
- Branch code (runs and listings of tests) runs as its environment's runner
  (`console/server/runners.ts`, `QA_CONSOLE_RUNNERS`): start it with `IPreparedRun.playwright()` or
  `IRunners.node()`, never `process.execPath` directly, and give every folder it writes in to its
  runner with `share()`. The console's own code (cleanups and their login) runs as the console.
- An agent check (docs/guide.md → Agent checks, `console/server/agents/`) is a run whose process is
  `agents/agent-run.mts` instead of Playwright: Hermes runs a skill of the run's commit and the
  file turns its stream into the same live events. What differs per kind of run is an `IRunKind`
  (`kinds` in `run-manager.ts`: tests | agent), never an `if`. It runs as the environment's runner
  and keeps imports type-only, bar dependency-free `.mts` files: siblings and `engine/hermes/` (plain `node`). Never hand Hermes the QA account's variables or the
  model key in its environment: the password goes into Hermes's vault, the key into
  `.hermes/.env` for the check's length only. Hermes's chat runs in a process group of its own:
  Stop sends it SIGINT (`interrupt()`), then stops its gateway, which ends the work Hermes hands
  over to it. The models and their providers are `AGENT_MODELS`
  and `AGENT_PROVIDERS` (`console/server/settings.ts`): a provider is a row there (Hermes's
  `--provider`, the variable Hermes reads its key from, the console setting holding it) plus that
  setting in `config.ts`, never an `if` on the provider; a model is offered only while the console
  has its provider's key. CI queues the checks an environment lists
  (`agent_checks` in the config) through `POST /api/ingest/agent-checks`
  (`RunManager.queueAgentChecks`); every check counts towards the day's spend limit
  (`agents/spend-ledger.ts`).
- Skills (docs/guide.md → Agent tests, Skill store; `console/server/skills/`) come from the run's commit (repo)
  and the console's store (`createSkillStore`): given `QA_CONSOLE_SKILLS_*`, the skill store, an
  S3 bucket every console shares (`skill-registry.ts`: mirrored in `<data dir>/skills-registry`
  and read from there, synced every minute and after a write; a version's file before the
  meta.json naming it; written by every console with a key that may write), else by mode the
  project's `hermes/skills` or `<data dir>/skills`. A store says what it is (`kind`), whether this console may
  write it (`readOnly`), whether its skill wins over the repo's of the same name (`wins`: the
  skill store's does) and which skills this console may delete (`removable`: a working copy's
  only while git does not keep them); use those, never the mode. Deleting is a POST
  (`/api/skills/<name>/delete`), like every change: the Origin check and the audit log take it. A stored skill's
  versions never change once written; its meta.json also names the version promoted to prod, and
  an environment's `skill_channel` picks the version its checks run (`versionOn`). A check
  records the skill's origin and version (`agent.skillOrigin`, `agent.skillVersion`), and
  `launch()` writes that version's `SKILL.md` into the run's folder (`stored-skill/`), which
  `agent-run.mts` links into Hermes's skills: never into the working tree or the snapshot, and
  never let a check read the store itself. `nemo-qa-console skills migrate|pull` (`pnpm skills:migrate` /
  `skills:pull` here)
  (`console/server/scripts/`) move skills into the store and write its skills for Hermes by hand;
  only skills that run Playwright scripts stay in `hermes/skills`. A tests run of a commit whose
  `console-protocol.json` has `agent-step` gets the environment's stored skills (by
  `skill_channel`) written into its folder for its agent steps (`stored-skills/`,
  `E2E_STORED_SKILLS`, `placeSkillsOfRun`) and recorded (`storedSkills`); a retry takes the
  versions its parent's record names from the store (never from the parent's folder; one the store
  no longer has is marked `unavailable` in the manifest and noted, `storedSkillsSkipped`: an agent
  step naming it fails, `unavailableSkill`), and the engine finds a placed skill before the repo's (`findAgentSkill`). A skill.yaml is read with
  `parseSkillSource` (engine) plus `skill-lint.ts`, and a `SKILL.md` is only ever written by
  `renderSkill`, as `nemo skills` does, in one of two renderings: `check` (an agent check: Hermes
  opens its own browser, logs in from the vault, starts at `start_at`) or `attached` (an agent
  step: the test's browser, already signed in; no login, vault or `start_at`).
  `POST /api/skills/check` changes nothing and stays out
  of the audit log. Every way of making a skill in the web app (a description AI writes from, `SkillWriter`,
  `engine/ai/skill-writer.ts`, included) ends in a skill.yaml text that the
  server checks: the form's draft becomes one in `console/web/src/lib/skill-draft.ts` (and back),
  and the pages share `useSkillEditor` and `SkillCheckPanel`. A problem names its place by `path`
  (the form's field) and line (the file); one found by its place in the text gets its path from
  `pathAt` (`engine/yaml-document.ts`).
- Tests written in the console (docs/guide.md → Test store; `console/server/tests/`) live in the test
  store (`ITestStore`, `createTestStore` by `QA_CONSOLE_TESTS_STORE`: `folder` | `s3`), built on
  the same versioned folder and bucket mirror as the skill store (`console/server/stores/`). A
  test's id is its path under tests/ (`STORED_TEST_PATH`). A run gets its stored tests written into
  its folder at enqueue (`stored-tests/`, `E2E_STORED_TESTS`) and recorded (`storedTests`); a retry
  copies its parent's; branch code never reads the store. CI fetches them through
  `GET /api/ingest/stored-tests`, pinned per CI run (`StoredPins`). A stored file that does not load
  fails alone (`ITestSuite.loadError`).
- The web app has one Tests page (`/tests`, `TestsPage.vue`, `lib/test-list.ts`) for both kinds:
  YAML tests (the test store and the branch's files) and agent tests (skills: the skill store and
  the branch's). Its words are "YAML test" and "agent test", never "skill" (the files keep their
  names: `skill.yaml`, `SKILL.md`); the old `/skills…` routes redirect to `/tests…`
  (`lib/legacy-routes.ts`). The list has no kind column: an "AI" badge marks an agent test and a
  YAML test with an `agent` step. **New test** is the YAML editor (`TestEditPage.vue`: a scaffold,
  blank, or Write with AI), never a choice of kind; agent tests are still made and edited on their
  own pages (`/tests/new/agent…`, `mayEditSkills`). An agent step's note shows on its step's row
  (`StepAgentResult.vue`, `console/shared/agent-step.ts`).
- The test builder (`console/web/src/components/test-builder/`, the outline and edits in
  `console/shared/test-blocks.ts`) edits the editor's text by splicing the edited node's lines,
  never re-serialising the file; a step it has no form for is a raw block. A recording
  (`console/server/recorder/`, `engine/recorder/`, `engine/scripts/record.ts`) is the console's own
  code like a cleanup: only the environment's origins, never a guarded environment, one per person
  and `QA_CONSOLE_RECORDINGS_MAX` at once, its frames and input its owner's, input never audited,
  password values never recorded.
- The model proxy (`console/server/ai/`): a server console's runs call `POST /api/ai/complete` with
  a run token (`RunTokens`, `QA_AI_PROXY_*`), and the console takes the model, host, key and prices
  from its OWN config, never the branch's; the cost counts against the run's budget and
  `QA_CONSOLE_AI_DAILY_USD` (`SpendLedger`). The engine picks its transport
  (`engine/ai/transports.ts`), never an `if` on the mode. An agent step's Hermes calls its OpenAI
  route instead (`openai-route.ts`: `POST /api/ai/v1/chat/completions`, the run token as the key):
  only `AGENT_MODELS` of provider `openai`, sent with `QA_CONSOLE_OPENAI_API_KEY` whatever the
  body names, priced with `AGENT_MODELS` against the same budget and day. The console has one `SpendLedger`
  (built in `core.module.ts`, injected into `AgentRuns` and both proxy routes): two would each
  miss the other's spend.
- Skill templates (`hermes/skill-templates/<id>.yaml`: `label`, `about`, `skill`;
  `skillTemplateFileSchema`) are what the console offers to start a skill from; the validate
  reads each and makes its `SKILL.md`. `[[…]]` (`TEMPLATE_PLACEHOLDER`, which may span a folded
  line) marks where the author's words go, and the console refuses a skill that still has one.
- Run files (reports, traces, attachments, screenshots) are written by branch code: serve them only
  through `console/server/files/run-files.ts`, which hands them to `QA_CONSOLE_FILES_URL` with a
  ticket when it is set. That origin answers nothing else and is never an allowed Origin.
- The HTTP contract is `console/shared/api.ts` (zod). The web app checks every answer with it;
  never type a response by hand. The server's packages are in `console/server/package.json`
  (the root ones, zod and yaml among them, come from the root); add none to the root for it.
- Something a test should tell the people watching (like the rate limit or a lost session) is a
  notice: `engine/notices.ts`, a kind in `NOTICE_KINDS`, a banner in `RunNotices.vue`.
- Web: Vue 3 `<script setup>`, Tailwind with the tokens of `console/web/src/style.css` — the only
  colours are the status tones pass, fail, flaky, run, stop, idle — and shadcn-vue components only
  (`pnpm dlx shadcn-vue@latest add <name>` in `console/web`; they import `cn` and `@lucide/vue`).
- CI comes from Bitbucket through `console/server/sources/` with `QA_CONSOLE_BITBUCKET_REPOSITORY` and `QA_CONSOLE_BITBUCKET_TOKEN`
  (`envSetting` reads it from `.env`; it never reaches the web app or the tests). Bitbucket
  allows about 1,000 requests an hour: poll only while a page is open, cache what cannot change
  (finished logs and reports), and count every request through `BitbucketApi`.
- After changing `console/server` or `console/web`: `pnpm console:check`. Never run `pnpm install`
  at the root or in `examples/demo` (or `ci/validate.sh`) while a console is running: it replaces
  the node_modules the console runs from.

## Safety

- Never delete or edit data the tests did not create. Deletion goes through
  `engine/cleanup/guard.ts`: the live title must start with `safety.data_prefix`, must not be in
  `safety.protected_titles`, and the test user must own the record (a record with no owner never
  passes). A plugin's gateway is only ever called through the guard, never around it; its records
  are checked with zod where they come in (`checkedGateway` in `engine/plugins.ts`), and
  `fetchTestUserId` refuses a test user's id that is not a number.
- Never complete a payment or enter card details; never publish to real learners.
- Credentials only from the environment, the git-ignored `.env` or Bitbucket secured variables.
  `.auth/`, traces and reports contain session tokens: never commit them.
- The published tarballs never contain `docs/superpowers`, `.env*` (bar `.env.example`), `.auth`,
  `reports`, `test-results` or `bitbucket-pipelines.yml`: `scripts/check-tarball.mts` (run by
  `ci/pack-smoke.sh`) fails on them. What a package ships is its `files` list; a new file the
  engine reads at run time goes there (or into `scripts/build.mts`'s assets).
- Prod runs the same tiers as staging (full parity); `allowed_tiers` in the config
  restricts an environment.

## Git

- `develop` is where work lands, `main` follows it on each release; a release is `pnpm release
  <version>`, a commit and the tag `v<version>` (`.github/workflows/release.yml` publishes both
  packages from the tarballs pack-smoke tested, then the image).
