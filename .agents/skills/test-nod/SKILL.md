---
name: test-nod
description: Run an isolated copy of Nod to test a change, reproduce a bug, take screenshots or inspect model calls, tools, logs and the database.
---

# Test Nod

Run `pnpm test-nod start`. The app reloads as you edit. Use synthetic data only. Never add real keys or accounts.

- `pnpm test-nod snapshot -i` shows UI controls. `say "hello"` sends through the API.
- `pnpm test-nod log` shows the timeline. `check` saves screenshots and reports errors.
- `pnpm test-nod help` lists commands and scripted actions. See the [guide](../../../docs/src/content/docs/contribute/test-nod.md) for examples.

Verify the result that matters for your change. The model is scripted. Nod's browser and workspace are unavailable.

Always run `pnpm test-nod stop` when you finish. Screenshots stay on disk.
