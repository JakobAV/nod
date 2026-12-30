---
title: Troubleshooting
description: Fix common problems with a source install, the desktop app, model and app connections, channels and scheduled tasks.
sidebar:
  order: 5
---

This page lists common problems, why they happen and how to fix them. Headings match the error message where Nod shows one.

If your problem isn't here, [report a bug with a diagnostic report](#report-a-bug-with-a-diagnostic-report).

## Install from source

### Use Node.js 24.21.0 or newer.

`pnpm start` checks your Node.js version first. Install Node.js 24.21.0 or newer, then run `pnpm start` again.

### Docker errors on start

Docker isn't running, or Compose is too old. Start Docker (on a Mac, open Docker Desktop) and check that `docker compose version` reports v2.

### the --chmod option requires BuildKit

Docker cannot build the workspace and browser images when BuildKit is unavailable or disabled. A missing Buildx plugin can cause this error. Docker Desktop includes it. Other setups, such as Colima with a Homebrew Docker CLI or a Linux package without `docker-buildx-plugin`, need it installed separately. [Install Buildx](https://github.com/docker/buildx#installing) and check that `docker buildx version` prints a version.

If `DOCKER_BUILDKIT=0` is set in your environment, remove it or set it to `1` to enable BuildKit. Then run `pnpm start` again.

### NOD_POSTGRES_PASSWORD is missing a value

You ran `docker compose` yourself before Nod created the database password. Run `pnpm start` from the repository root. It generates `NOD_POSTGRES_PASSWORD`, starts the containers, and starts Nod.

### Configure NOD_VAULT_KEY in server settings before saving a connection.

Nod has no key to encrypt saved credentials. Local macOS and Linux web installs normally create a protected key automatically. Other server configurations need an explicit key. If saved encrypted data exists, restore its original key instead of generating a new one. For a fresh server only, add a key to `.env`, then [apply the configuration](/deploy/configuration/#apply-configuration-changes).

```sh title="Terminal"
sed -i.bak "s|^NOD_VAULT_KEY=.*|NOD_VAULT_KEY=$(openssl rand -base64 32)|" .env && rm .env.bak
```

Keep a copy of the key somewhere safe. Saved credentials can't be read without it.

### The port is in use

Another program uses port `4310`. Set another `PORT` in `.env` and [apply the configuration](/deploy/configuration/#apply-configuration-changes). Update your browser address and any SSH tunnel to match. A direct source install also needs database port `54329` on `127.0.0.1`; the self-hosting stack keeps its database port private.

### This host is not permitted.

When `NOD_PUBLIC_URL` is set to an HTTPS or remote address, Nod answers only at that exact host. A request for any other host gets this error, including `127.0.0.1`, `localhost`, or a reverse proxy that changes the `Host` header. When `NOD_PUBLIC_URL` is an HTTP loopback origin (such as the Docker default `http://localhost:4310`) or is unset, Nod accepts `localhost`, `127.0.0.1` and `[::1]` on that port.

Open Nod at the configured address, and make sure a reverse proxy passes the public `Host` header through unchanged. To use another address, change `NOD_PUBLIC_URL` and [apply the configuration](/deploy/configuration/#apply-configuration-changes). Nod accepts one remote address at a time.

### You lost the access link

For a local source install without `NOD_AUTH_TOKEN`, Nod prints a link with `#access=` when it starts, and your browser keeps the cookie. To get a new link, delete `access-key` in your data folder (`.local/` by default) and restart. A server configured with `NOD_AUTH_TOKEN` prints its address without that link; use its configured token, or follow [Rotate access](/deploy/server-operations/#rotate-access).

## Desktop app

### The window opens but does not respond

You can type in chat while Nod prepares the 3D avatars in a separate worker. If the worker cannot draw an avatar or does not respond for 10 seconds, Nod uses the brand mark or the bot's first letter. You do not need to restart Nod.

On Windows, right-click the Nod icon in the taskbar notification area and select **Report bug…**. The form opens in a separate window even if chat stops responding. If the tray menu also stops responding, [report the problem](#report-a-bug-with-a-diagnostic-report) when Nod responds again. Include the app version and how long you had to wait. The startup log records when the desktop app detects a freeze and how long it lasts.

### Nothing opens when you start Nod

Turning Nod off can take a few minutes while it stops the background service, the private computer and the database. If you open Nod during that time, it says that it's still closing and opens again by itself when everything has stopped.

If something fails before a window can open, Nod shows the reason in a system dialog. Select **Try again** to start Nod again, or **Show startup log** and **Report bug** to report it. If the dialog says that Nod can't save files in its own folder, free some disk space or check that your account can change that folder.

### The window is slow to open

If Nod's window isn't ready after 30 seconds, Nod says so and keeps waiting. The window opens as soon as it's ready. To load it again now, select **Try again**. A window that fails to load or stops is loaded again once. After that, Nod shows the reason. The background service starts either way.

If you use your own server, the message names the version of your server and of the app. Check that the server is reachable and up to date, then select **Try again**. To use another server or this computer, select **Connect to a server**.

### The background service stops during startup on Windows

If Windows reports a native error during launch, Nod [starts the service again by itself](#nod-keeps-trying-to-start). If it stops again, Nod shows the exit code. Include the code in your [bug report](#report-a-bug-with-a-diagnostic-report) if the service doesn't start. Keep your profile and the private computer.

### Linux cannot start its private computer

A local Linux desktop assistant requires hardware virtualization and access to `/dev/kvm`. Check that virtualization is enabled in your firmware and that your Linux account can use KVM. On distributions with a `kvm` group, your account must belong to it. Sign out and back in after a group change, then reopen Nod. The message says whether `/dev/kvm` is missing or your account may not use it. Nod does not use software emulation as a fallback.

Nod copies the first guest image with normal reads and writes, so it also works in home folders that refuse `copy_file_range`, such as encrypted ones.

### The settings of an existing private computer are missing or damaged

On a Mac or Linux, Nod finds the private computer that belongs to your profile and writes its settings again, so your workspace files and browser profiles stay. This also works after you rename your home folder or move your data to a new computer.

### Nod keeps trying to start

When the private computer or the background service can't start, the database can't open, or the data move fails, Nod shows the error and tries again by itself. You can wait, or select **Try again** to start right away.

- Nod tries again after 5 seconds, 15 seconds, 1 minute and 5 minutes. After that, it tries every 15 minutes.
- If the error needs you, such as a full drive or missing WSL, Nod checks every 2 minutes whether you fixed it. These checks never open an administrator request.
- Nod tries at once when your computer wakes, when your network comes back, or when a task needs the private computer.

Chat, apps and schedules keep working while only the private computer is down. If the computer stops during a command, that command isn't run again, because it may have already changed something. Nod reports its result as uncertain. A command that hadn't started waits for the computer and runs once.

**Not now** hides the notice for that problem only. The notice comes back if the computer fails for another reason.

### Nod's private computer did not finish booting

On a Mac or Linux, this error (`NOD_COMPUTER_BOOT_STALLED`) means the computer started but its system did not answer within 3 minutes. Before you see it, Nod has already tried two repairs:

1. It ends the computer and starts it once more with the same disk. On a Mac, it first changes the computer's boot entries from `ro` to `rw`, because a disk that became read-only when your drive filled up can't boot without that change. Nod changes nothing else on the disk, and only while the computer is stopped. If the disk shows that it became read-only, Nod makes this change before the first start.
2. If that fails, it sets up a new computer and copies your workspace files, installed tools, browser profiles and any saved data that still has to move out of the old one. It repairs a copy of the old disk, so your files on the old one stay as they were. The old disk stays next to the new computer in `~/.nod-desktop/<profile id>`, in a folder whose name starts with `nod.damaged-`. A notice names the folder and says whether some files could not be read. **Remove all data…** deletes the old disk.

If the new computer doesn't start either, Nod puts the old one back and shows the error. It doesn't copy the files again until you reopen Nod, but it [keeps trying to start](#nod-keeps-trying-to-start). An unfinished first setup has no files to keep, so Nod replaces it.

The copy needs free space on your drive: about 6 GB, and more if your files are large. If there isn't enough, Nod says how much it needs and continues by itself once you have freed it.

Nod copies your files only when the old computer itself is broken: it doesn't boot, its disk is damaged or read-only, or its container engine can't be rebuilt. For any other problem, such as a program that your computer refuses to start, your files stay where they are.

If the computer boots but its container engine doesn't start (`NOD_COMPUTER_DOCKER_UNAVAILABLE`), Nod restarts the computer once. If that doesn't help, Nod rebuilds the engine's storage and keeps your files. You only see this error when that did not help. If the engine runs but Nod can't reach it within a minute (`NOD_COMPUTER_DOCKER_UNREACHABLE`), Nod only restarts the computer.

If macOS itself runs in a virtual machine, it offers no virtualization to Nod (`NOD_VIRTUALIZATION_UNAVAILABLE`). You can still chat, but your assistant has no workspace or browser there.

If the same error returns, the computer's disk may be damaged, for example after the computer stopped while it was still running. Select **Show startup log**, then [report a bug](#report-a-bug-with-a-diagnostic-report) and paste the lines around the error into your description. The diagnostic report itself doesn't include log text.

To set up a new private computer, select **Reset private computer…** and confirm. This permanently deletes your workspace files, the tools Nod installed there and the browser profiles in Nod's browser, including the sites you signed in to. Your conversations, memory, settings and connected apps stay. Nod offers the reset on a Mac, Windows and Linux as the last step: only when the computer keeps failing with the same error for 10 minutes, in at least three tries, in spite of its repairs. The count starts again after your computer sleeps. It never offers it for a problem outside the computer, such as a full drive, a missing network, too little memory or a problem with WSL itself. If your conversations are still in the private computer, Nod offers [Start fresh and keep the old data…](#start-fresh-and-keep-the-old-data) instead. If you want to keep the workspace files, [report a bug](#report-a-bug-with-a-diagnostic-report) with the startup log before you reset.

### Linux cannot save or unlock keys

Start and unlock your desktop's secret store, such as GNOME Keyring or KWallet, then reopen Nod. The Flatpak uses Secret Service for saved keys and server tokens. Nod refuses plain-text storage. Keep your existing profile and secret store entries.

### Linux cannot move a file to the Trash

The Flatpak uses `xdg-desktop-portal` for Trash. Check that your desktop's portal service is installed and running. Headless sessions can lack it. Nod keeps the original file when Trash fails.

### Linux does not find an app update

On Linux, a Flatpak installed from a Nod repository updates itself once such a repository is published; none is yet. Once published, the portal checks about every 30 minutes, and **Check for Updates…** cannot force an earlier check. If Nod says your desktop does not let it update itself, allow it in your privacy settings or run `flatpak permission-reset io.n8n.Nod`; if the refusal says the release added permissions, install it with `flatpak install --user --reinstall io.n8n.Nod//stable`. A Flatpak installed from a bundle file has no repository, so download and install the next bundle with the [Linux install procedure](/get-started/install-desktop/#linux). `flatpak update` alone does not fetch a new Nod bundle. An RPM install never updates itself: Nod shows a notice, or a dialog with **Copy command**, that says to run `sudo dnf upgrade nod`, which needs a `dnf` package repository; none is published yet, so the command currently finds nothing.

### macOS blocks the first launch

Every release is notarized by Apple. If macOS still blocks it, open **System Settings → Privacy & Security** and select **Open Anyway**. A managed Mac may need approval from your IT team.

### macOS asks for Keychain access after an update

macOS can ask again after Nod is re-signed. Approve it in the macOS dialog. Never type your Mac password into the Nod chat.

While the keychain unlocks, Nod keeps the startup screen and **Connect to a server** available. If it keeps waiting, check for a macOS prompt, unlock your keychain, then quit and reopen Nod.

### macOS opens the old version after an update

After **Restart to update**, macOS needs a minute or two to install the new app before it opens. Nod 0.8.4 and earlier cancel the update if you open them during that time. Select **Restart to update** again and wait until Nod opens by itself. If it still opens on the old version, quit Nod and run the [Terminal installer](/get-started/install-desktop/#install-nod). It keeps your profile, keys and data.

### The desktop app can't reach your server

The message shows the network error code or the HTTP status. When the network is down, the server doesn't answer or it returns a 5xx status, Nod keeps the message on screen and tries again by itself, after a few seconds at first and later every 15 minutes. It also tries again when your computer wakes or its network returns. Select **Try again** to connect right away.

Nod doesn't try again by itself when the server rejects the token, its certificate isn't valid, or another site answers at that address. Fix the cause, or select **Connect to a server** to enter another address or token.

### Nod could not unlock your saved server token

Select **Reconnect to server** and enter the same server address and `NOD_AUTH_TOKEN`. The app checks the connection before saving the token again in your computer's secure storage. If macOS asks for Keychain access, allow it there.

Your assistant, chats, files and connected accounts are on the server. Reconnecting keeps them and your separate local assistant. Do not delete your local profile or reset the server to fix this error.

On macOS, unlock your Mac keychain, then quit and reopen Nod. On Windows, sign in to the same Windows account that saved the token and retry. Your saved token stays in place.

### Nod can't read the key that protects your saved logins

Your operating system's key store keeps the key for your saved logins, cards, model connections and connected apps. If the key store is only locked, or you refused access, unlock it or allow access and open Nod again. Nod never replaces the key in that case.

The key can also be lost, for example after you move the profile to another computer or reset the key store. Then Nod asks what to do. Your conversations, files and memories don't depend on this key.

1. Select **Try again** if you can still unlock or restore the key store.
2. Otherwise, select **Create a new key**. Nod keeps a copy of the old settings file and starts. You don't go through setup again.
3. Connect your models, apps and channels again. Saved logins and cards stay in **Vault** as a list, but Nod can't open them. Delete each one and add it again.

### Nod's own files are damaged

Nod repairs its small files in the profile when a disk error or a cleanup tool damaged them. It keeps the damaged file beside the new one, with `.damaged-` and the time in its name.

- **Settings:** Nod keeps every setting it can still read, including your server connection and the encrypted keys. The others go back to their defaults. If the server address or token is gone, Nod asks you to reconnect instead of opening a new local assistant.
- **Profile identity:** Nod finds the owner of your conversations in the database again. It creates a new owner only when the database is empty.
- **Preferences and read positions:** Nod starts them again. Your preferences come back from the database.
- **Private computer settings:** Nod writes them again and opens the same private computer with its files. It keeps one copy of each damaged version as `state.json.damaged-<time>` in `desktop-runtime`. An older copy that Nod can't read doesn't stop the start. On a Mac or Linux, Nod can't find a second private computer that an older version set up after a reinstall. It then starts with a new one, and the old disk stays in `~/.nod-desktop`.

### Not enough free space to install the runtime

On a Mac, the message says how much free space Nod needs and how much more to free. Nod needs room for the extracted runtime plus 512 MiB. Free that space, and Nod continues by itself. Your conversations and settings are kept.

On Windows, allow at least 20 GB. The message names the drive, how much free space Nod needs there and how much is free. Free that space, and Nod continues by itself. For a new private computer, you can also select **Choose folder** to use another drive.

A private computer that already exists needs more space only when an update brings new container images. Nod checks the drive that holds the computer and counts the unused space inside the computer's disk.

On a Mac or Linux, Nod also checks your drive before it loads a container image into the private computer (`RUNTIME_DISK_SPACE`). The message says how much space to free. Nod continues by itself once there is room.

### The disk inside the private computer is full

The private computer has its own disk. If it fills up, Nod removes the container images it no longer needs and rebuilds the rest. Your files stay. If there is still no room, Nod on a Mac or Linux makes that disk 16 GB larger, or moves your files to a new private computer. This needs at least 6 GB of free space on your drive, and more if you have many files to move. If there is less, Nod says how much it needs and continues by itself once you have freed it. If Nod still shows `NOD_GUEST_STORAGE_FULL`, [report a bug](#report-a-bug-with-a-diagnostic-report) before you select **Reset private computer…**, because a reset deletes your workspace files, installed tools and browser profiles.

### Setup fails or stops partway

Nod [tries again by itself](#nod-keeps-trying-to-start). To try right away, select **Try again**. Do not delete the profile, VM, database, or runtime cache by hand to fix it. If it still fails, [report a bug](#report-a-bug-with-a-diagnostic-report). If the chat cannot open, select **Show startup log** on the error screen. Send that log with a screenshot of the error. When a setup command fails, the message includes the last lines of its output.

The background service reports each startup step, and the startup log records each step with the time since the service started. A slow or busy computer can take a long time. Nod waits as long as the service reports a new step at least every ten minutes, and time asleep doesn't count. If a step takes longer, Nod starts the service again. The log records the elapsed wait, the last health check failure, the last startup step and whether the service reported its port. An unexpected service exit has a separate log entry.

Nod repairs its database and its private computer by itself and keeps your data. A first setup that never finished starts over, because none of your files are in it yet. Nod tells you when it needs you or when something changed:

- **The private computer was replaced.** Nod renames a damaged disk instead of deleting it. On Windows, it's `ext4.vhdx.damaged-<time>` in the same folder. On a Mac or Linux, see [where the old computer stays](#nods-private-computer-did-not-finish-booting). A notice names the folder. **Remove all data…** deletes the old disk.
- **The files in the private computer are gone.** You start with an empty workspace and sign in to websites again. Your conversations and settings are in your database, so they stay.
- **Your saved data is still in an earlier computer that is gone or can't be opened** (`NOD_DATABASE_MOVE_FAILED`). Nod names the folder and doesn't start with an empty database in its place. Put the folder back, and Nod continues by itself. If you can't, you can [start fresh and keep the old data](#start-fresh-and-keep-the-old-data). The same applies if the folder is on a drive that isn't connected.
- **The computer is on a drive that isn't connected** (`NOD_COMPUTER_FOLDER_UNAVAILABLE`). Connect the drive and Nod continues. To set up a new computer on another drive instead, select **Choose folder**. The old computer stays on its drive. If your conversations are still in the old computer, choosing a folder doesn't help: connect the drive, or [start fresh and keep the old data](#start-fresh-and-keep-the-old-data).
- **A folder of the database that holds data is missing**, such as `base`, `global`, `pg_wal` or `pg_xact`. PostgreSQL can't open such a database. Nod renames the whole folder to `data.damaged-` and the time, starts a new database, and shows you where the old one is. Nod never deletes it by itself. Any files from those conversations stay in the `artifacts` folder of your profile. If you have a backup of the missing folder, turn Nod off, put it back and rename the old folder to `data`. If the whole folder is gone, Nod starts with a new, empty database.

If setup needs more disk space, free space or, on Windows, select a folder on another drive. The top folder of a drive works too. If Windows can't use the folder you chose, the message says why and you can select another one.

Database errors name the step that failed and quote what PostgreSQL said: finding free disk space (`NOD_DATABASE_STORAGE_FULL`), creating the database (`NOD_DATABASE_SETUP_FAILED`), starting it (`NOD_DATABASE_START_FAILED`), connecting to it (`NOD_DATABASE_CONNECTION_FAILED`), or moving data out of the private computer (`NOD_DATABASE_MOVE_FAILED`). If the database's program files are missing or damaged, see [Files in the Nod folder are missing or blocked on Windows](#files-in-the-nod-folder-are-missing-or-blocked-on-windows). A failed move changes nothing. Nod [tries these steps again by itself](#nod-keeps-trying-to-start). Before a move, Nod checks for free disk space of about twice the data's size plus 256 MB and reports `NOD_DATABASE_STORAGE_FULL` when there isn't enough. Open **Details** to read the original error, its code, its stack, the last lines of the database log and available native command output. These details also appear in the startup log. Saved secrets are removed.

During use, Nod waits up to 30 seconds for each query reply after it gets a database connection. The wait for a connection has a separate timeout. If the connection stops returning data, Nod closes it and reports the failure. Nod does not repeat the failed work. After the connection is restored, a new request can use a new connection. Check the result of an action before you ask Nod to do it again.

If the runtime download fails (`NOD_RUNTIME_DOWNLOAD_FAILED`), the message names the cause, such as your connection or the HTTP status of a refused download. Downloads use the same network settings as the app window, including your system proxy. Nod tries again by itself once the connection is back. If Nod can keep the saved part, an interrupted download resumes. Otherwise it starts again.

Choose **Turn Off Nod** in the tray and open Nod again. If the error continues, restart Windows. Keep your app data. WSL setup errors also include the original Windows error.

To start over, select **Remove all data…** in the **Nod** menu. Nod deletes your profile and private computer, then restarts and opens setup. See [Remove Nod](/get-started/install-desktop/#remove-nod) for what it keeps.

On Windows, removal stops if WSL cannot list or remove the private computer. Nod keeps the profile so you can restore WSL and retry. If WSL isn't installed, Nod deletes the private computer's files and the profile.

#### Start fresh and keep the old data

Nod versions before 0.10.1 kept your conversations in the private computer. If that computer can't be opened, Nod can't move them out, and the chat stays closed. Nod keeps trying. When it keeps failing under the same rule as [Reset private computer…](#nods-private-computer-did-not-finish-booting), the error screen offers **Start fresh and keep the old data…**. This includes a drive that is gone, a refused file and a disk that can't be read. It isn't offered for a problem you can fix, such as a full drive, missing WSL or another program that has the disk open. Nod never does this by itself.

After you confirm:

- The chat opens empty, with a new database, and Nod sets up a new private computer. You connect your model and apps again. The new computer needs free space beside the old disk.
- The old disk stays in the folder that the confirmation names. Nod renames it and doesn't change its content. On a Mac or Linux, it's in a folder whose name starts with `nod.damaged-`. On Windows, it's `ext4.vhdx.damaged-<time>` in the same folder. The startup log names the folder, with your home folder shortened to `<home>`, and so does a notice once the new computer is ready. Only **Remove all data…** deletes it.
- A disk on a drive that isn't connected keeps its name and place. Nod doesn't open it again when the drive is back. **Remove all data…** deletes it only while the drive is connected.
- Any files you attached and files Nod made in those conversations stay in the `artifacts` folder of your profile. The confirmation and the notice name it. Only **Remove all data…** deletes them.
- The old conversations, memory, saved logins and workspace files don't come back into this Nod by themselves.

If Nod starts to move your conversations before you confirm, the choice goes away and an open confirmation closes. If the move fails, the choice comes back.

### Windows setup says Nod needs more free disk space

Setup needs room for the private computer's disk and for the file it downloads. If your system drive is too full for the private computer during first setup, select **Choose folder** and pick a folder on another drive. Nod keeps the private computer there and tries again. The download still uses the system drive, so if the message names that drive, free space there. Your profile, keys and settings stay where they are. **Remove all data…** removes the private computer from the other drive too.

### Files in the Nod folder are missing or blocked on Windows

Security software can remove or block files in the folder Nod is installed in.

- **"Files in the Nod folder are missing or damaged"** names the files. Nod downloads and installs its own version again, then restarts. It does this once by itself. If the files go missing again, restore them in your security software, allow the Nod folder, then select **Try again**.
- **"Windows blocked … in the Nod folder"** names the file that Windows refused to start. Nod tries again by itself. If it stays, allow the Nod folder in your security software, or ask whoever manages the PC.

If Nod doesn't open at all, run the latest installer again. It keeps your profile, keys and data.

### A Windows update did not install

Nod opens on the version it had and shows the reason. Close any program that has files open in the Nod folder, such as a terminal, an editor or a file scan, and check that the drive has free space. Then select **Try again**.

### Windows keeps offering the same update

Nod versions before 0.7.0 on Windows can't install their own updates. Quit Nod from the tray icon, then run the latest installer as described in [Update Nod](/get-started/install-desktop/#update-nod). It keeps your profile, keys and data. Don't uninstall Nod or delete its folders first.

### Windows says WSL is missing

Nod needs WSL 2 only for its workspace and browser. Chat, apps, memory and schedules work without it. This message (`NOD_WSL_REQUIRED`) means that WSL isn't installed on this PC.

Nod starts installing WSL once after setup. Approve the administrator request, then restart the PC. Until you restart, WSL can fail with other errors, such as `HCS_E_SERVICE_NOT_AVAILABLE`. Nod then asks you to restart instead of showing those. If you declined the request or the install failed, Nod's notice says so and offers **Install WSL** to try again. For a failed install, it shows what Windows reported and the exit code. If it fails again, Nod offers only **Try again**. Run `wsl.exe --install` in Windows and restart the PC, or ask whoever manages it. A device policy can block WSL.

### WSL is installed but doesn't work

This error (`NOD_WSL_FAILED`) keeps the message from Windows, in your language. Nod doesn't ask you to install WSL again when that can't help. Find the code in the message:

| Code                                        | What to do                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HCS_E_HYPERV_NOT_INSTALLED`                | Turn on virtualization in your PC's firmware (BIOS or UEFI) settings and the **Virtual Machine Platform** Windows feature. If Windows runs in a virtual machine, turn on nested virtualization for it. Then restart the PC.                                                                                                      |
| `HCS_E_SERVICE_NOT_AVAILABLE`               | Restart the PC. If that doesn't help, check that **Virtual Machine Platform** is on and that the **Hyper-V Host Compute Service** (`vmcompute`) can start.                                                                                                                                                                       |
| `ERROR_SERVICE_DISABLED`                    | Open **Services** in Windows and set **Windows Subsystem for Linux** (`WslService`) to **Manual**.                                                                                                                                                                                                                               |
| `ERROR_TIMEOUT`, `WSAETIMEDOUT` or no reply | Wait. Nod [tries again by itself](#nod-keeps-trying-to-start). If it continues, restart the PC.                                                                                                                                                                                                                                  |
| `Wsl/CallMsi/…`                             | Windows couldn't install or update WSL. Select **Install WSL** to try it as an administrator, or ask whoever manages the PC.                                                                                                                                                                                                     |
| `Wsl/Service/CreateInstance/E_FAIL`         | WSL couldn't start the private computer (`NOD_WSL_RESTART_REQUIRED`). This can happen after its drive was full, even once you freed space. Nod tries again by itself. If it stays, restart the PC. Your files stay. If the error returns after that, Nod offers **Reset private computer…**, which deletes your workspace files. |
| Any other code                              | Select **Install WSL** to update WSL. To see what Windows reports, run `wsl.exe --status` in a terminal.                                                                                                                                                                                                                         |

Nod continues by itself once WSL works. You don't need to reset the private computer.

### Moving data fails after a Mac VM kernel update

Ubuntu kernels `7.0.0-42` and `7.0.0-43` can block signals inside containers. When Nod starts the old PostgreSQL inside the private computer to move your data, its user-switch process then waits forever, and Nod reports `NOD_DATABASE_MOVE_FAILED`.

Install a Nod build with the container profile repair, then quit and reopen Nod. The repair keeps AppArmor active and preserves the database volume. It also prevents further automatic kernel changes and VM restarts. A restart alone does not repair the old profile. Do not delete the VM or database to fix this failure.

If setup still fails, select **Show startup log** and [report a bug](#report-a-bug-with-a-diagnostic-report). This error alone does not show whether the database files are damaged.

## Self-hosted server

### Nod cannot use its workspace and browser

The installer shows this when Nod itself runs but Docker refuses it. Commands and browser steps fail with the same reason. Check the containers and the connection to Docker:

```sh title="Terminal"
docker compose ps --all
docker compose logs --tail 50 runtime
```

| Reason                                                         | What to do                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Runtime unavailable (EACCES)`, `(ENOENT)` or `(ECONNREFUSED)` | Nod can't reach Docker's socket. With rootless Docker, set `NOD_DOCKER_SOCKET` in `.env` to the path that `docker context inspect --format '{{.Endpoints.docker.Host}}'` prints, without `unix://`. Then [apply the configuration](/deploy/configuration/#apply-configuration-changes). If it worked before, Docker replaced its socket. Run `docker compose restart runtime`. |
| `The workspace waits for its network rules`                    | The workspace firewall did not start. Read `docker compose logs workspace-network`.                                                                                                                                                                                                                                                                                            |
| `No such container`                                            | A container is missing. Run `docker compose up -d --wait`.                                                                                                                                                                                                                                                                                                                     |

### Nod's database did not answer in time

Every database connection was busy, or one query took longer than 30 seconds. This happens when the computer or its disk is overloaded, such as during a backup on a NAS. Reply to continue once the computer is less busy. If it keeps happening, [report a bug](#report-a-bug-with-a-diagnostic-report): the report records how long connections were in use and how long the server was blocked.

### The database refused Nod's password

`DATABASE_URL` holds a password the database doesn't use. Correct it in `.env`, then [apply the configuration](/deploy/configuration/#apply-configuration-changes). Without `DATABASE_URL`, the self-hosting stack sets the bundled database's password from `NOD_POSTGRES_PASSWORD` for you.

### A container stays stopped

Docker starts the stack again after Docker or the host restarts, also after a crash. A container that you or another program stopped with `docker stop` or `docker kill` stays stopped until then. Nod starts a stopped workspace, firewall or browser itself before the next command that needs it. For any other container, run `docker compose up -d --wait`. Your data is in volumes and isn't affected.

## Models and apps

### An app connection fails

Return to **Apps** and select **Connect** again. Keep the sign-in page and any window it opens until authorization finishes. A copied, expired or already used link cannot finish a connection. If the system's encrypted storage is locked, unlock it and restart Nod.

If the connection service refuses the request, the sign-in page names its reason and HTTP status, such as `public_budget_exceeded` and `HTTP 429`. If the connection service is unavailable or reports a limit, try again later. If the problem persists, [report a bug with a diagnostic report](/deploy/troubleshooting/#report-a-bug-with-a-diagnostic-report).

A sign-in link expires after 10 minutes. The diagnostic report then records the step where the sign-in stopped: opening the sign-in page, starting the sign-in, pairing the browser with the connection service, or signing in and approving access in the app. On a server you host, the last two are recorded as one step. A sign-in that expires while Nod is running, or returns after its link expired, is recorded once as a timeout.

If you cancel in the app, or the app refuses access, the connection service marks the sign-in as failed. While Nod waits for the sign-in, it sees this within a few seconds, ends the sign-in and records it as cancelled. You can connect again at once.

### Nod's saved app identity is missing or damaged

Nod signs each request to the connection service with a private key that only your installation has. This app identity is in the `integration-identity` folder of your profile or server data folder, encrypted with the Vault key. If it's gone or can't be read, Nod starts and the chat works, but the apps that use the connection service don't:

- **Apps** shows the reason at the top and lists these apps as disconnected.
- Scheduled work that needs one of these apps fails with that reason.
- If you approve an action in one of these apps, the action doesn't run. The approval expires with that reason, and connecting the app again doesn't run it later.

Notion, Linear and the other [custom apps](/connect/community-apps/) connect directly, so they keep working. Nod doesn't replace the identity by itself.

- **If you can bring the folder back**, for example from a backup of your profile, turn Nod off, restore the folder and start Nod. Your apps are connected again.
- **Otherwise**, select **Reconnect** or **Connect** on an app in **Apps**. Nod then makes a new identity and keeps the old files in the same folder, with `.damaged-` and the time in their names. Connect your other apps again too: the new identity can't use the connections of the old one. To withdraw an old connection, revoke Nod's access in that app's own settings.

If only the permissions of the folder or its files changed, Nod makes them private again and keeps the identity. Nod doesn't follow a link or change files of another user. The reason then names the `integration-identity` folder. Restore that folder with the user that runs Nod as its owner, or rename it and connect your apps again.

If your key store is only locked, or refuses access, Nod never replaces the identity. The desktop app needs the key before it starts, so unlock the key store and open Nod again. A server you run from source stops at startup with the key store's reason if it has a saved model connection or channel. Unlock the key store and start the server again.

### An app tool or file upload fails with HTTP 403

If an app tool or file upload error shows `HTTP 403` and a UTC time, [report a bug with a diagnostic report](/deploy/troubleshooting/#report-a-bug-with-a-diagnostic-report). Include that time and any Cloudflare Ray ID in your feedback text. The displayed `0x` is a formatting prefix; support removes it before searching Cloudflare.

### An app tool isn't offered or fails with HTTP 404

Nod checks an action name it hasn't looked up against the connection service's list before it asks you anything or sends a request. If the service doesn't list that name, Nod refuses the call and says the action isn't offered. Nothing reaches the app. This happens when Nod calls an action without searching the app's tools first. Ask Nod to search the app's tools for the exact action and try again.

If the check itself can't run, the call goes ahead, and the service may answer an unknown action with `HTTP 404`. If an action Nod found by searching still returns `HTTP 404`, [report a bug with a diagnostic report](/deploy/troubleshooting/#report-a-bug-with-a-diagnostic-report).

### The connection service refused this request

When the connection service refuses a file for an app, the error shows its HTTP status, and its reason when Nod recognizes it. For example: `The connection service refused this request: file_verification_failed. HTTP 502.` The app action doesn't run, so nothing reaches the recipient.

- For `file_too_large` or `invalid_file_data`, send a smaller or different file.
- For `tool_account_mismatch`, pick the account that belongs to that app.
- For other reasons, try again later.

If it keeps failing, [report a bug with a diagnostic report](/deploy/troubleshooting/#report-a-bug-with-a-diagnostic-report).

### App sign-in opens an unreachable address on a remote server

Update the server to a version with [remote app sign-in](/deploy/self-host/#connect-apps-on-the-server). Set `NOD_PUBLIC_URL` to the exact address you open Nod at, then [apply the configuration](/deploy/configuration/#apply-configuration-changes).

For HTTPS, use your public origin, such as `https://nod.example.com`. For an SSH tunnel, keep the tunnel open and use its local Nod address, such as `http://localhost:4310`. App sign-in uses that same port.

Start a fresh connection from **Apps**. Keep its first page open and select **Continue to** and the app's name, such as **Continue to Gmail**. Allow popups for Nod if no sign-in window opens. A page opened before a server restart or URL change cannot complete the connection.

ChatGPT model sign-in uses a separate flow. Follow its [remote callback instructions](/connect/models/#connect-a-service); you don't need to expose its callback port publicly.

## Channels

### WhatsApp Cloud API needs a public HTTPS callback

Meta's WhatsApp Cloud API delivers messages to a public HTTPS address. A local desktop assistant has no public callback, and the desktop app doesn't relay webhooks. Expose only the `/api/webhooks/whatsapp` route if you need that mode. The WhatsApp QR connection uses an outbound connection and does not need a public URL.

Telegram doesn't need one. Leave **Public HTTPS callback** blank and Nod receives Telegram messages locally.

### This Telegram bot already uses a webhook

The bot was set up with a webhook elsewhere. Remove that webhook to use local polling, or enter a public URL in **Public HTTPS callback** to have Nod use a webhook.

## Tasks and actions

### A scheduled task didn't run

For a local desktop assistant, scheduled tasks run only while Nod is on and your computer is awake. Closing the window or pressing `Cmd+Q` keeps Nod on in the menu bar or tray, but **Turn Off Nod** stops it. **Open at login** and **Keep this computer awake when plugged in** are on after setup; keep them on in **Settings → General** if you rely on schedules. Closing a laptop's lid still puts it to sleep. After a restart or power cut, Nod starts only once you sign in to your computer, and a Mac with FileVault turned on never signs in automatically. For a remote assistant, check that the server is running; closing a desktop client does not stop its schedules.

If Nod's own local service stopped responding while the computer slept, Nod checks it after waking and offers a restart; see [What runs on your computer](/deploy/desktop-app/#what-runs-on-your-computer).

A run that starts while the computer has no internet connection, such as right after it wakes, fails with "Nod couldn't reach Anthropic because this computer had no internet connection", naming your model provider, with the code (such as `ENOTFOUND`) beside it. The chat shows when the run was due, which runs were skipped and when Nod tried. OpenAI-compatible, Azure OpenAI and Amazon Bedrock connections keep their usual error, because their address or Region may be wrong, and so do providers that report no network code, such as Google. Nod doesn't run it again on its own; select **Run now** once you're online, or wait for the next run. To keep schedules running while your computer sleeps, [run Nod on a server](/deploy/self-host/).

### An action shows as uncertain

An action Nod started failed or was interrupted, so Nod can't tell whether it ran. Nod never runs it again on its own. For a sign-in or payment, **Usage** shows "Result unknown".

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Running: approved
  Running --> Done: result known
  Running --> Uncertain: failed or interrupted
  Uncertain --> Checked: Nod checks the result
```

Ask Nod to check the result in the app or website before you try again. See [One use, one result](/trust/outcomes/).

## Get help

### Report a bug with a diagnostic report

Select **Report bug** in the chat. When something in Nod itself fails, Nod also drafts a bug report in chat that you send with **Send report**, or by replying "send" in Telegram or WhatsApp. See [Report a bug](/use/chat/#report-a-bug). In the desktop app, **Report bug…** is also in the menu bar menu. The dialog names the recipient before you send: the Nod team at n8n by default, or your operator's configured collector.

If the workspace crashes, use **Report bug** on the error screen before **Reload Nod** to include the captured error.

In the desktop app, if Nod's background service stops while it starts or after it was running, Nod [restarts it by itself](#nod-keeps-trying-to-start). If it stops again, or the window stops, Nod shows its error screen while it keeps trying. Select **Report bug** there. A separate report form opens without restarting the failed service. The menu bar **Report bug…** entry opens the same form while startup has failed.

Describe the failure, then select **Review**. The startup report holds only fixed choices, codes, counts, sizes and times:

| Part                        | What it shows                                                                                                                                                                                                                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Error codes                 | The error's class and codes, such as `ENOSPC`, `NOD_WSL_REQUIRED`, `ERROR_FILE_EXISTS`, `TimeoutError` or the PostgreSQL code `28P01`, and those of the error's cause. An error without a code of its own has the line in Nod's source that raised it instead, such as `desktop/runtime/index.mjs:556`.     |
| Reason                      | One of a fixed list: no space, read-only, damaged data, out of memory, restarting, killed, network, timeout, refused, permission, not found, missing image, unmapped user or unknown. Nod reads it from the tool's output and leaves the text out.                                                          |
| Step and command            | The step that failed and the command that ran, in fixed words such as `docker load` or `wsl import`, and its exit code.                                                                                                                                                                                     |
| Space, guest and containers | Free and needed space in MB with which drive, how far the private computer booted as a fixed stage from `silent` to `login`, and a stopped container's state and exit code.                                                                                                                                 |
| Events                      | Up to 100 startup events with their age. The same event is one entry with a count, the age of the first one and its first duration, so a retry loop doesn't push out the first failure.                                                                                                                     |
| Repairs and time            | Each automatic repair by a fixed name, such as `image-reload`, with whether it worked and the failure that caused it, whether Reset was offered, chosen and finished, and the time each step of preparing the private computer took.                                                                        |
| This computer               | After the first failure: the operating system version, memory, free space, whether the private computer is missing, damaged, unfinished or ready, whether its disk is there, whether your saved data is still inside it, and whether Nod uses a remote server. On Windows also the WSL and kernel versions. |
| Updates                     | Each update step, with the installer's exit code or the error code when it failed.                                                                                                                                                                                                                          |

Nod omits startup prose, log text, paths, URLs, account details and message content, and drops any value that isn't on its lists or shaped like a code. It keeps the events in memory, at most 48 KB, and doesn't read a log file for this report. If cleanup fails after a startup failure, the report keeps the startup failure's code. Your description stays exactly as you wrote it. Review the exact attachment, then select **Send report**. You can untick **Include startup report** to send only your description. Keep the form open until you send it; the startup form does not save an unsent draft.

If the send result is unknown, select **Check status** while the startup form is open. An unknown or rejected result shows the collector's HTTP status when it is available. The code alone does not confirm delivery. If Nod restarts into the startup error screen, reopen **Report bug** to check the saved submission instead of sending it again. **Show startup log** still opens the local log when you need it.

If the description was sent without its diagnostic report, select **Send the report again** to add the same reviewed attachment to the same report. This option needs the original bytes, which the helper keeps for up to one hour. After a restart, those bytes are gone. Check the saved status or start a new report; Nod does not rebuild an attachment under the old submission reference.

If Nod cannot read the saved submission status, select **Retry saved status**. Nod keeps sending blocked while that status is unknown. For a corrupt regular file, **Start a new report** warns that the previous report may already have been sent and a new one can be a duplicate. Nod first saves the original bytes in a local `startup-feedback-recovered-*.bin` file. If it cannot preserve them, sending stays blocked. After recovery, review the new report and select **Send report** yourself.

Choose a feedback category and describe what happened. Include what you expected, what actually happened, and the steps that trigger the problem. **Include diagnostic report** starts selected for every category until you change it. Nod remembers your choice for your account on this device after sending or discarding a draft.

Select **Review** to inspect the exact attachment, or untick the checkbox to omit it. The report masks known secrets and recognized personal details, but can miss information. If preparation fails, select **Continue without report**. Your Nod runtime prepares the report from recent messages, logs, and app activity. Only **Send feedback** sends it to the configured feedback recipient.

A new desktop draft includes a screenshot when capture is available. Private screens, embedded browsers, open dialogs, and unsent text or files prevent capture. Review, annotate, or remove the screenshot before sending. Check your feedback text and attachments for personal information. Never add API keys, passwords, or your settings file.

To report a bug, use the [bug report form](https://github.com/n8n-io/nod/issues/new/choose). Report a vulnerability privately, as the [security policy](https://github.com/n8n-io/nod/blob/main/SECURITY.md) describes.

### Report contents and limits

The `nod-feedback-report-v3` JSON attachment connects the steps before a failure with the affected chat, agent work, app usage, and connections. It helps with support, debugging, and product improvement. It combines technical metadata with recent content after best-effort redaction.

| Section                 | What it shows                                                                                                                                                                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime                 | App version, release (the source revision on a self-hosted server), platform, known model provider, model family, selected model ID, reasoning effort, model routes, and the trust check mode.                                                                                |
| System                  | The report time, time zone, operating system, CPU count, memory, Node.js, Electron and database versions, runtime uptime, container state, and database connection counts (limit, total, idle, waiting).                                                                      |
| Settings                | Locale, time zone, quiet hours, whether proactive work, local files, a notification rule or rules are set, spending limits, and each chat app's mode and link state. Rule text isn't included.                                                                                |
| Chat                    | Recent user and assistant message text, roles, character and attachment counts, reply metadata, and which chat (`main` or a short bot ID) each message belongs to.                                                                                                            |
| Turns and agent work    | Request source, channel, outcome, waiting state, queue and run duration, tool category, parent-child relationships, chat label (`main` or a short bot ID), and whether a background check stopped at screening (its outcome shows the rest).                                  |
| Bots                    | Short report-local bot IDs (`b1`, `b2`, …), status, selected model, schedule count, and whether instructions and a team note exist. Bot names, jobs, instructions, and note text aren't included.                                                                             |
| Model usage             | Request outcomes, duration, token counts, recorded cost and estimates, model IDs, known model categories and operations, and a 24-hour summary by model and operation.                                                                                                        |
| Tasks and schedules     | State, progress counts, enabled state, overdue work, recent run and failure counts, and chat label (`main` or a short bot ID).                                                                                                                                                |
| Connections             | Managed app, browser, direct connection, and model connection state, plus reconnect and event-delivery health.                                                                                                                                                                |
| Channels                | Receiving and delivery states, with a permitted failure reason.                                                                                                                                                                                                               |
| Runtime logs            | Recent tool inputs and results, and connection activity.                                                                                                                                                                                                                      |
| Failures                | Application and background failures with error class, message, stack with source file names, status, exit code and process output. A repeated failure appears once with a count.                                                                                              |
| Startup log             | Desktop startup, runtime preparation and update steps: versions, update check, download, install and restart results, and exit codes.                                                                                                                                         |
| App activity and errors | Recent screen categories, API failure categories and status codes, UI errors, failed requests with the server's reason, live update disconnects, and captured app error messages and stacks.                                                                                  |
| App window              | Whether the window was online and visible, which chat the report was sent from (`main`, a short bot ID, or none), the live update connection state, the age of the last update, saved and displayed message counts, window size, locale, and clock difference to the runtime. |

Database activity covers the latest 24 hours for your account across its conversations and background work. Each database section includes at most 200 entries, or 400 for agent execution events. Connection and schedule sections show current state. Report-local labels preserve execution relationships without exporting their original IDs. Activity uses relative ages and durations. The report carries one absolute time: when it was prepared.

The runtime journal uses three rotating files of at most 1 MiB each in Nod's private data folder. Data is redacted before it is written and again when it is exported. Failures have their own journal with the same limits, so tool activity can't push them out. Reports include up to 200 runtime log entries from the latest 24 hours. Identical failures are merged into one entry with a count and the age of the first one, and a report includes up to 150 merged failures. A failure that repeats within 10 minutes is counted and written with the next one, so its count can lag by that long. A tool result longer than 6,000 characters keeps its start and end. An entry larger than 64 KiB is replaced with an omission marker. Expired records are removed on startup, report preparation, subsequent journal writes, and a one-minute cleanup timer. Files can remain while Nod is stopped. Dropped entries and unavailable journal data are identified in the report.

The separate app activity buffer holds up to 100 recent entries for 30 minutes in the current runtime and app window. The app window also keeps up to 10 recent error messages and stacks for 30 minutes. These buffers don't depend on usage analytics being enabled. Closing the app window or restarting the runtime clears that source's buffer. Dropped or expired activity entries aren't marked. A bug report sent by replying in Telegram or WhatsApp carries only its summary, without a diagnostic report. Activity categories contain no raw request URLs or response bodies. App error messages and stacks reach the runtime for redaction when a report is prepared and aren't written to its journal. After an account change, error capture pauses until the app window reloads, and the report marks that source unavailable.

The redactor omits individual strings longer than 32,000 characters before scanning them. Database reads separately omit message and error text larger than 64 KiB. When content is included, absent message text and turn errors have no field; a content-limit marker means a stored value exceeded that read limit. App error messages and stacks each have an 8,192-character capture limit. Structured values also have depth, entry-count, and size limits. These limits can remove details from long messages and tool results.

The report includes a coverage record for each database section and the runtime journal: collection status, entry count, and omitted-entry indicators. These markers do not count entries dropped or expired from the app activity and error buffers. The final attachment is capped at 512 KiB. Older entries are removed if needed, and their sections mark that truncation. Failures, the startup log and settings are removed last. An empty or incomplete section doesn't prove that no problem occurred.

A model ID is included only when every word in it is a known public model, vendor or variant name. Any other ID is left out, and the model family stays. A stack frame keeps its file only when the file is inside Nod's own source folders or a dependency. Every other file path is masked, including paths on removable drives. An address with any scheme, such as `https://`, `tcp://` or `file://`, is masked in full, including its query and fragment. When a masked path, address or secret line also held a known technical reason, such as `connection refused`, `no such host` or `permission denied`, that fixed phrase follows the mask. Exit codes, times in milliseconds and Windows and WSL version numbers stay readable. An address without a scheme is masked in full, with its port, path, query and fragment, when Nod recognizes its domain. Encoded text that contains such a link is masked before decoded spaces, tabs or line breaks can split it. Phone numbers written without a country code are recognized by the region of your locale, or of your time zone when no locale is set.

The desktop app writes the startup log to `logs/startup.log` in its profile folder. When the file passes 64 KiB, the app keeps its newest half before the next entry. A line that repeats many times in one entry is written once with a count. A failure or startup event ends with the same codes and counts as the startup report, after `facts=`. Reports read the final 48 KB and include up to its last 200 lines after redaction. Lines that differ only in their numbers and appear four times or more are one entry with a count and the age of the first. The section is marked when older lines were left out.

When redaction can't run, for example because the database that holds your profile doesn't answer, the report leaves out all text and marks redaction as unavailable. It still holds the codes, error classes, exit codes and counts of failures, startup events and app errors. Runtime logs are left out in full.

The report excludes credential fields, screenshots, binary data, system prompts, model thinking, the computer name, and account names. Text returned by a file, browser, or app tool can be included after redaction. Redaction can miss personal details, so review the complete attachment and leave it out if needed. A report also cannot recover details outside its time or size limits.

The report setting does not enable [usage analytics or conversation traces](/trust/privacy/).

## Related resources

- [Configuration reference](/deploy/configuration/)
- [Desktop app internals](/deploy/desktop-app/)
- [Install from source](/get-started/install-from-source/)
- [Install the desktop app](/get-started/install-desktop/)
