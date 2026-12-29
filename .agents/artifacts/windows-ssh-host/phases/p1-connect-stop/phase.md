# Phase 1: a Windows host connects, runs a thread, and disconnects safely

Tackles: U1, U2, U3 in part
You can try: the devbox try, about 10 minutes: see [How to try](#how-to-try). It proves the three live rows.

Lane: **full**. Design: [D1–D11](../../04-design-discussion-windows-ssh-host.md). Before the demo: the main path, plus what is unsafe or hard to undo.

## How to try

Written after the build (R14): the exact command and the setup were known only then.

### Where things run

```text
this PC                                         devbox
  installed T3 Code   (untouched, keep it open)
  dev build: "T3 Code Dev"  ──ssh──►  T3 runtime 0.1.18, downloaded to %USERPROFILE%\.t3\runtime
    data: <worktree>\.t3\userdata               server data: %USERPROFILE%\.t3\userdata
```

### Before you start

- **This PC: nothing to do.** The dev build is a separate app named "T3 Code Dev". It has its own Electron profile (`t3code-dev`) and its own single-instance lock. Its data lives in `<worktree>\.t3\userdata`, copied once from a read-only snapshot of your real database. It never writes to `~\.t3\userdata`, so your installed app keeps working. You can leave the installed app open.
- **This PC: the first start is slow.** `vp run dev:desktop` builds the web app and the server first, which takes a few minutes. Stop it with Ctrl+C in that terminal.
- **Devbox: only if T3 Code is installed there too.** The SSH server uses the devbox's normal T3 data folder, `%USERPROFILE%\.t3\userdata`, the same way Linux hosts work today. That means:
  - **The devbox's T3 is running:** the dev build reuses its server and never stops it. Safe.
  - **The devbox's T3 is closed:** the dev build starts a 0.1.18 server on that same database. If the devbox's T3 is newer than 0.1.18, the old server may refuse to open the database or fail at startup. If it's older, the database is upgraded and the old app may need an update. I haven't tested either case.
  - **To be safe,** first run on the devbox: `Copy-Item -Recurse "$env:USERPROFILE\.t3\userdata" "$env:USERPROFILE\.t3\userdata-backup"`, with its T3 app closed. Or keep the devbox's T3 open during the try.
- **No T3 Code on the devbox:** nothing to prepare.

### Steps

1. In PowerShell, in this worktree: `Remove-Item Env:T3CODE_DEV_REMOTE_T3_SERVER_ENTRY_PATH -ErrorAction SilentlyContinue; vp run dev:desktop`
2. In the "T3 Code Dev" window: Settings → Connections → add the devbox as usual. Expected: it connects. The first connect installs the runtime and can take a few minutes.
3. Wait one minute. Expected: still connected.
4. Start a thread on it, and ask it to run `whoami` and `Get-Location`. Expected: both answer from the devbox.
5. Disconnect. On the devbox, run `Get-Process t3 -ErrorAction SilentlyContinue`. Expected: no server started by this try. A T3 that was already running on the devbox stays running.
6. If connect fails with `Win32_Process.Create returned N`, CIM is blocked (O2): send me N. For any other error, paste its text. If it mentions a version other than 0.1.18, say so (O1).

## Expected and result

| Use case | Case                                                                          | Expected                                                                                                                                          | Where                         | Proven by | Result |
| -------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | --------- | ------ |
| U1       | Linux/macOS launch succeeds                                                   | argv and stdin byte-identical to today; no probe call                                                                                             | mock                          |           |        |
| U1       | launch fails with ssh exit 255                                                | no probe; original error returned                                                                                                                 | mock                          |           |        |
| U1       | launch fails (exit ≠ 255), probe says `Windows_NT` (cmd or PowerShell output) | Windows launch runs; kind cached; next ensure sends no probe                                                                                      | mock                          |           |        |
| U1       | launch fails (exit ≠ 255), probe says `sh` output                             | original error returned                                                                                                                           | mock                          |           |        |
| U1       | values in scripts (apostrophes, typographic quotes, spaces)                   | quoted as PowerShell literals, round trip exact                                                                                                   | mock + real PowerShell        |           |        |
| U1       | Windows argv                                                                  | `powershell.exe … -EncodedCommand` decodes to the stdin reader; works under cmd and PowerShell default shells                                     | mock + real PowerShell        |           |        |
| U1       | first install, good checksum                                                  | runtime in `versions\<v>\`, `.install-complete` written, `t3.exe --version` ran                                                                   | real PowerShell, fake release |           |        |
| U1       | install, bad checksum or failed download                                      | non-zero exit with a clear message; nothing left in `versions\`                                                                                   | real PowerShell, fake release |           |        |
| U1       | install already complete, or `t3` on PATH prints `t3 v<v>`                    | no download                                                                                                                                       | real PowerShell               |           |        |
| U1       | launch with no server                                                         | starts via CIM outside the session; records pid, CreationDate, port, `managed`, launcher; prints `{"remotePort","serverKind"}` after `wait-ready` | real PowerShell, fake t3      |           |        |
| U1       | launch with our live recorded server                                          | reused; no second server                                                                                                                          | real PowerShell, fake t3      |           |        |
| U1       | live server in `~/.t3/userdata` that we did not record                        | adopted as `external`; nothing started                                                                                                            | real PowerShell, fake t3      |           |        |
| U1       | two launches at once                                                          | second waits on the lock, then reuses                                                                                                             | real PowerShell               |           |        |
| U1       | server not ready in time                                                      | non-zero exit; started server killed; record removed                                                                                              | real PowerShell, fake t3      |           |        |
| U1       | pairing                                                                       | prints `{credential}` from `t3.exe auth pairing create --json`; parsed as today                                                                   | real PowerShell + mock        |           |        |
| U3       | stop our running server                                                       | server and its children end; record removed; `{"stopped":true}`                                                                                   | real PowerShell, fake t3      |           |        |
| U3       | stop when pid's exe, args or CreationDate differ (PID reused)                 | nothing killed; record removed; `{"stopped":true}`                                                                                                | real PowerShell               |           |        |
| U3       | stop with a different launcher id                                             | nothing killed; `{"stopped":false}`                                                                                                               | real PowerShell               |           |        |
| U3       | stop an `external` server                                                     | nothing killed                                                                                                                                    | real PowerShell               |           |        |
| U1       | server outlives the launch SSH session                                        | still serving a minute later                                                                                                                      | live (devbox try)             |           |        |
| U2       | thread runs a command on the devbox                                           | `whoami` and `Get-Location` answer                                                                                                                | live (devbox try)             |           |        |
| U3       | disconnect from desktop                                                       | `Get-Process t3` on the devbox shows no server                                                                                                    | live (devbox try)             |           |        |

**After the demo** (not findings yet): cache re-check, replace on runner change, log tail, mux hold, Git Bash error.

## Break it and see red

- Killing a process that is not ours → make stop skip the CreationDate check → the PID-reused stop test fails → undo.
- Wrong host, Linux broken → make the probe run before every launch → the "no probe on success" test fails → undo.
- Corrupt runtime installed → skip the checksum compare → the bad-checksum install test fails → undo.
- Two servers on one database → skip the `runtime-port` adopt check → the adopt test fails → undo.
- Stuck lock → leave the lock handle open past exit → the concurrent-launch test times out → undo.
- The real-PowerShell tests run only on win32 (`it.skipIf(process.platform !== "win32")`, like the POSIX shell tests on win32); CI is Linux, so they run on this PC and in `windows-tests.yml` only. Name that in the report.

## Checked

- **Build tested:**
- **Numbers:**
- **Still owed:** the three live rows, the user, after this phase.
- **Closing check:**

## Review found

-
