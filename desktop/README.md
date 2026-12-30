# Nod desktop

The Electron app packages Nod for Mac, Windows and Linux (Flatpak preview). It starts the server, web app, workspace and browser inside a private virtual machine.

- [Install the desktop app](../docs/src/content/docs/get-started/install-desktop.mdx)
- [Desktop app internals](../docs/src/content/docs/deploy/desktop-app.mdx): what runs locally, data locations, updates and limits
- [Desktop releases](../docs/src/content/docs/contribute/desktop-releases.mdx): how a version is built, signed and published

```sh
pnpm install --frozen-lockfile
pnpm --dir desktop install --frozen-lockfile
pnpm run desktop:prepare
pnpm run build
pnpm run desktop:test
pnpm run desktop:dev       # unpackaged run on your own profile, reloads as you edit
pnpm test-nod start       # hidden run with made-up data and a scripted model
pnpm run desktop:build     # app, DMG and runtime pack in dist/desktop
```

To test a change, use a [test Nod](../docs/src/content/docs/contribute/test-nod.md). On Windows, where it doesn't run, set `NOD_DESKTOP_USER_DATA` to a new directory before `desktop:dev`.
