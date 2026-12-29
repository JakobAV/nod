---
name: test-nod
description: Run Nod, test or verify a change in the running app, reproduce a bug, debug, take screenshots, or read what Nod does inside (model calls, prompts, tool runs, server logs, errors, crashes, database). Starts a hidden test copy of Nod in seconds, with made-up data and no real keys or accounts, and deletes it afterwards. Use it whenever you would start, open or inspect Nod.
---

# Test Nod

```sh
pnpm test-nod start          # a hidden, clean copy of this checkout
pnpm test-nod say "hello"    # send a message and see everything Nod did with it
pnpm test-nod log            # read every log in one timeline; -f streams it, m7 opens model call m7
pnpm test-nod snapshot -i    # use the app like a person: open /tasks, click @e3, fill, press
pnpm test-nod check /usage   # three screenshots, and every error since the last check
pnpm test-nod stop           # delete it
```

`pnpm test-nod help` lists every command, and how to make the scripted model run a tool or ask for approval.

1. **Start** it once and keep editing. It reloads by itself, and commands wait until it's back.
2. **Try** what your diff changes, the way a person would. Then try what could break: go back, reload, leave a field empty, do it twice.
3. **Read** the log after each step, not only when something fails. It shows what really happened.
4. **Look** at the screenshots. `check` finds errors, but not a wrong layout or a wrong result.
5. **Stop** it when you finish, also when something failed.

In your report, say what you tried, what you saw and what you couldn't check. A test Nod can't show how a real model behaves, and Nod's own browser and workspace don't run in it. Never add a real key or account.

`fill` with an empty text doesn't always reach the app, so clear a field with key presses. More: [Test Nod](../../../docs/src/content/docs/contribute/test-nod.md).
