# nemo check on every pull request

A GitHub Action that runs [`nemo check`](../docs/guide.md#nemo-check-any-site-no-config) on a
pull request's preview deployment and comments on the pull request with what is broken: error
pages, errors in the console, the site's own failed requests, and pages that scroll sideways on a
phone. No config and no test files. The next run updates the same comment.

```yaml
- uses: miroslaws8/nemo/check@v0
  with:
    url: ${{ steps.deploy.outputs.url }}
```

The comment looks like this:

> ### ❌ nemo check: 2 problems
>
> https://my-app-git-fix-nav.vercel.app · 3 pages on desktop and a phone (Pixel 7)
>
> | Page       | Desktop | Phone (Pixel 7) |
> | ---------- | :-----: | :-------------: |
> | `/`        |   ✅    |       ✅        |
> | `/blog`    |   ❌    |       ✅        |
> | `/pricing` |   ✅    |       ❌        |
>
> **What is wrong**
>
> - `/blog` on desktop: `404 GET /assets/hero.webp`
> - `/pricing` on a phone (Pixel 7): `The page is 96px wider than the window (412px), so it scrolls sideways.`
>
> 4 of 6 checks passed · [HTML reports](#)
>
> <sub>Checked by [nemo](https://github.com/miroslaws8/nemo) · `npx nemo-qa check https://my-app-git-fix-nav.vercel.app`</sub>

With no problems it is a heading and the counts, the table folded. The same Markdown goes to the job's summary
on every run, pull request or not. The comment's report link opens the artifact
`nemo-check-report`: `nemo-check.html`, one self-contained file with every page's screenshot on
each device (send it to anyone; it loads nothing from the network), and Playwright's HTML reports
with traces.

## Permissions

The job needs `pull-requests: write` to comment (and `contents: read`, which a `permissions`
block otherwise takes away). Without it, or on a pull request from a fork (whose token is
read-only), the action warns and leaves the outcome in the job summary; it does not fail for that.

## Vercel

Vercel's GitHub integration reports each preview as a GitHub deployment, so run on
`deployment_status`. The action finds the pull request from the deployed commit.

```yaml
# .github/workflows/nemo-check.yml
name: nemo check
on: deployment_status

permissions:
  contents: read
  pull-requests: write

jobs:
  check:
    # Previews only, once they are ready.
    if: >-
      github.event.deployment_status.state == 'success' &&
      !startsWith(github.event.deployment.environment, 'Production')
    runs-on: ubuntu-latest
    steps:
      - uses: miroslaws8/nemo/check@v0
        with:
          url: ${{ github.event.deployment_status.target_url }}
```

nemo checks what anyone can open: a preview behind Vercel's Deployment Protection (Vercel
Authentication) shows a sign-in page to it.

## Netlify

Deploy the preview in the workflow and check the URL it prints, e.g. with
[`nwtgck/actions-netlify`](https://github.com/nwtgck/actions-netlify):

```yaml
# .github/workflows/preview.yml
name: Preview
on: pull_request

permissions:
  contents: read
  pull-requests: write
  deployments: write

jobs:
  preview:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm run build
      - id: deploy
        uses: nwtgck/actions-netlify@v3
        with:
          publish-dir: ./dist
          github-token: ${{ secrets.GITHUB_TOKEN }}
          alias: deploy-preview-${{ github.event.number }}
        env:
          NETLIFY_AUTH_TOKEN: ${{ secrets.NETLIFY_AUTH_TOKEN }}
          NETLIFY_SITE_ID: ${{ secrets.NETLIFY_SITE_ID }}
      - uses: miroslaws8/nemo/check@v0
        with:
          url: ${{ steps.deploy.outputs.deploy-url }}
```

Any other host works the same way: give `url` the address the deploy step printed.

## Badge

`badge: true` keeps a `nemo check | passing` badge (or `3 problems`, red; `failed`, grey, when the
check could not run) for your README. On each push to the default branch the action commits
`nemo-check.json` (a [shields.io endpoint](https://shields.io/badges/endpoint-badge)) and
`nemo-check.svg` (the same badge, no shields.io) to the branch `nemo-badges` (`badge-branch`),
through GitHub's API: no checkout, and the branch is made with no history when it is missing.
Pull requests never touch it. It needs `contents: write` (else a warning). The job summary shows
the line to paste:

```yaml
# .github/workflows/nemo-check-main.yml
name: nemo check (main)
on:
  push:
    branches: [main]

permissions:
  contents: write

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: miroslaws8/nemo/check@v0
        with:
          url: https://your-site.com
          badge: true
```

```markdown
![nemo check](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/<owner>/<repo>/nemo-badges/nemo-check.json)
```

raw.githubusercontent.com serves a public repository's files only: a private one uses the SVG
from its own pages or docs instead. A commit made with the job's token starts no workflow.

## Inputs

| Input              | Default              | What it does                                                                               |
| ------------------ | -------------------- | ------------------------------------------------------------------------------------------ |
| `url`              | (required)           | the start page: the preview's address                                                      |
| `pages`            | `10`                 | how many pages, the start page included (1–50)                                             |
| `device`           | `Pixel 7`            | the phone the phone run emulates (a Playwright device Chromium runs)                       |
| `phone`, `desktop` | `true`               | `false` leaves that run out                                                                |
| `comment`          | `true`               | comment on the pull request; `false`: the job summary only                                 |
| `fail-on-problems` | `true`               | fail the step when a page has a problem; `false`: a warning                                |
| `version`          | the action's release | the `nemo-qa` version to run, e.g. `latest`                                                |
| `pull-request`     |                      | the pull request to comment on, when the event names none and its commit is on no open one |
| `artifact-name`    | `nemo-check-report`  | the reports' artifact (change it when one job checks two sites)                            |
| `github-token`     | `github.token`       | the token that comments                                                                    |

A check that cannot run (the start page does not load, a bad input) fails the step whatever
`fail-on-problems` says, and its comment says why.

## Outputs

| Output            | What it is                                                                          |
| ----------------- | ----------------------------------------------------------------------------------- |
| `problems`        | how many page-and-device checks have a problem (empty when the check could not run) |
| `ok`              | `true` when every page passed on every device                                       |
| `report-artifact` | the URL of the artifact with the HTML reports                                       |

## What it runs

Node 22, `npx nemo-qa install-browsers --with-deps` (Chromium, and its system packages on Linux),
then `npx nemo-qa check <url> --report … --json … --markdown …` in a folder of the runner's own, so nothing
lands in your checkout. Run the same check on your machine:

```bash
npx nemo-qa install-browsers
npx nemo-qa check https://your-preview.example.com
```
