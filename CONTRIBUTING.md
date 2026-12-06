# Contributing to nemo

Thanks for helping. Bug reports, ideas, docs fixes, new steps and setups, console features and
agent-check skills are all welcome. This page says how to get set up, what a good change looks
like, and what to check before you open a pull request.

## Before you start

- **A bug or an idea:** open an [issue](https://github.com/miroslaws8/nemo/issues/new/choose)
  first, so we can agree on the shape of a larger change before you write it.
- **A security problem:** do not open a public issue. Report it privately through
  **Security** → **Report a vulnerability**.
- **A small fix** (a typo, a clearer error message, a missing doc line): a pull request is enough.

## Set up

Node.js 22 or newer (CI runs 24) and pnpm 10 (`npm install -g pnpm@latest-10`).

```bash
git clone https://github.com/miroslaws8/nemo.git && cd nemo
pnpm install
pnpm exec playwright install chromium
pnpm console:setup          # only for work on the QA Console (and pnpm demo:install)
```

There is no workspace file on purpose: the root, `console/server`, `console/web` and
`examples/demo` each have their own `pnpm-lock.yaml`. Install in the folder you change, and do not
add a `pnpm-workspace.yaml`.

### What is published

This repository is two npm packages, released together with one version:

- **`nemo-qa`**, the root `package.json`: the engine and the `nemo` command, compiled to
  `dist/` (`pnpm build`), plus what it reads beside its code (`scaffolds/`, the shared Hermes
  files, `examples/demo/`). Its `files` list is the whole tarball.
- **`nemo-qa-console`**, `console/server/package.json`: the console server compiled with SWC to
  `console/server/dist/` and the web app's build in `console/server/public/`
  (`pnpm console:build`). Its engine imports become `nemo-qa/internal/…`.

The repository's own scripts run from the source (tsx, SWC): `pnpm validate`, `pnpm unit`,
`pnpm console`. `examples/demo/` is a project that uses both packages through links
(`link:../..`), the way a team's project uses them from npm: `pnpm demo` builds `nemo-qa` and runs
the demo's tests there. An app's code never goes into the engine: a team adapts nemo in its own
project's `nemo.plugins.ts` (docs/guide.md → Plugins).

## Branches

- `develop` is where work lands; `main` follows it on each release.
- Branch off `develop` and open your pull request against `develop`.
- Keep a pull request to one change. Refactors go in their own pull request, apart from
  behaviour changes.

## Making a change

### Engine and console code (TypeScript)

- `strict`, never `any`; no `as` assertions except narrowing `unknown` after a runtime check; no
  non-null assertions (`!`).
- Interfaces start with `I` and live in `engine/types/index.ts` (web-only types in
  `console/web/src/types.ts`); explicit return types on exported functions; no `enum`.
- Descriptive names, braces on every `if`.
- Dispatch by type through registries and strategy maps (steps, setups, resource gateways, the
  console's modes and run kinds), not chains of conditionals.
- Validate anything external (YAML files, API responses, settings) with zod, with errors that
  point at `file:line`.
- Format with Prettier: `pnpm format`.

[CLAUDE.md](CLAUDE.md) has the full set of conventions, including the QA Console's architecture
(NestJS modules, the HTTP contract in `console/shared/api.ts`, access rules, workspaces and
runners).

### Tests (YAML)

- Tests are YAML only: never add a TypeScript spec per test.
- Every test file declares its `tier`. `smoke` is read-only: no setup that creates data, no
  `track` step.
- Name the data a test creates with `${test.data_title}`, and register data created through the
  UI with `- track: { kind, title }`, so it is cleaned up.
- Reach a page by its route (`goto: /dashboard/quizzes`), not by clicking through menus, unless
  the click is what the test checks.
- Never add waits or retries for API rate limits (429): the engine waits them out.
- Never switch the error check off to get a test green; accept a known error with an `ignore`
  regex in `nemo.config.yaml`.

### What else to update

| You changed | Also do |
|---|---|
| a step, setup, template or the tiers | `pnpm schema` (writes `schema/`, the copy the console's web app reads; validate fails while it is stale; a project's own `.nemo/schema/` is written for it) |
| a skill's `skill.yaml` or `hermes/skill-template.md` | `NEMO_ROOT=examples/demo pnpm skills` for the demo's skill (never edit a `SKILL.md` by hand) |
| a live event (`engine/reporters/live-events.ts`) | the reducer in `console/shared/reducer.ts`; bump `engine/console-protocol.json` if older consoles can't read it |
| `@playwright/test` | the Playwright image tag in `Dockerfile`, `bitbucket-pipelines.yml`, `.github/workflows/` (the CI scaffolds get it filled in by `nemo init --ci`) |
| the Hermes commit (`engine/hermes/version.ts`) | the Dockerfile's `ARG HERMES_COMMIT` (validate checks they are equal) |
| what a package ships (`files`, a new asset the engine reads) | `bash ci/pack-smoke.sh` |
| behaviour people use | the docs: `README.md`, `docs/guide.md` or `console/deploy/README.md` |

## Checks

Run these before you push; the `Validate` workflow runs the same on every pull request:

```bash
pnpm typecheck && pnpm format:check && pnpm unit
NEMO_ROOT=examples/demo pnpm validate
pnpm console:check          # if you changed console/
bash ci/validate.sh         # everything the validate job checks, in one go
bash ci/pack-smoke.sh       # the packages as a user gets them (the pack-smoke job)
```

The validate is offline: it needs no app, no credentials and no browser. `pnpm demo` runs the
demo's tests (a public site, no credentials). `ci/pack-smoke.sh` builds both packages, packs them
into `packed/` (`pnpm pack:packages`), checks the tarballs hold what they need and nothing private
(`scripts/check-tarball.mts`), installs them into a new project outside the repository and runs
`nemo init --example`, `nemo install-browsers`, `nemo validate`, `nemo test` (10 passed) and
`nemo console --check` there; then the console once more as npx runs it, installed in a folder of
its own with its own `nemo-qa`, on that project (`--check` loads the project's plugins: one copy of
nemo, one Playwright).
It needs the console's packages installed (`pnpm console:setup`) and the network.

## Releases

Both packages always share one version, and the console depends on exactly that `nemo-qa`.

```bash
pnpm release 0.2.0 --dry    # what it would change
pnpm release 0.2.0          # both package.json versions and the Dockerfile's NEMO_VERSION
git add package.json console/server/package.json Dockerfile
git commit -m "Release 0.2.0"
git tag v0.2.0 && git push origin v0.2.0
```

The tag runs `.github/workflows/release.yml`: `ci/pack-smoke.sh`, then `npm publish --provenance`
of the two tarballs it tested (`nemo-qa` first), then the console's image to
`ghcr.io/miroslaws8/nemo-console:<version>` and `:latest`, built from the same tarballs. In the
repository `console/server/package.json` keeps `"nemo-qa": "link:../.."`; `pnpm pack:packages`
writes the exact version into the tarball only and puts the file back. To publish by hand (no
Actions): `bash ci/pack-smoke.sh`, then `npm publish packed/nemo-qa-<v>.tgz --access public` and
the same for `packed/nemo-qa-console-<v>.tgz`.

## Commits and pull requests

- Write commit messages in the imperative, saying what changes and why: `Wait for the deploy
  before the smoke tier`, not `fixes`.
- In the pull request, say what changed, why, and how you checked it. Screenshots help for
  anything in the console.
- Never commit credentials, `.env`, `.auth/`, `reports/` or `test-results/`: they hold
  passwords and session tokens. Keep personal data, real hosts and machine paths out of tests,
  templates and skills (use `example.com`, `~/.hermes/…` and `~/nemo-output/…`).

## License

nemo is licensed under the [Apache License, Version 2.0](LICENSE). By contributing, you agree
that your contributions are licensed under the same terms (section 5 of the license).
