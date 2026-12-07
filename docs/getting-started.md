# Getting started: from zero to a running nemo

This page takes you from an empty machine to tests running and the QA Console open in your
browser. Do the steps in order. Every step says what you should see; if you see something else,
look at [When something goes wrong](#when-something-goes-wrong) at the bottom.

You need about 10 minutes. Steps 1–5 need no accounts and no keys.

The rest of the documentation is [the guide](guide.md): read it once this page works.

> **Only want to see what nemo finds on your site?** With Node.js 22 (step 1), one command, no
> project and no config:
>
> ```bash
> npx nemo-qa install-browsers              # Chromium, once per machine
> npx nemo-qa check https://your-site.com
> ```
>
> It checks the start page and the pages it links to (10 in all) on a desktop screen and on a
> phone, and prints a line per page: `✓`, or `✗` with the first problem (an error page, a console
> error, a failed request of your site, a page wider than the phone). The HTML report is in
> `./nemo-check-report/` (`npx nemo-qa report --dir nemo-check-report/phone`). `--save ./qa`
> keeps the project it made: `cd qa && npm install && npx nemo test` runs it again, and from
> there the steps below apply. More: [the guide → nemo check](guide.md#nemo-check-any-site-no-config).
>
> **Or watch the AI agent test it,** with an OpenAI or Anthropic key:
>
> ```bash
> export OPENAI_API_KEY=…                   # or ANTHROPIC_API_KEY
> npx nemo-qa agent https://your-site.com "check the pricing page reads well on a phone" --path /pricing
> ```
>
> The agent opens the page on a phone, does what you asked and prints each step, then PASS or
> FAIL and why, its findings, what it spent and where its screenshots are (`--report agent.html`:
> all in one file). It only looks: the engine blocks its writes. The first run installs Hermes
> Agent into `~/.cache/nemo-hermes` (it needs git, curl and Python 3.11+). More:
> [the guide → nemo agent](guide.md#nemo-agent-the-ai-agent-on-any-site).
>
> **Or let your coding agent run it.** `claude mcp add nemo -- npx -y nemo-qa mcp` (Claude Code;
> Cursor, VS Code and Windsurf take the same command in their MCP config) gives it nemo's tools:
> it checks your dev server after a change, reads what broke and fixes it. More:
> [the guide → nemo mcp](guide.md#nemo-mcp-nemo-for-your-coding-agent).

---

## 1. Install Node.js (once per machine)

You need **Node.js 22 or newer**. npm comes with it (pnpm and yarn work too).

```bash
node -v        # must print v22.something or higher
```

No Node, or an older one: install the current LTS from [nodejs.org](https://nodejs.org) (or with
`nvm install --lts` / `brew install node`). Run `node -v` again until it is right.

## 2. Make a project and install nemo

A nemo project is a folder with your tests and a `nemo.config.yaml`. It can be a repository of its
own or a folder (`qa/`) in your app's repository. Start with the demo:

```bash
mkdir qa && cd qa
npm init -y                  # skip it in a folder that already has a package.json
npm i -D nemo-qa
npx nemo init --example
```

- `npm i -D nemo-qa` installs nemo: the engine, Playwright and the `nemo` command.
- `nemo init --example` writes the demo project into the folder (`nemo.config.yaml`,
  `nemo.plugins.ts`, `tests/`, `templates/`, `data/`, `hermes/skills/`, `.env.example`, the
  `.gitignore` lines and the editor's settings) and downloads the browser the tests drive (a few
  hundred MB, once). It never overwrites a file that is already there: it lists what it kept.

**You should see:** a list of `Wrote …` lines and `Done.`, without a red `✗`.

> **Without the demo:** `npx nemo init` (no `--example`) asks for your app's first environment
> (its address, whether it signs in, its test account, whether it is the live product) and
> writes an example test for it. `--yes` asks nothing and writes a placeholder to edit;
> `--ci github` or `--ci bitbucket` also writes the CI files. You can stop it any time with
> `Ctrl+C`.

## 3. Check that everything is in place

```bash
npx nemo validate
```

This runs offline and touches no website.

**You should see:** the last line is
`✓ config, tests, schemas, skills and skill templates are valid`.

## 4. Run your first tests

```bash
npx nemo test
```

This runs the demo tests: the public landing page of edplay.ai, opened as a phone (Pixel 7). It
needs no account and no `.env`.

**You should see:** a list of tests with `✓` and at the end `10 passed`.

Now open the report:

```bash
npx nemo report
```

Your browser opens the HTML report. Click a test to see each step and its screenshot. Press
`Ctrl+C` in the terminal to close the report server.

> One of the demo tests asks an AI a question about the page (`ai_check`). Without an AI key it
> is only **marked for review** and still passes. That is expected; step 6 adds a key.

## 5. Start the QA Console

The QA Console is a web page to start tests, watch them live, stop and retry them.

```bash
npx nemo console
```

The first time, it downloads the console (`nemo-qa-console`, the same version as your `nemo-qa`).
To keep it in the project instead, `npm i -D nemo-qa-console`: `nemo console` then starts that
one while the versions match.

**You should see:** `Nemo (local): http://127.0.0.1:7357`. Open that address in your
browser.

In the console:

1. Press **New run** (top left, or the key `C`).
2. Keep **Tests**, pick the environment **demo** and press **Start run**.
3. Watch the tests go; click one to see its steps and screenshots.

To make a test without writing YAML: **Tests** → **New test** → **Builder** → **Record**, pick
**demo** and click through the site; each click becomes a step
([Build a test from blocks](console-help.md#build-a-test-from-blocks)).

Leave `nemo console` running while you use it; `Ctrl+C` stops it.

> **Never run `npm install` or `npm update` while the console runs.** It replaces the packages the
> console runs from and the console breaks. Stop the console first (`Ctrl+C`), install, then start
> it again.

## 6. Add your keys (`.env`)

Everything secret lives in one file, `.env`, in the project folder. Git ignores it: it is never
committed.

```bash
cp .env.example .env
```

Open `.env` in your editor. Every line starting with `#` is off; remove the `#` and fill in the
value to turn one on. What each group is for:

| You want | Set in `.env` |
|---|---|
| AI to answer the `ai_check` questions in tests | `QA_AI_OPENAI_KEY` (or `QA_AI_ANTHROPIC_KEY`) |
| Tests on your own app's staging / prod, which sign in | `QA_STAGE_EMAIL`, `QA_STAGE_PASSWORD` (and `QA_PROD_…`): a **test account**, never your own |
| Agent checks in the console (an AI agent tests like a person) | `QA_CONSOLE_OPENAI_API_KEY` (or `QA_CONSOLE_ANTHROPIC_API_KEY`) and step 7 |
| The CI page in the console (Bitbucket) | `QA_CONSOLE_BITBUCKET_REPOSITORY`, `QA_CONSOLE_BITBUCKET_TOKEN` |

Two simple rules:

- `QA_…` variables reach the **tests**.
- `QA_CONSOLE_…` variables are for the **console** only and never reach the tests.

After you change `.env`, restart the console (`Ctrl+C`, then `npx nemo console`).

**Check:** run `npx nemo test` again with an AI key set. The `ai_check` steps now get a real answer
(in the report: an `ai_check` note with a verdict instead of `ai review`).

## 7. Agent checks: install Hermes (optional)

Agent checks are runs in which an AI agent ([Hermes Agent](https://github.com/NousResearch/hermes-agent))
opens the site like a tester and reports PASS or FAIL with screenshots.

1. Install Hermes Agent by its own instructions, so that `hermes` works in a terminal.
2. Link this project's skills (`hermes/skills/`) and the files nemo shares with them into
   Hermes:

   ```bash
   bash node_modules/nemo-qa/hermes/install.sh
   ```

3. Set a `QA_CONSOLE_…_API_KEY` in `.env` (step 6) and restart the console.
4. In the console: **New run** → **Agent check** → environment **demo** → skill
   **qa-landing-mobile** → **Start check**.

**You should see:** steps appear one by one as the agent works, with screenshots, and rows like
"Check 1: Is the whole headline…" with the agent's verdict (yes / no / unsure). It ends with
`RESULT: PASS` or `RESULT: FAIL`.

The same Hermes also runs **agent steps**: a YAML test hands the page to the agent in the middle
of the test, in its own browser ([the guide → Agent steps](guide.md#agent-steps)). Two demo tests
have one (`tests/agent-*.test.yaml`, tier `ai`). With `QA_AI_OPENAI_KEY` in `.env` (step 6)
and `hermes` in the terminal (or `QA_HERMES=<path to hermes>`), run them with every tier:

```bash
E2E_PROFILE=post-deploy npx nemo test
```

## 8. Test your own app

The demo shows how it works. To test your own app:

1. Add your app's environments: `npx nemo env add` asks for each one (its address, whether it
   signs in, its test account, whether it is the live product) and writes it into
   `nemo.config.yaml` and `.env`. Or by hand: under `environments` in `nemo.config.yaml`, put
   your app's addresses (`base_url`, `api_url`) for `staging` and `prod`.
2. Put the test account of each in `.env` (step 6), if `nemo env add` did not.
3. Write a test: `npx nemo new smoke home "Home page"` creates a file in `tests/` to fill in. The
   format is in [the guide → A test file](guide.md#a-test-file) and [Steps](guide.md#steps).
4. Run it on staging: `E2E_ENV=staging npx nemo test` (a run without `E2E_ENV` goes to staging
   when the config has one).

An app that signs in another way than an email + password form, or whose tests create data,
needs a bit of code in `nemo.plugins.ts`: see
[the README → Adapting it to your app](../README.md#adapting-it-to-your-app) and
[the guide → Plugins](guide.md#plugins).

---

## When something goes wrong

| What you see | What to do |
|---|---|
| `node -v` is below v22 | Install a newer Node (step 1). |
| `no nemo.config.yaml here or above` | You are not in a project folder: `cd` into it, or run `npx nemo init` there. |
| `Executable doesn't exist at …chromium…` | `npx nemo install-browsers` (with pnpm: `pnpm exec nemo install-browsers`): the Chromium of nemo's own Playwright |
| `npx nemo validate` lists problems | Read the first one: it names the file and line. Usually a typo in a YAML file you changed. |
| `nemo.plugins.ts: …` | A part of your plugin file has the wrong shape: the message names it. |
| A test fails | `npx nemo report`, open the failed test: its error, the step it failed on and the screenshot. |
| `Nemo already runs at http://127.0.0.1:7357` | It is already running: just open that address. |
| `Port 7357 is taken by another program` | Start it on another port: `npx nemo console --port 7400`. |
| The console does not start and names a setting | A `QA_CONSOLE_…` value in `.env` is wrong: fix the one it names. |
| The console broke after `npm install` | Stop it (`Ctrl+C`) and start it again (`npx nemo console`). |
| `ai_check` says "marked for review" / "AI did not judge" | No AI key (or a wrong one): `QA_AI_…_KEY` in `.env` (step 6). |
| **Agent check** can't be picked in New run | Hover it to see why: usually no `QA_CONSOLE_…_API_KEY` in `.env`, or `hermes` is not installed (step 7). |
| Tests on staging fail at the login | The test account in `.env` (`QA_STAGE_EMAIL` / `QA_STAGE_PASSWORD`) is missing or wrong. |

Still stuck? The full reference is [the guide](guide.md).
