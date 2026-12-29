---
title: Test Nod
description: Run a hidden copy of Nod from your checkout, see everything it does, and delete it, with no key, account or data of your own.
sidebar:
  order: 1
---

A test Nod is a copy of the desktop app that runs from your checkout, hidden, with made-up data and a scripted model. Use it to see a change working, reproduce a bug or find out what Nod does inside.

The short version: run `pnpm test-nod start`, then `pnpm test-nod say "hello"`. You see the model calls, tool runs and server log for that message. `pnpm test-nod stop` deletes it all.

```mermaid
flowchart LR
  you([You or an agent]):::accent -- say, click, open --> nod[Test Nod]
  nod -- each request --> model[Scripted model]:::muted
  nod --> log[One timeline:<br/>every log, in order]
  model --> log
  log -- log, check --> you
```

## Commands

`pnpm test-nod help` lists every command. These are the ones you use most:

| To                                                | Run                           |
| ------------------------------------------------- | ----------------------------- |
| Start one, in 5 to 8 seconds                      | `pnpm test-nod start`         |
| Send a message and see everything Nod did with it | `pnpm test-nod say "hello"`   |
| Read every log in one timeline                    | `pnpm test-nod log`           |
| Stream it                                         | `pnpm test-nod log -f`        |
| Open a model call: messages, tools and reply      | `pnpm test-nod log m7`        |
| Query its database                                | `pnpm test-nod db "select …"` |
| Use the app, with any `agent-browser` command     | `pnpm test-nod snapshot -i`   |
| Take screenshots of a page and fail on errors     | `pnpm test-nod check /usage`  |
| Start again with a clean one                      | `pnpm test-nod restart`       |
| Delete it, except the screenshots                 | `pnpm test-nod stop`          |

The first start in a new checkout takes longer, because it unpacks PostgreSQL and Electron.

## Edit while it runs

An edit under `src/web` shows in about a second. An edit to server or desktop code restarts the app and keeps its data. Commands wait until it's back.

## What the timeline holds

Messages, turns, model calls, tool runs, the server, desktop and PostgreSQL logs, refused requests, page errors, downloads and crashes. A server error shows its cause, with the file and line.

`log errors` shows only errors, any other text filters the timeline, and `--json` prints it uncut. The log still works after a crash.

## Make the scripted model act

It repeats your message back, unless the message starts with one of these:

| Message starts with | What happens                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| `call: <code>`      | Nod runs a tool as if you had asked, such as `call: tools.nod({ action: 'schedule_list', args: {} })` |
| `ask: <code>`       | The same, but the trust check says no, so Nod asks for approval if the action needs it                |
| `slow:`             | The reply takes about 20 seconds, so you can test **Stop**                                            |

## What keeps it separate

- **Your Nod isn't touched.** Each checkout has its own test Nod, with its own profile, database, home and downloads folder.
- **No real keys.** It gets none from your shell or a `.env` file. Never add one, or a real account.
- **It stays out of your way.** On a Mac the window is invisible, never takes focus and isn't in the Dock. Dialogs, notifications and links go to the log. Add `--show` to `start` to see the window.
- **It cleans up.** `stop` removes every process and file except the screenshots, also after a crash.

## What it can't tell you

| Question                          | Use                                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Will my change stay working?      | An [end-to-end test](/contribute/checks-and-tests/#end-to-end-tests), which CI runs                         |
| Does it work with a real model?   | The [manual acceptance harness](/contribute/checks-and-tests/#manual-acceptance-harness), with your own key |
| How good are the model's answers? | The [evals](/contribute/evals/)                                                                             |

Nod's own browser and workspace don't run in it. On Linux the window is visible, and it doesn't run on Windows. There, use a [fresh development profile](/deploy/desktop-app/#build-the-app).

## For coding agents

Agents follow the [`test-nod` skill](https://github.com/n8n-io/nod/blob/main/.agents/skills/test-nod/SKILL.md), which `AGENTS.md` points to. If yours doesn't find it, ask it to read that file first.
