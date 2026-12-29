---
name: throwaway-nod
description: Run a throwaway Nod, use it and read everything it does. Starts a hidden desktop app with a scripted model, streams its model calls, tool runs, server log, requests and crashes, reloads as you edit, takes screenshots and deletes itself. Use after changing Nod, to reproduce a bug, to see what the model receives, or to take screenshots. It has no real keys, accounts or data, so never test on the owner's own Nod.
---

# Throwaway Nod

```sh
pnpm throwaway start          # a hidden Nod, past setup, in about 5 seconds
pnpm throwaway say "hello"    # send a message, wait, and see everything Nod did
pnpm throwaway log            # everything so far, from every log, in order
pnpm throwaway check /usage   # wide, narrow and dark screenshots, and every error since the last check
pnpm throwaway restart        # a clean one
pnpm throwaway stop           # quit it and delete it; only the screenshots stay
```

Edit while it runs. Changes under `src/web` show up in about a second, and changes to server or desktop code restart the app with its data. Commands wait for the restart. Each checkout has its own Nod.

## Use it like a person

Any other command goes to agent-browser: `open /tasks`, `snapshot -i`, `click @e3`, `fill`, `press`, `eval`. Work out what to try from your diff, then also try going back, reloading and an empty field. Look at the screenshots: `check` finds errors, not a wrong layout or a wrong result. Always `stop` when you finish, also when something failed.

## Read everything

- `log -f` streams it, until you stop it. Run it in the background.
- `log errors`, `log postgres` or `log <any text>` filters it. `--json` prints it uncut.
- `log m7` opens model call `m7`: every message, the tools and the reply, with a file that holds the full request.
- `db "select status, error from turns"` queries its database.

## Make the scripted model act

It repeats your message back, unless the message starts with:

- `call: <code>` runs any Nod tool as if the owner had asked for it, such as `say "call: tools.nod({ action: 'schedule_list', args: {} })"`.
- `ask: <code>` does the same, but Nod asks for approval first.
- `slow:` takes about 20 seconds to answer, so you can test Stop.

## Limits

- Nothing here shows how a real model behaves. Never add a real key or account.
- Nod's own browser and workspace aren't available.
- `fill` with an empty text doesn't always reach the app. Clear a field with key presses.
- `start --onboarding` stops at setup. `start --show` shows the window, only when the user wants to watch.
- It runs on macOS and Linux. On Linux the window is visible.
