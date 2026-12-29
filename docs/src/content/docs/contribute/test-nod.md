---
title: Test Nod
description: Run a hidden copy of Nod from your checkout, see everything it does, and delete it. It can also run Nod's real browser and workspace, a real model and real accounts.
sidebar:
  order: 1
---

Use a test copy of Nod to try a change or reproduce a bug. It runs the desktop app from your checkout. By default a scripted model answers, so you can inspect the model calls, tool runs and server log without a provider key or a connected account.

## Start a test copy

In a new checkout, install the app and desktop dependencies. The first start also prepares PostgreSQL and Electron.

```sh
pnpm install --frozen-lockfile
pnpm --dir desktop install --frozen-lockfile
pnpm test-nod start
pnpm test-nod say "hello"
```

```mermaid
flowchart LR
  you([You or an agent]):::accent -- say, click, open --> nod[Test Nod]
  nod -- each request --> model[Scripted or real model]:::muted
  nod --> log[Timeline]
  model --> log
  log -- log, check --> you
```

## Choose what runs

A plain `start` suits most changes. Add an option when your change needs more, or use both together.

| To test                                 | Start it with                        | Ready in about |
| --------------------------------------- | ------------------------------------ | -------------- |
| The app and server                      | `pnpm test-nod start`                | 8 seconds      |
| Nod's own browser and workspace as well | `pnpm test-nod start --full`         | 35 seconds     |
| How a real model behaves                | `pnpm test-nod start --model openai` | 8 seconds      |

### Run the full Nod

`--full` starts Nod's [private computer](/how-it-works/sandbox-and-browser/): a virtual machine with the workspace and browser containers. It runs only on a Mac.

