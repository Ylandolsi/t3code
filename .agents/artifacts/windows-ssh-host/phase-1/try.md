# Phase 1 try on the devbox

About 10 minutes. Proves the three live rows of [phase.md](phase.md).

## Where things run

```text
this PC                                         devbox
  installed T3 Code   (untouched, keep it open)
  dev build: "T3 Code Dev"  ──ssh──►  T3 runtime 0.1.18, downloaded to %USERPROFILE%\.t3\runtime
    data: <worktree>\.t3\userdata               server data: %USERPROFILE%\.t3\userdata
```

## Before you start

- **This PC: nothing to do.** The dev build is a separate app named "T3 Code Dev". It has its own Electron profile (`t3code-dev`) and its own single-instance lock. Its data lives in `<worktree>\.t3\userdata`, copied once from a read-only snapshot of your real database. It never writes to `~\.t3\userdata`, so your installed app keeps working. You can leave the installed app open.
- **This PC: the first start is slow.** `vp run dev:desktop` builds the web app and the server first, which takes a few minutes. Stop it with Ctrl+C in that terminal.
- **Devbox: only if T3 Code is installed there too.** The SSH server uses the devbox's normal T3 data folder, `%USERPROFILE%\.t3\userdata`, the same way Linux hosts work today. That means:
  - **The devbox's T3 is running:** the dev build reuses its server and never stops it. Safe.
  - **The devbox's T3 is closed:** the dev build starts a 0.1.18 server on that same database. If the devbox's T3 is newer than 0.1.18, the old server may refuse to open the database or fail at startup. If it's older, the database is upgraded and the old app may need an update. I haven't tested either case.
  - **To be safe,** first run on the devbox: `Copy-Item -Recurse "$env:USERPROFILE\.t3\userdata" "$env:USERPROFILE\.t3\userdata-backup"`, with its T3 app closed. Or keep the devbox's T3 open during the try.
- **No T3 Code on the devbox:** nothing to prepare.

## Steps

1. In PowerShell, in this worktree: `Remove-Item Env:T3CODE_DEV_REMOTE_T3_SERVER_ENTRY_PATH -ErrorAction SilentlyContinue; vp run dev:desktop`
2. In the "T3 Code Dev" window: Settings → Connections → add the devbox as usual. Expected: it connects. The first connect installs the runtime and can take a few minutes.
3. Wait one minute. Expected: still connected.
4. Start a thread on it, and ask it to run `whoami` and `Get-Location`. Expected: both answer from the devbox.
5. Disconnect. On the devbox, run `Get-Process t3 -ErrorAction SilentlyContinue`. Expected: no server started by this try. A T3 that was already running on the devbox stays running.
6. If connect fails with `Win32_Process.Create returned N`, CIM is blocked (O2): send me N. For any other error, paste its text. If it mentions a version other than 0.1.18, say so (O1).
