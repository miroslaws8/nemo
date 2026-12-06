# Jira and ClickUp: filing failures as issues

A failure the console found can become an issue in **Jira** or a task in **ClickUp**. The
console drafts it from the run: the title, the error, the failed step, the environment and the
commit, a link back to the run and the failure's screenshot. A person reads the draft, edits it
if needed and presses **Create**.

Nothing reaches a tracker without that click: the console never files on its own, and CI never
files anything. Filing the same bug twice is hard too: the console finds the issue it already
filed for a failure and offers to add a comment to it instead.

This page sets it up step by step. For a list of every setting and rule, see
[Guide → Issue trackers](guide.md#issue-trackers).

- [How it works](#how-it-works)
- [Jira](#jira)
- [ClickUp](#clickup)
- [Set the format](#set-the-format)
- [File an issue from a run](#file-an-issue-from-a-run)
- [Duplicates](#duplicates)
- [Who may do what](#who-may-do-what)
- [When something goes wrong](#when-something-goes-wrong)

## How it works

```
a failed run ──► draft (filled from the run, editable) ──► Create ──► Jira issue / ClickUp task
                    ▲                                                  ├ the failure's screenshot
                    └── the format on the Trackers page                └ the label qa-… (to find it again)
```

- **One bot account files every issue.** Make a separate account for the console (for example
  `qa-bot@your-company.com`), not a person's. The placeholder `${created_by}` writes the name of
  the person who pressed **Create** into the issue.
- **The token stays on the console.** It is read from the console's settings and never reaches
  the web app, a run, a log line or the audit log.
- **The screenshot is the only file that goes with an issue.** Traces, reports and the rest of
  the run's files never leave the console.
- **Each console keeps its own format** (and its record of filed issues) in its data folder. The
  team's console and a developer's Mac do not share them.

You can set up Jira, ClickUp or both. With both, the run page offers **File an issue ▾ → In Jira /
In ClickUp**.

## Jira

Jira Cloud (`*.atlassian.net`). The console talks to Jira's REST API v3 as the bot account.

### 1. A bot account and its permissions

1. Invite the bot account to your Atlassian site with access to Jira.
2. In every project the console files into, give it these project permissions (Project settings →
   People, or the project's permission scheme):

   | Permission | What the console does with it |
   |---|---|
   | Browse Projects | lists the projects, finds an open issue for a failure |
   | Create Issues | files the issue |
   | Add Comments | adds a comment to an issue already filed for the failure |
   | Create Attachments | attaches the failure's screenshot |

3. **Put the Labels field on the create screen** of the issue type you will file (Project settings
   → Issue types → the type → its create screen, or the screen scheme). The console marks every
   issue with a label (`qa-…`) to find it again, and Jira refuses a field its screen does not
   show. The Trackers page tells you when the field is missing.

### 2. An API token

Sign in as the bot account and create a token at
[id.atlassian.com → Security → API tokens](https://id.atlassian.com/manage-profile/security/api-tokens)
(**Create API token**). Copy it: Atlassian shows it once.

### 3. The console's settings

Add the three settings to the console: the project's git-ignored `.env` for a console on your
machine, the console's secrets for a server console (see
[Deploying on Kubernetes](../console/deploy/README.md)).

```bash
QA_CONSOLE_JIRA_URL=https://your-site.atlassian.net   # the site; https (http only for 127.0.0.1 / localhost)
QA_CONSOLE_JIRA_EMAIL=qa-bot@your-company.com         # the bot account's email
QA_CONSOLE_JIRA_TOKEN=ATATT3x…                        # its API token
```

All three, or none: with only some of them, the console does not start and says what is
missing. Restart the console (`npx nemo console`) and go on to [Set the format](#set-the-format).

## ClickUp

The console talks to ClickUp's API v2 as a bot user. In ClickUp a **list** plays the part of a
Jira project, and there is no issue type.

### 1. A bot user

1. Invite a separate user for the console (a member, not a guest) to your workspace.
2. Give it access to the spaces, folders or lists the console files into. The Trackers page offers
   every list this user can reach.

### 2. A personal API token

Sign in as the bot user, open **Settings → Apps** and press **Generate** under **API Token**. The
token starts with `pk_`.

### 3. The console's setting

```bash
QA_CONSOLE_CLICKUP_TOKEN=pk_…   # the bot user's personal API token
```

Restart the console and go on to [Set the format](#set-the-format).

## Set the format

The format says where issues go and what each field holds. An operator sets it once per tracker.

1. Open **Trackers** in the sidebar. Each tracker has a card that shows how far it is set up:
   **Not set up** (the console has no settings for it), **Connected · no format yet** or
   **Ready · files to EDU** (the project or list it files to).
2. Open the card and pick:
   - **Jira:** the **Project**, then the **Issue type** (Bug, Task…);
   - **ClickUp:** the **List**, shown as `Space / Folder / List`.
3. The page reads the fields from the tracker, required ones first. Fill in what each should hold.
   A text field takes plain text and `${…}` placeholders, and the page lists them all.
   For example:

   | Field | Value |
   |---|---|
   | Summary (Jira) / Task name (ClickUp) | `[${env}] ${title}` |
   | Description | see below |
   | Priority, components, assignees… | pick a value, or leave the field empty |

   ```markdown
   **What failed:** ${problem}

   - **Environment:** ${env}, commit `${commit}` on `${branch}`
   - **Test:** ${test.title} (`${test.file}:${test.line}`)
   - **Step:** ${step.title}
   - **Run:** ${run.url}

   Filed from the QA console by ${created_by}.
   ```

   A description is Markdown (headings, bold, lists, links, code). Jira gets it as its own rich
   text; ClickUp gets it as Markdown.
4. Choose whether to **Attach the screenshot** by default. A person can still leave it out of a
   single issue.
5. Press **Preview**. It fills the format from a failure of a recent run and shows the issue as
   it would be filed, label and screenshot included. Preview sends nothing to the tracker.
6. Press **Save**. The console refuses a format with an unknown placeholder (a typo such as
   `${test.titel}`), a required field left empty, or a Jira create screen without Labels.

### Placeholders

| Placeholder | What it holds |
|---|---|
| `${title}` | the proposed title: the failed test's, or the agent check's |
| `${problem}` | the first line of the error, or the reason the agent gave |
| `${env}` | the environment the run tested (staging, prod) |
| `${branch}` | the branch the run tested; empty when it ran the working tree |
| `${commit}` | the first 7 characters of the commit; empty without one |
| `${run.id}` | the run's id in the console |
| `${run.url}` | a link to the run; empty on a console on your machine |
| `${started_by}` | who started the run; empty where nobody signs in |
| `${created_by}` | who files the issue; empty where nobody signs in |
| `${test.title}`, `${test.suite}`, `${test.file}`, `${test.line}` | the failed test (the first of a group); empty for an agent check |
| `${step.title}` | the step that failed |
| `${failure.cause}` | the first line of the error |
| `${failure.message}` | the full first error message |
| `${failure.locator}` | the element the error names |
| `${failure.tests}` | one line per test that failed this way: `- title (file)` |
| `${failure.count}` | how many tests failed this way |
| `${agent.skill}`, `${agent.model}` | the skill and the model of an agent check |
| `${agent.check}`, `${agent.verdict}` | the question of the agent's failed check and its answer |

`${title}` and `${problem}` work for both test failures and agent checks, so one format serves
both.

## File an issue from a run

1. Open a finished run. On the **Summary** tab, **What failed** lists each cause with an
   **Issue in Jira** button (or **Issue in ClickUp**, or **File an issue ▾** with both trackers).
   For an agent check, the button sits beside each failed look (or beside the check itself, when
   it failed without one).
2. The draft opens with every field filled from the run. Edit anything. A required field left
   empty is marked, and **Create** waits for it. A Jira summary is cut to 255 characters (Jira's
   limit), and the draft shows it exactly as it will be sent.
3. Keep or drop the screenshot with **Attach the screenshot**.
4. Press **Create**. The button gives way to the issue's key (`EDU-1423 ↗`), and everyone who may
   read the run sees it there, after a reload too.

Pressing **Create** twice files one issue. If the tracker refuses the screenshot, the issue is
still filed and the draft says the image was not attached. If **Create** fails, the draft asks
the tracker again before you may press it once more, because the tracker may have made the
issue anyway.

## Duplicates

Each failure gets a label: `qa-` and 12 hex characters, made from *what* failed (the test and the
error), not from the run or the environment. The same bug on staging and on prod gets the same
label. The issue carries it as a Jira label or a ClickUp tag.

When a draft opens, the console asks the tracker for an **open** issue with that label in the
format's project or list. If it finds one, the draft offers:

- **Add a comment to EDU-7:** where the bug was seen again (the environment, the commit, a link to
  the run) and the screenshot;
- **Create a new one anyway**, beside it.

Once that issue is closed (in Jira, its status is in the *Done* category), the next failure files
a new one.

## Who may do what

On a server console, filing takes the role that acting on the run's environment takes: a
**runner** on staging, an **operator** on prod. Anyone may look at the Trackers page, but only an
operator may change a format. Where your role is not enough, the button is greyed out and says
why. On a console on your machine nobody signs in, so you may do everything.

## When something goes wrong

| What you see | What to do |
|---|---|
| The console does not start: a Jira setting is missing | Set all three `QA_CONSOLE_JIRA_*`, or none. |
| The card says **Not set up** | The console has no settings for this tracker: add them and restart it. |
| The project list is empty, or a project is missing | The bot account cannot browse it: give it **Browse Projects** there. In ClickUp, share the space or list with the bot user. |
| *Add the Labels field to the … create screen* | Put **Labels** on that issue type's create screen in Jira (see [Jira](#jira), step 1). |
| Jira answers 401 | The email and the token do not match, or the token was revoked: make a new one. |
| Jira answers 403 when filing | The bot account lacks **Create Issues** (or **Add Comments**, **Create Attachments**) in that project. |
| *The screenshot was not attached* | The issue was filed. The bot lacks **Create Attachments**, or the tracker refused the file size. |
| ClickUp answers *Token invalid* | Make a new personal token for the bot user and update `QA_CONSOLE_CLICKUP_TOKEN`. |
| A Jira field is refused when filing | The field is not on the create screen, or its value is not one Jira allows: fix it in the format and **Preview** again. |
