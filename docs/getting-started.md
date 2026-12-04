# Getting started: from zero to a running nemo

This page takes you from an empty machine to tests running and the QA Console open in your
browser. Do the steps in order. Every step says what you should see; if you see something else,
look at [When something goes wrong](#when-something-goes-wrong) at the bottom.

You need about 10 minutes. Steps 1–4 need no accounts and no keys.

The rest of the documentation is [the guide](guide.md): read it once this page works.

---

## 1. Install the tools (once per machine)

You need **Node.js 24** and **pnpm 10**.

```bash
node -v        # must print v24.something
pnpm -v        # must print 10.something
```

- No Node, or another version: install Node 24 from [nodejs.org](https://nodejs.org) (or with
  `nvm install 24` / `brew install node@24`).
- No pnpm, or another version:

  ```bash
  npm install -g pnpm@latest-10
  ```

Run `node -v` and `pnpm -v` again until both are right.

## 2. Get the code and its packages

```bash
git clone https://github.com/miroslaws8/nemo.git
cd nemo
pnpm install
pnpm exec playwright install chromium
```

- `pnpm install` downloads the packages the tests need.
- `playwright install chromium` downloads the browser the tests drive (a few hundred MB, once).

**You should see:** both commands end without a red `ERR`.

> **The short way:** after `pnpm install`, run `pnpm onboard`. It asks you questions and does
> steps 2–7 for you: it checks Node and pnpm, installs the browser, adds your app's environments
> (and their test accounts to `.env`), asks for the AI keys, sets up the console and Hermes, and
> ends with `pnpm validate` and the demo. You can stop it any time with `Ctrl+C`; a step you did
> not finish changes nothing. The steps below are what it does, if you'd rather do them by hand.

## 3. Check that everything is in place

```bash
pnpm validate
```

This runs offline and touches no website.

**You should see:** the last line is
`✓ config, tests, schemas, skills and skill templates are valid`.

## 4. Run your first tests

```bash
pnpm demo
```

This runs the demo tests: the public landing page of edplay.ai, opened as a phone (Pixel 7). It
needs no account and no `.env`.

**You should see:** a list of tests with `✓` and at the end `10 passed`.

Now open the report:

```bash
pnpm report
```

Your browser opens the HTML report. Click a test to see each step and its screenshot. Press
`Ctrl+C` in the terminal to close the report server.

> One of the demo tests asks an AI a question about the page (`ai_check`). Without an AI key it
> is only **marked for review** and still passes. That is expected; step 6 adds a key.

## 5. Start the QA Console

The QA Console is a web page to start tests, watch them live, stop and retry them.

```bash
pnpm console:setup     # once, and again after every git pull that changes the console
pnpm console
```

**You should see:** `Nemo (local): http://127.0.0.1:7357`. Open that address in your
browser.

In the console:

1. Press **New run** (top left, or the key `C`).
2. Keep **Tests**, pick the environment **demo** and press **Start run**.
3. Watch the tests go; click one to see its steps and screenshots.

To make a test without writing YAML: **Tests** → **New test** → **Builder** → **Record**, pick
**demo** and click through the site; each click becomes a step
([Build a test from blocks](console-help.md#build-a-test-from-blocks)).

Leave `pnpm console` running while you use it; `Ctrl+C` stops it.

> **Never run `pnpm install` while the console runs.** It replaces the packages the console runs
> from and the console breaks. Stop the console first (`Ctrl+C`), install, then start it again.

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

After you change `.env`, restart the console (`Ctrl+C`, then `pnpm console`).

**Check:** run `pnpm demo` again with an AI key set. The `ai_check` steps now get a real answer
(in the report: an `ai_check` note with a verdict instead of `ai review`).

## 7. Agent checks: install Hermes (optional)

Agent checks are runs in which an AI agent ([Hermes Agent](https://github.com/NousResearch/hermes-agent))
opens the site like a tester and reports PASS or FAIL with screenshots.

1. Install Hermes Agent by its own instructions, so that `hermes` works in a terminal.
2. Link this project's skills into Hermes:

   ```bash
   bash hermes/install.sh
   ```

3. Set a `QA_CONSOLE_…_API_KEY` in `.env` (step 6) and restart the console.
4. In the console: **New run** → **Agent check** → environment **demo** → skill
   **qa-landing-mobile** → **Start check**.

**You should see:** steps appear one by one as the agent works, with screenshots, and rows like
"Check 1: Is the whole headline…" with the agent's verdict (yes / no / unsure). It ends with
`RESULT: PASS` or `RESULT: FAIL`.

The same Hermes also runs **agent steps**: a YAML test hands the page to the agent in the middle
of the test, in its own browser ([the guide → Agent steps](guide.md#agent-steps)). Two demo tests
have one (`tests/demo/agent-*.test.yaml`, tier `ai`). With `QA_AI_OPENAI_KEY` in `.env` (step 6)
and `hermes` in the terminal (or `QA_HERMES=<path to hermes>`), run them with every tier:

```bash
E2E_PROFILE=post-deploy pnpm demo
```

## 8. Test your own app

The demo shows how it works. To test your own app:

1. Add your app's environments: `pnpm onboard env` asks for each one (its address, whether it
   signs in, its test account, whether it is the live product) and writes it into
   `e2e.config.yaml` and `.env`. Or by hand: under `environments` in `e2e.config.yaml`, put your
   app's addresses (`base_url`, `api_url`) for `staging` and `prod`.
2. Put the test account of each in `.env` (step 6), if `pnpm onboard env` did not.
3. Write a test: `pnpm new smoke home "Home page"` creates a file in `tests/` to fill in. The
   format is in [the guide → A test file](guide.md#a-test-file) and [Steps](guide.md#steps).
4. Run it on staging: `pnpm exec playwright test`.

An app that signs in another way than an email + password form, or whose tests create data,
needs a bit of code first: see [the README → Adapting it to your app](../README.md#adapting-it-to-your-app).

---

## When something goes wrong

| What you see | What to do |
|---|---|
| `pnpm: command not found` | `npm install -g pnpm@latest-10`, then open a new terminal. |
| `node -v` is not v24 | Install Node 24 (step 1). |
| `Executable doesn't exist at …chromium…` | `pnpm exec playwright install chromium` |
| `pnpm validate` lists problems | Read the first one: it names the file and line. Usually a typo in a YAML file you changed. |
| A test fails | `pnpm report`, open the failed test: its error, the step it failed on and the screenshot. |
| `Nemo already runs at http://127.0.0.1:7357` | It is already running: just open that address. |
| `Port 7357 is taken by another program` | Start it on another port: `pnpm console --port 7400`. |
| The console does not start and names a setting | A `QA_CONSOLE_…` value in `.env` is wrong: fix the one it names. |
| The console page is blank or old after `git pull` | `pnpm console:setup`, then `pnpm console` again. |
| The console broke after `pnpm install` | Stop it (`Ctrl+C`) and start it again (`pnpm console`). |
| `ai_check` says "marked for review" / "AI did not judge" | No AI key (or a wrong one): `QA_AI_…_KEY` in `.env` (step 6). |
| **Agent check** can't be picked in New run | Hover it to see why: usually no `QA_CONSOLE_…_API_KEY` in `.env`, or `hermes` is not installed (step 7). |
| Tests on staging fail at the login | The test account in `.env` (`QA_STAGE_EMAIL` / `QA_STAGE_PASSWORD`) is missing or wrong. |

Still stuck? The full reference is [the guide](guide.md).
