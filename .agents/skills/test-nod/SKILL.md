---
name: test-nod
description: Run an isolated copy of Nod to test a change, reproduce a bug, take screenshots or inspect model calls, tools, logs and the database.
---

# Test Nod

Run `pnpm test-nod start`. The app reloads as you edit. Use synthetic data. Never write a key into a command, a file or your report.

A plain start is enough for most changes. Add an option only when the change needs it:

- `--full` adds Nod's real browser and workspace. It needs a Mac and about 35 seconds. The first one in each release also downloads 1.6 GB.
- `--model openai` uses a real model with the key in the owner's shell. It costs them money, so use it only when they ask for a real model.

If the owner asks to test with a real account, run `pnpm test-nod connect gmail`. It opens a sign-in page in their browser and waits while they sign in. Never sign in for them. Confirm an action on that account only if they asked for that action. Keep the account's content out of files, commits and your report.

- `pnpm test-nod snapshot -i` shows UI controls. `say "hello"` sends through the API.
- `pnpm test-nod log` shows the timeline. `check` saves screenshots and reports errors.
- `pnpm test-nod help` lists commands and scripted actions. See the [guide](../../../docs/src/content/docs/contribute/test-nod.md) for examples.

Verify the result that matters for your change. Without `--model`, the model is scripted. Without `--full`, Nod's browser and workspace are unavailable. `stop` disconnects any account. If it can't, tell the owner which one.

Always run `pnpm test-nod stop` when you finish. Screenshots stay on disk.