The first full start for each release downloads the released runtime pack (1.6 GB) to `~/.cache/nod/runtime` and verifies it. All your checkouts share it. Packs from older releases stay there, so delete that folder when you need the space and no full test Nod is running. The app and server come from your checkout, but the container images come from the latest release. To test a change to an image, [build the app](/deploy/desktop-app/#build-the-app).

### Use a real model

`--model` connects a model as Settings does. It reads the key from your shell, from the variable for that provider, such as `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`.

| Option                              | Model                                                   |
| ----------------------------------- | ------------------------------------------------------- |
| `--model openai`                    | Nod's default for that provider                         |
| `--model openai/<model>`            | The one you name                                        |
| `--model http://127.0.0.1:11434/v1` | A [local server](/connect/local-models/), without a key |

The timeline shows the tokens and cost of each call. The test copy has a $5 spending limit, and the provider bills your account. The key stays encrypted in the test database until `stop` deletes it. The timeline leaves it out.

### Connect a real account

A test copy starts without accounts. To test an app with a real one, connect it while the copy runs.

```sh
pnpm test-nod connect gmail
```

This opens Nod's sign-in page in your browser. Read how your data travels, select **Continue to Gmail** and sign in. The command waits until the account is connected. It works for the apps in [**Apps**](/connect/apps/), such as `googlecalendar`, `slack` or `linear`.

Use a test account if you have one. Nod can act on the account you connect, and the timeline, database and screenshots can show its content.

`stop` and `restart` disconnect the account before they delete the copy. Some services can't revoke access automatically, and a crashed copy can't disconnect anything. The command then names the accounts, so you can remove the access in their settings.

The copy doesn't use the connections of your own Nod. Those depend on a private key that only your Nod can unlock.

## Commands

`pnpm test-nod help` lists the commands and available pages.

| To                                            | Run                           |
| --------------------------------------------- | ----------------------------- |
| Start or reuse a copy                         | `pnpm test-nod start`         |
| Send a message through the API                | `pnpm test-nod say "hello"`   |
| Read the last 60 entries                      | `pnpm test-nod log`           |
| Check if the app is ready                     | `pnpm test-nod status`        |
| Stream the timeline                           | `pnpm test-nod log -f`        |
| Inspect a model call                          | `pnpm test-nod log m7`        |
| Query its database                            | `pnpm test-nod db "select …"` |
| Connect an app with your account              | `pnpm test-nod connect gmail` |
| Inspect the app with `agent-browser`          | `pnpm test-nod snapshot -i`   |
| Take screenshots of a page and fail on errors | `pnpm test-nod check /usage`  |
| Start again with a clean one                  | `pnpm test-nod restart`       |
| Delete it, except the screenshots             | `pnpm test-nod stop`          |

Use `snapshot -i`, `click @e3`, `fill` and `press` to test the message box. The `say` command sends a request directly to the API.

Use `check` without a path to capture the current screen. A path opens that page first. Inspect the screenshots to check the layout. The command fails on page errors, failed requests (including HTTP 400 and 500 responses), failed tools, failed turns and server errors since the last check.

For scripts, use `pnpm -s test-nod status --json`. The `start`, `restart`, `say`, `check` and `stop` commands also accept `--json`. A failed tool makes `say` exit with an error even if the turn finished. A turn that needs input returns `waiting`. A cancelled turn or a timeout returns a nonzero exit code.

## Edit while it runs

The app reloads web changes. Server and desktop changes restart the app with its data. If a desktop UI build fails, fix the file and save it to start a new build.

Use `restart` to delete the data and start again. It keeps the previous options unless you supply new ones. Use `restart --onboarding` to test setup. Use `stop` and then `start` to return to the default options.

## What the timeline holds

The timeline combines messages, turns, model calls and tool runs with the server, desktop and PostgreSQL logs. It also shows failed requests, page errors, downloads and crashes. Only the test copy includes redacted error stacks in the terminal.

Use `log errors` to see errors or `log <text>` to filter the timeline. Use `log --json` for one JSON object per entry. The log stays available after a crash until you run `stop` or `restart`.

## Make the scripted model act

Without `--model`, a scripted model repeats your message unless it starts with one of these prefixes.

| Message starts with | What happens                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| `call: <code>`      | Nod runs a tool as if you had asked, such as `call: tools.nod({ action: 'schedule_list', args: {} })` |
| `ask: <code>`       | The same, but the trust check says no, so Nod asks for approval if the action needs it                |
| `slow:`             | The reply takes about 20 seconds, so you can test **Stop**                                            |

### Try an approval

Start with a clean copy. Ask Nod to create a schedule and check how many schedules it saved.

```sh
pnpm test-nod say "ask: tools.nod({
  action: 'schedule_create',
  args: {
    title: 'Water the plants',
    prompt: 'Remind me to water the plants',
    kind: 'recurring', cron: '0 9 * * *', timeZone: 'UTC'
  }
})"
pnpm test-nod db "select count(*) from schedules"
pnpm test-nod snapshot -i
```

The turn waits and the count stays at zero. Select **Confirm** in the app and repeat the query. The count increases to one. A read such as `schedule_list` can run without approval.

## What keeps it separate

- **Your Nod isn't touched.** Each checkout has its own test Nod, with its own profile, database, home and downloads folder.
- **No real keys or accounts by default.** It never reads a `.env` file. From your shell it takes only the key for the provider you name with `--model`. It has only the accounts you connect to it.
- **It stays out of your way.** On a Mac the window is invisible, never takes focus and isn't in the Dock. The test copy suppresses native dialogs and notifications. It logs external links. Add `--show` to `start` to see the window.
- **It cleans up.** `stop` removes every process and file except the screenshots, also after a crash.

## What it can't tell you

| Question                          | Use                                                                                 |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| Will my change stay working?      | An [end-to-end test](/contribute/checks-and-tests/#end-to-end-tests), which CI runs |
| How good are the model's answers? | The [evals](/contribute/evals/)                                                     |

On Linux the window is visible and `--full` isn't available. It doesn't run on Windows. There, use a [fresh development profile](/deploy/desktop-app/#build-the-app).

## For coding agents

Agents follow the [`test-nod` skill](https://github.com/n8n-io/nod/blob/main/.agents/skills/test-nod/SKILL.md), which `AGENTS.md` points to. If yours doesn't find it, ask it to read that file first.
