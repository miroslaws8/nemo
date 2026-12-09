# QA Console help

This page is for the people who use the QA Console in the browser: starting runs, reading what
failed, retrying and cleaning up. You need no terminal and no config files. When something needs
a change to the console itself, it says "ask whoever runs the console".

Words in **bold** are the exact labels on the screen. New words are explained in
[Words you will see](#words-you-will-see).

## What the console is

The QA Console runs our automated tests against a website (staging, prod and so on) and shows you
what happens, live. You can start a run of tests, an agent check or a test written by AI; watch
it test by test and step by step; see what failed and why; stop it, run it again, and clean up
the test data it left behind.

There are two kinds of console. One runs on a developer's own computer: nobody signs in, and the
top of the sidebar shows the clownfish logo, **Nemo** and **This Mac**. The other is the team
console on a server: you sign in with your app account, the sidebar shows the logo, **Nemo** and
**Console**, and your role decides what you may do (see
[Environments and safety](#environments-and-safety)).

### The sidebar

- **New run** (or the **C** key) starts something.
- **Runs** is the home page: every run, the newest on top.
- **CI** lists the pipelines that test each deploy (only when the console is connected to them).
- **Tests** lists the tests of two kinds: YAML tests (Playwright runs them) and agent tests (an
  AI agent follows them; an agent check runs one, and a YAML test can run one as a step). See
  [Tests](#tests).
- **Trackers** shows whether Jira and ClickUp are connected (see
  [File an issue in Jira or ClickUp](#file-an-issue-in-jira-or-clickup)).
- **Environments**: one line per website. The dot shows how its current or last run is going, a
  lock means guarded, and **running** means a run is going there now. Click one to see only its
  runs.

At the bottom: your name and **Sign out** (team console only), a note when the console does not
answer, and the theme (**System**, **Light**, **Dark**). On a phone, the button at the top of the
page opens the sidebar.

## Start a run

1. Click **New run** in the sidebar (or press **C**).
2. At the top, pick **Tests**, **Agent check** or **Write a test**. A greyed-out one is not
   available on this console; point at it to see why.
3. For **Tests**, choose **All tests of the profile**, **Pick tests** (tick the ones you want) or
   **By tag** (every test with one of the tags you pick).
4. Check the pills below and click one to change it: the environment (the website; a lock means
   guarded), the profile (a ready-made set of tests, such as smoke), the branch (team console
   only: which version of the tests) and, for an agent check, the model (which AI does the work).
5. Read the line at the bottom: it says what will happen.
6. Click **Start run** (or **Start check**, **Write the test**). **Ctrl+Enter** (**⌘↵** on a Mac)
   does the same. The run's page opens right away.

### When the button says Add to queue

Only one run can go on an environment at a time, because every run there uses the same QA
account. If the environment is busy, the button says **Add to queue**: your run waits and starts
by itself when the other one ends.

### Extra options you may see

| Option | What it means |
|---|---|
| **Skip smoke first** (or another tier) | Some tests normally wait for a whole tier to pass first. Turn it on to run only what you picked. |
| **Start alongside CI** | CI is testing this environment now. Off, your run waits until CI is done. Operators only. |
| **Type prod to run on it** | The environment is guarded (the live product). Type its name to confirm. |
| "CI is running … now" | Your run and CI share the QA account and its limits, so both go slower. |
| "… normally tests develop" | You picked another branch than the environment usually runs. |

## Read the runs list

**Runs** opens with a strip of one box per environment: what runs there now (tests done out of
the total), or how its last run ended, its latest CI pipeline, and how many runs wait. Click the
run in a box to open it.

Below is the list: runs going or waiting first, then by day. **All** / **Failed** at the top right
narrows it; **Failed** keeps runs that failed or have failed tests so far.

A row shows the status icon, the run's name, tags (**Author**: a test written by AI, **Agent**: an
agent check, **CI**: a pipeline's run), progress or how many failed, an agent check's cost, the
environment, the profile, how long it took, and who started it (team console only).

### What the status icons mean

| You see | Run status | Means |
|---|---|---|
| Dashed grey ring | **Queued** | Waiting for its turn. |
| Blue ring, turning | **Preparing**, **Starting**, **Running** | Going now. |
| Grey ring, turning | **Stopping** | Asked to stop; the tests are deleting their data. |
| Green disc with a tick | **Passed** | Every test passed. |
| Red disc with a cross | **Failed**, **Timed out** | A test failed, or the run took longer than allowed. |
| Grey ring with a square | **Stopped** | Someone clicked **Stop**. |
| Grey disc with a cross | **Force-stopped** | The browsers were killed; test data may be left. |
| Red disc with **!** | **Crashed** | The run broke before it could finish. The **Log** tab says why. |

Tests use the same icons, plus a few words of their own:

| Test status | Means |
|---|---|
| **Waiting** | Has not started yet. |
| **Flaky** (amber **!**) | Failed at first, then passed when tried again. Worth a look. |
| **Skipped** (ring with a dash) | Did not run, on purpose. |
| **Stopped** | The run was stopped before this test finished. |

## Find out what failed

Click a run to open it. Its page has the buttons at the top, its details on the right (on a narrow
screen, above the tabs), and the tabs **Summary**, **Tests** and **Log**.

While a run of tests goes, you see the counts (passed, failed, waiting …) and one box per worker:
its test, its step and its last screenshot. Banners show here when something outside the tests
slows the run down (see [When something looks wrong](#when-something-looks-wrong)).

### The Summary tab

Only a run of tests has it, and a finished run opens on it.

- At the top: how many tests, how many failed and were flaky, how long it took, and the share
  that passed.
- **What failed**: failures grouped by cause (the error's first line and the element it looked
  for), the most common first. Each test shows its file, the step it failed on, its line in the
  test file and its time.
- **Slowest tests** and **Slowest steps**.
- **Timeline**: one line per worker (w1, w2 …), each test a coloured bar. Point at a bar to see
  its test.

Click any test there to open it in **Tests**.

### The Tests tab

Every test of the run, filtered by the buttons on top: **All**, **Failed**, **Flaky**,
**Running**, **Passed**, **Not run**. After a run with failures, the first failure is open.

Click a test to open it. You see:

1. **The error** in red, with the lines of the test file it points at.
2. **Notes** the test left, for example `ai review` (see the next section), `cleanup warning` or
   `rate limited`.
3. **The steps**, each with its status and time. Click a step's `file:line` to see the test's
   lines around it.
4. **The last screenshot**. Click it for full size.
5. **Open trace** (a step-by-step recording, once the run is over), **Failure screenshot** and
   **Error context**.
6. **Retry this test** and **Open in report**.

### The Log tab and the report

**Log** is everything the run printed: look here when a run crashed or shows no tests. **Open
report** (top right) opens the full test report in a new tab. A force-stopped run has none.

## File an issue in Jira or ClickUp

When the console is connected to Jira or ClickUp, a failure can become an issue in two clicks.
The console writes the draft; you read it and press **Create**. Nothing is sent before that.

1. Open a finished run. In **What failed** (the Summary tab), each cause has **Issue in Jira** or
   **Issue in ClickUp**. With both trackers connected, the button is **File an issue ▾**: pick
   **In Jira** or **In ClickUp**. In an agent check, the button sits beside each failed look.
2. The draft opens, already filled: the title, the error, the failed step, the environment, the
   commit and a link back to the run. Change anything you like. A required field that is empty
   is marked, and **Create** waits for it.
3. **Attach the screenshot** sends the failure's screenshot with the issue. Switch it off to leave
   it out. Nothing else of the run is ever sent.
4. Press **Create**. The button turns into the issue's key, for example **EDU-1423 ↗**: click it to
   open the issue. Everyone who opens the run sees it there.

**Already filed?** If the tracker has an open issue for the same failure (from this run, another
run or another environment), the draft says so and offers **Add a comment to EDU-7**. The comment
says where the bug was seen again. **Create a new one anyway** files a separate issue.

**No button?** Nobody has connected a tracker to this console, or its format is not set yet: the
**Trackers** page in the sidebar shows which. Setting it up is for whoever runs the console. On a
team console, filing takes the same role as starting a run on that environment: a runner on
staging, an operator on prod.

## AI answers on steps

Some tests ask an AI to look at the page, with a step such as "Is a price shown on every plan?".
The AI looks at a screenshot and answers. Once the test ends, the answer shows under that step:

| You see | Means | The step |
|---|---|---|
| **AI: yes** (green) | The AI is sure the answer is yes. | passes |
| **AI: no** (red) | The AI is sure something is wrong. | fails (unless the test only notes it) |
| **AI unsure** (amber) | It looked more than once and still could not decide. | passes, but **you should look** |
| **AI did not judge** (grey) | No AI answered: no key, the AI was down, or the run's AI budget ran out. | passes, but **you should look** |
| **AI off** (grey) | AI is turned off for this run or environment. | passes, but **you should look** |

The percentage next to it (for example 92%) is how sure the AI was; the line below is its reason.
Click the answer to see each look the AI took (which model, what it answered, where on the page
it looked) and the screenshot it saw. On a "no", the screenshot may have circles around what it
found wrong.

### An agent step

Some tests hand the page to an AI agent with a step such as `agent: qa-landing-mobile`: the agent
follows that agent test in the same browser, on the page the test reached, already signed in. A
step can also say itself what the agent should do and what fails the test, instead of naming an
agent test. The agent looks around like a tester, takes screenshots and answers the questions.
Once the test ends, under that step you see:

| You see | Means | The step |
|---|---|---|
| **Agent: passed** (green) | The agent's report says PASS. | passes |
| **Agent: failed** (red) | The report says FAIL, or the agent hit a problem. The line below says why. | fails |
| **Agent: out of time** (grey) | The agent did not finish within its time limit. | fails |
| **Agent did not run** (grey) | No agent ran: AI is off here, the run's AI budget is spent, or no AI key. | passes, but **you should look** |

Next to it: the agent test's name (with its version when it comes from the console), or **written
in the test** when the agent's part is written in the step itself, and the model.
Below: each of its questions as **AI: yes**, **AI: no** or **AI unsure**, with how sure and the
screenshot (as in [AI answers in an agent check](#ai-answers-in-an-agent-check)); the agent's
screenshots (click one for full size; a dashed camera means your role may not open this
environment's files); and **The agent's report**, folded: click it to read it, or copy it. The
step passes or fails by the report, not by one answer. When the agent's part is written in the
test, only what the step lists as a failure fails it: anything else the agent finds wrong, and a
question it did not answer yes, becomes an `ai review` note on the test for you to look at. A
note "the agent opened a tab of its own" means it looked somewhere signed out: check its
screenshots.

### When a person should look

**AI unsure**, **AI did not judge**, **AI off** and **Agent did not run** never fail the step, so the test can still say
**Passed**. That does not mean the page is fine: nobody has checked it yet. The test is marked
for review: it gets an `ai review` note ("AI was not sure: …" or "AI did not judge: …"). Open the
screenshot and judge it yourself. The AI never turns a failed step into a passed one.

### AI answers in an agent check

An agent test can ask questions too. They show live, as the agent answers them, as steps named
**Check 1: …**, **Check 2: …** with **AI: yes**, **AI: no** or **AI unsure** (or **AI did not
judge** when it gave no answer), how sure, the reason and the screenshot. A **no** shows in red,
but the check's own pass or fail comes from the agent's report at the end (see
[Agent checks](#agent-checks)).

## Retry, stop and clean up

The buttons are at the top right of a run's page; on a phone some move into the **⋯** menu.

### Stop a run

- A waiting run: **Remove from queue**.
- A running run: **Stop**. The tests delete the data they created first; the page says this can
  take up to 3 minutes.
- While it stops, the button becomes **Force stop**. That kills the browsers at once, so the
  tests cannot delete their data: use **Clean up** afterwards.

### Run it again

| Button | Runs |
|---|---|
| **Retry failed** | Only the tests that failed (the number is on the button). |
| **Run the rest** | Nothing failed, but some tests were stopped or never started: those. |
| **Run again** | Nothing failed: the whole run again. |

The arrow next to **Retry failed** has **Run all again**. For one test, open it in **Tests** and
click **Retry this test**. A retry is a new run; its details say **Retry of** with a link to the
first one. Sometimes a small window asks first (to **Skip smoke first**, or to type the name of a
guarded environment): then click **Retry**.

### Clean up test data

Tests name what they create so it can be found again. **Clean up** (only on runs that may have
left data) looks for it:

1. Click **Clean up**. The window lists what the run left: the kind of record, its title and when
   it was made. Only records named after this run and owned by the test account; nothing else.
2. "Nothing left: the tests deleted what they created" means you are done: click **Close**.
3. Otherwise click **Delete N records** (on a guarded environment, type its name first). It says
   **Deleted N records** when done. If "The search did not finish", try again in a moment.

## Agent checks

An agent check is an AI that uses the website like a tester: it opens a browser, follows a
written plan (an agent test), takes screenshots, answers the plan's questions and writes a report.
The same agent test can also run inside a YAML test, as a step (see
[An agent step](#an-agent-step)).

### Start one

1. **New run** → **Agent check**.
2. Pick an agent test. A greyed-out one says why it is not offered yet.
3. Optionally type arguments for the agent test, for example a page to look at.
4. Check the environment and model pills, then click **Start check**.

The line under the list shows what the console's AI spent today: agent checks and the AI in
runs share one daily limit. "Today's limit is spent" means no check can start until the next day
(UTC).

### Watch it

The run has a **Check** tab instead of **Tests**: what the agent does now and for how long;
**Steps the agent took** (a camera icon means the step saved a screenshot: click it to show it);
**Screenshots**, the newest large and the others to pick; and the agent test's questions as
**Check 1: …** steps (see [AI answers on steps](#ai-answers-on-steps)). A small grey code next to
a step means a command ended with an error code: that is for the agent to read, the step did not
fail.

### When it is over

The top box says **Passed** or **Failed** with one line on why, then what it spent. Below is **The
agent's report**. **Open transcript** shows the agent's whole conversation; **Run again** repeats
the same agent test with the same model; **Clean up** removes what it made. **Stop** ends it at
once: the agent stops and its browser closes.

It passes or fails by what its report says at the end, not by single answers: a red **AI: no**
on one step does not fail it by itself. The agent test decides which problems are a failure.

## Tests

**Tests** in the sidebar lists an environment's tests (pick it at the top) in one list:

- **YAML tests**: steps written in a test file, which the computer runs exactly as written.
- **Agent tests** (skills): a plan an AI agent follows in the browser — where to go, what to do,
  which screenshots to take, which questions to answer and when to fail. An agent check runs one
  on its own; a YAML test can run one as a step.

A small **AI** tag marks an agent test, and a YAML test with an agent step (an AI agent looks at
the page in it). **All** / **YAML** / **Agent** at the top narrows the list. Tests are grouped by
where they come from: **Written in the console** first, then **In the repo** (the branch's own,
from git, read-only: click one to open **New run** with its tests picked). A YAML test written here with the path of a branch's file replaces it in runs; the
branch's is then crossed out and marked **Replaced**.

An agent row shows a dot for what it changes — **Read-only** (nothing), **Records activity**
(leaves the test account's progress or attempts) or **Creates data** (records that **Clean up**
removes) — then its title, name and description; tags for where it comes from and its version, the
environments CI checks it on after each deploy, **AI credits**, a problem, or why the console does
not run it; and its last check (or **No check yet**).

### New test

Click **New test**: the editor opens. A greyed-out button says why (often the role: on a team
console a test takes a runner).

Give its path under tests/ (`staging/pricing.test.yaml`: the first folder decides where it runs),
start from a scaffold or blank, and write it. Or click **Write with AI**: say in plain words what
to check, pick an environment that is not guarded and click **Write the test**. The AI walks it in
the browser (the panel shows its step; **Open the run** shows it all), runs the test once, and puts
the draft in the editor (and its path, if you gave none). The console checks it as you type and
lists any problem with its line. **Save the test** keeps it: it and **Try it** are in the bar at
the bottom, always on screen, beside **Builder** / **YAML** and what the check says.

To have an AI agent look at the page in a test, write its part in a step
(`- agent: { do: …, fail_if: …, checks: … }`, docs/guide.md → Agent steps), or name an agent test:
**Use an agent test (skill) by name** under the editor lists the ones a step may name, each with its
step (`- agent: <name>`) to copy.

A new agent test is made on its own pages: pick **Agent** at the top of Tests, then **New agent
test** (or open `/tests/new/agent`; on a team console it takes an operator). Write in the box at the
top what the agent should check and click **Write the test** (**⌘↵**): the AI writes it and opens
it in the form, already checked. **Or start from** a template, **Copy an existing agent test** or
**Upload or paste a skill.yaml**. In the form, give it a **Name** (`qa-` then lowercase letters,
digits and hyphens). **Form** / **YAML** switches between the form and the file. **What the console
finds** checks it as you type and lists each problem at its field, or says **Ready to add**. Click
**Add agent test**; the line beside the button says where it goes on this console.

### Build a test from blocks

The editor has two views, switched in the bottom bar. **YAML** is the file. **Builder** shows the
same file as blocks. At the
top, **Test settings** is one line (the suite, the tier, the tags); click it to change them. Under
the tier it says what each tier means: smoke only looks (it creates no data, so it is safe on
prod), regression may create data (deleted after a passing run; a failing one keeps it to look
at), and a tier with the AI agent may hand it the page.

Below, the steps, one line each: its number, its name and what it does in a few words
(`Click   button "Open menu" · in the menu`). Click a step to open its fields (the element it points
at, in words, and its values); only the selected step is open. On hover or on the selected step:
**?** says what the step does, with an example, and the arrows move it up or down, the bin deletes
it. Open, a step can also be duplicated or given a name. With a step's line focused, **↑** and
**↓** move between the steps and **Enter** opens or closes one. You can also drag a step by its
handle onto another to move it. The steps scroll on their own, so the bar under them stays in view.

**Add a step** (or **/** anywhere but in a field) opens the list of steps, by what they are for,
each with what it does and a line of YAML; type to search, then pick with the arrows and
**Enter**. The chips beside it add the steps used most (**Go to**, **Click**, **Type**, **Check
shown**, **AI check**) at once. A step goes after the selected one; **+ step here**, between two
steps (or after the last) on hover, puts it there. The new step opens with what it does. **Add a
test** and **Record** are above the steps.

The steps, as the list names them:

- Go somewhere: **Go to a page**.
- Do something: **Click**, **Type into a field**, **Press a key**.
- Check that it worked: **Check something is shown**, **Check something is not shown**,
  **Check an element's text or state** (shown, checked, enabled, the text it contains or matches,
  how many), **Check the page address (URL)**, **Check the page has no errors** (every test also
  does this at its end), **Check nothing scrolls sideways**.
- AI: **AI check: ask a yes/no question about the page** and
  **AI agent: explore the page and report problems** (only in a tier that allows it).
- Test data: **Delete it after the test (cleanup)**, for something the test made through the
  page.
- More: a step the engine has that the list does not name yet.

A change in one view shows in the other, and a problem the console finds marks its step (or Test
settings) in red. What the builder has no form for (a template call, `repeat`, a step with
`when`, `setup`, `each`…) shows as its YAML, kept as written: a step as one line (**YAML block**,
or its name when the builder knows it) that opens to its text, a part of the file under Test
settings. The builder changes only the lines of the block you edit; the rest of the file,
comments included, stays as it was. An element found by its place on the page (a CSS path) is
marked **fragile**: it breaks when the page changes, so give it a label, role and name, or a test
id when you can.

### Record it on the site

**Record** (above the steps) opens a browser on the console, beside the steps (below them on a
narrow screen): pick an environment and the page to start on. It is the environment's site, signed
in as its test account, at its device's size (a phone environment records taps). What you do there becomes steps
after the selected one: a click is **Click**, typing into a field is one **Type into a field**,
Enter is **Press a key**, an address typed above the screen is **Go to a page**. Hovering a step
outlines its element on the screen.

- **Check mode**: a click on an element asks what to check: it is visible, hidden, has a text, or
  the page's address. **No errors**, **Fits the width** and **AI agent: look for problems** (in
  your words) add their checks.
- **Stop** ends it. A recorded test always ends with **Check the page has no errors**.
- A step after which the app saved something makes the test a writing one: its tier moves off
  smoke (smoke is read-only: it watches prod), a **Delete it after the test (cleanup)** step
  follows so the test cleans up after its runs, and the builder offers `${test.data_title}` for
  what you typed just before.
- A password is never recorded: its block says "a password: not recorded".
- What you create while recording is real data on that environment, and the recording itself is
  not cleaned up.
- It stays on the environment's own site: a link elsewhere is blocked and says so. A guarded
  environment (prod) is not offered: record on staging; the test runs on prod too.
- Not recorded yet: other tabs, file uploads, drag and drop, menus that open on hover, frames from
  another site and the browser's own dialogs. Add those steps by hand or in YAML.
- Recording takes the runner role on that environment. A console records two at once
  (`QA_CONSOLE_RECORDINGS_MAX`) and one per person (a second Record ends the first). One with no
  input for 10 minutes stops, any after 60, and one whose page is closed after a minute.

### A YAML test

- **Try it** opens New run: pick the test and run it on staging. A run is the final word; the
  console's check cannot know everything a branch has.
- A test's page shows its versions. Staging runs the newest; prod runs only the version an operator
  promoted (**Promote to prod**). **New version** changes it; **Delete** (an operator) removes it.

On a developer's own console, a test written here is a file in tests/, to commit as usual.

### An agent test

Its page has the tabs **Overview** (the plan in plain words: steps, screenshots, checks, when it
passes and fails), **SKILL.md** (what the agent reads), **skill.yaml** (the file), **Checks** (its
runs) and, for one kept in the console or the store, **Versions**.

- **Run…** opens New run as an agent check of it.
- **Use as template** starts a new agent test as a copy; **New version…** replaces it with a
  changed skill.yaml; **Download skill.yaml** and **Delete…** are there when they apply.
- In **Versions**, **Promote to prod** makes a version the one prod runs. Staging and local keep
  running the newest.

Old links to **Skills** pages open the same page under **Tests**.

## Write a test with AI

Describe a test in plain words; the AI tries it in a browser and writes the test for you. There
are two places to do it: in the test editor (**Tests** → **New test** → **Write with AI**, see
[New test](#new-test)), where the draft lands in the editor, or as a run of its own:

1. **New run** → **Write a test**.
2. Write what to check, like you would tell a tester: "On a phone, the menu leads to the pricing
   page and its plans are shown".
3. Pick an environment that is not guarded (the test then runs on prod too).
4. Click **Write the test**.

The run's **Test** tab shows the AI's steps as it goes, then the result (**Written**, **Not
possible** or **Not finished**), **Verified** or **Not verified** with why (it runs the new test
once on its own to prove it works), and the test it wrote.

- **Add to tests** adds a verified test (only a verified one). On a team console it is kept in
  the console, like a test written in **Tests**; on a developer's own console it is usually a
  file in tests/, which a developer reads and commits.
- **Write it again** starts over.

When what you ask for is something only a look can tell (the layout, the wording, "nothing looks
broken"), the AI may end the test with an agent step: an AI agent then looks at the page each time
the test runs (see [An agent step](#an-agent-step)).

If **Write a test** is greyed out, this console does not write tests with AI.

## Environments and safety

An environment is one copy of the website, such as staging (for testing) or prod (the live
product). Each has its own QA account: the test user the runs log in as.

### Guarded environments

A guarded environment (a lock icon, **guarded** in the Runs strip) is the live product: its runs
write real data with the shared QA account. Before a run, a retry or a cleanup there, the console
asks you to type its name. **Write a test** never runs on one. On any environment, the console
never deletes data the tests did not create, and never pays or enters card details.

### Roles on a team console

Each role can do everything the one above it can.

| Role | Can |
|---|---|
| viewer | watch runs and CI, read logs, reports and traces (not prod's: they hold login tokens) |
| runner | also start, stop, retry and clean up on environments that are not guarded, and write tests in **Tests** |
| operator | also all of that on guarded environments (prod), start alongside CI, promote and delete tests, and add, change and promote agent tests |

Point at a greyed-out button to see which role it needs; ask whoever runs the console for it. A
developer's own console has no roles: you can do everything.

## CI

CI tests each deploy automatically. **CI** in the sidebar lists its pipelines (only when the
console is connected; if the page asks to connect Bitbucket pipelines, ask whoever runs the
console).

A pipeline's page shows its steps, the log while they run, and each finished step's report:
**Tests** (the failed tests with their errors) and **Log**. Its buttons:

- **Stop** stops it at once, so its tests cannot delete their data: **Clean up** afterwards.
- **Run again**: the same pipeline, testing what is deployed now.
- **Clean up**: as for a run.
- **Watch the run** (a team console that receives CI's runs) opens the live run.
- The small link icon (**Open in Bitbucket**) opens it in Bitbucket.

A CI run also shows in **Runs** with the **CI** tag; its buttons are on its pipeline's page
(**Pipeline #N** at the top). CI and your runs take turns on an environment, since both use the
same QA account. CI's own statuses: **Pending**, **Paused**, **Error**, **Expired**, and **Not
run** for a step.

## Words you will see

| Word | Means |
|---|---|
| Run | One go of tests (or an agent check, or writing a test), with its own page. |
| Test | One scenario in a test file that passes or fails. |
| Step | One action or check inside a test, like "click Sign in". |
| Environment | One copy of the website to test, such as staging or prod. |
| Guarded | An environment that is the live product: it asks for its name first. |
| QA account | The test user the runs log in as; all runs on an environment share it. |
| Profile | A ready-made set of tests to run, such as smoke. |
| Tier | A group of tests by kind, for example smoke (quick, read-only) or regression (creates test data). |
| Worker | One browser running tests; a run uses several at once. |
| Attempt | One try of a test; "attempt 2" is the second. |
| Flaky | Failed, then passed on another attempt. |
| Retry | Running failed or chosen tests again, as a new run. |
| Report, trace | The full test report (**Open report**); a step-by-step recording of one test (**Open trace**). |
| AI check | A step where an AI looks at a screenshot and answers a question. |
| Verdict | The answer to a check (yes, no, unsure); for an agent check, its final pass or fail. |
| Agent check | An AI that uses the website like a tester, following an agent test. |
| Agent test | The plan an AI agent follows: on its own (an agent check) or as a step of a YAML test. Its file is a skill (`skill.yaml`). |
| Agent step | A step of a YAML test that hands the page to an AI agent, which follows an agent test there, or what the step itself tells it to do. |
| Check (in an agent test) | One question the agent answers from a screenshot: **Check 1: …**. |
| Model | The AI that does the work; each costs a different amount. |
| Clean up | Finding and deleting the data a run left behind. |
| CI, pipeline | The automatic tests after each deploy. |
| Role | What you may do on a team console: viewer, runner or operator. |

## When something looks wrong

| You see | What to do |
|---|---|
| A greyed-out button | Point at it: it says why, often which role you need. Ask whoever runs the console. |
| **Agent check** or **Write a test** greyed out in New run | This console does not offer it. Ask whoever runs the console to set it up (it needs an AI key). |
| A run that just waits | The page says why: another run on the environment ("Waits for … to finish"), CI testing it first, or all of the console's run slots busy. It starts by itself; **Remove from queue** cancels it. |
| "The QA account's session has ended", and many tests fail | Someone logged out of the QA account, which ends every session of it, this run's too. Start a new run: it logs in again. Do not log out of the QA account while tests run. |
| "The API is rate-limiting the QA account" | Not a failure: the website asked the tests to slow down, and the run waits and goes on, only slower. Other runs, CI and people logged in as the QA account share this limit. |
| Many steps say **AI did not judge** (or **Agent did not run**) | The AI key is missing, or the run's AI budget or the console's daily AI limit ran out: ask whoever runs the console. Meanwhile judge those screenshots yourself. |
| An AI answer that looks wrong | Click it to see the screenshot the AI saw, and judge it yourself. |
| No report, trace or screenshot links | A force-stopped run has no report. On a team console, prod's reports and traces need the operator role. |
| "No run …" | The console keeps only the newest runs: an old one may have been removed. |
| "The console does not answer" (bottom of the sidebar) | It is down or restarting. Wait a moment; if it stays, tell whoever runs the console. |
