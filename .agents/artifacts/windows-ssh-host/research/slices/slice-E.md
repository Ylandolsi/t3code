# Slice E: discussion #63380, issue #44018, PR #44019

Scope: read-only research via `gh` against pingdotgg/t3code, plus local `packages/ssh/src/tunnel.ts` at HEAD `85a41121fd`.
Roles are used for people. Line numbers are PR-head (`f7e67c35e8`) unless marked "base" (merge-base blob `8a50f7c45c89`, 2309 lines) or "HEAD" (2662 lines).

## 1. Discussion #63380

- Title: "# Support Windows hosts for SSH environments". Category Ideas. Created 2026-12-22 by the author. Not closed, `isAnswered` null.
- Environment (from body): Windows 11 (build 26100) VM with OpenSSH Server, default shell PowerShell (`pwsh`), key or password auth, Git for Windows installed.
- Exact errors in body:
  - Default PowerShell shell: `SshCommandError: sh : The term 'sh' is not recognized as the name of a cmdlet, function, script file, or operable program.` followed by the `sh -c 'case "${SHELL##*/}" in bash|zsh|ksh|fish|nu) exec "$SHELL" -l ...` command.
  - After Git's `sh` is put on the host PATH: `SshCommandError: Remote host MINGW64_NT-10.0-26100 x86_64 has no t3 release archive.`
- Expected (from body): either Windows host support (detect via PowerShell, download `win32-x64`, no `sh` needed) or an early clear error. Workarounds listed: headless `t3` on the host, WSL/Linux VM, or manual `ssh -t` with `pwsh`. Notes suggest mapping `MINGW64_NT-*`/`MSYS_NT-*`/`CYGWIN_NT-*` or rejecting them explicitly.
- Comments: 4 total, all by the author (author association NONE). None has replies.
  1. 2026-12-24, image only. id `DC_kwDORLtfbc4BO-aJ`, url `discussioncomment-20702857`.
  2. 2026-12-24, four screenshot images. id `DC_kwDORLtfbc4BO-b6`, url `discussioncomment-20702970`. Image contents unverified (not fetched).
  3. 2026-12-28, text: "a similar issue that was closed" linking #44018. id `DC_kwDORLtfbc4BPiFu`, url `discussioncomment-20849006`.
  4. 2026-12-29, text: "Hey @<maintainer handle>, would you accept a PR for this feature?" (the maintainer is tagged by name). id `DC_kwDORLtfbc4BPm-A`, url `discussioncomment-20868992`.
- Maintainer reply: none found. Totals show 4 comments, with no replies on any of them, and the discussion is not answered. A tag is not a reply.

## 2. Issue #44018

- Title: "[Feature]: Support Windows hosts as SSH remote environments". Created 2026-11-27T07:02:53Z by the author (association CONTRIBUTOR). No labels on the final state.
- Requested (body): when the remote Windows OpenSSH `DefaultShell` is `cmd.exe`, `powershell.exe`/`pwsh.exe`, or Git Bash, fall back to PowerShell launch/pairing/stop/log-tail/keepalive scripts; download and verify `t3-<version>-win32-{x64,arm64}.zip`; reuse `t3.exe __ssh-helper`; and add `MINGW*`/`MSYS*`/`CYGWIN*` zip support to the POSIX runner.
- Closed: 2026-11-27T07:06:14Z by a maintainer (association MEMBER). `state_reason` `not_planned`. Event actor is the same maintainer.
- Reason (closing comment, id `7212145177`, url `issues/44018#issuecomment-7212145177`): "It asks for new behaviour rather than reporting a defect, so it does not belong in the bug tracker and I'm closing it as not planned here. Feature ideas are discussed in Discussions: please post it there." The comment carries a `factory:feature-request` HTML marker.
- Timing: the issue was closed 3m 21s after creation. PR #44019 was opened 07:03:22Z, 29 seconds after the issue. The discussion (#63380) was created 2026-12-22, after the issue closed.

## 3. PR #44019 file by file (PR head `f7e67c35e8`)

Diff stats: `tunnel.ts` +224/-45, `windowsRemote.ts` +527 (new), `windowsRemote.test.ts` +190 (new). Total 941 additions, 45 deletions. Base for `tunnel.ts` is the merge-base blob with 2309 lines. The new `windowsRemote.ts` starts at PR-head file line 1 = diff line 648, so file line = diff line - 647. The test file uses file line = diff line - 451.

### `packages/ssh/src/tunnel.ts` (+224/-45)

- Imports from `./windowsRemote.ts` (PR-head lines ~55–64): the Windows builders, `isWindowsRemoteShellError`, `RemoteHostKind`, and two PowerShell-invocation constants.
- POSIX `REMOTE_RUNNER_SCRIPT` (hunk new lines 545–559): platform case adds `MINGW*|MSYS*|CYGWIN*` with `" x86_64"/" amd64"` → `win32-x64` and `" arm64"/" aarch64"` → `win32-arm64` (lines 548–549). Archive name switches to `.zip` for `win32-*`. The `tar.gz` "needs tar" check is now gated on the tar.gz case.
- Extraction (hunk new lines 579–617): for `.zip` it uses `${SYSTEMROOT}/System32/tar.exe` if present, otherwise `unzip`, otherwise errors out. The `.tar.gz` path keeps the original `tar -xzf` logic, now inside a `*)` case arm.
- `launchOrReuseRemoteServer` (hunk new lines 1295–1372): adds a `remoteHostKind` parameter defaulting to `"posix"`. Returns `remoteHostKind` too. If `remoteHostKind === "windows"` it runs `runWindowsLaunch()` directly. Otherwise it runs the POSIX launch and, on `Effect.catchIf` of `isWindowsRemoteShellError`, sets `resolvedHostKind = "windows"` and runs the PowerShell launch.
- `issueRemotePairingToken` (hunk new lines 1417–1460): same pattern. POSIX pairing first; on a Windows shell error it runs the PowerShell pairing.
- `stopRemoteServer` (hunk new lines 1490–1534): if `windows`, runs PowerShell stop. Otherwise `sh -s` stop, with fallback to PowerShell stop on a Windows shell error.
- `readRemoteServerLogTail` (hunk new lines 1538–1569): takes `remoteHostKind`. Windows uses the PowerShell log-tail script. No fallback here.
- `startSshTunnel` (hunk new lines 1677–1683 and 1753–1755): optional `remoteHostKind`. The ControlMaster keepalive command is `WINDOWS_CONTROL_MASTER_KEEPALIVE_ARGS` on Windows instead of `sh -c 'exec cat >/dev/null'`. Log-tail call passes `remoteHostKind` (line ~1917).
- `makeSshEnvironmentManager` (hunks at new lines 1970, 2134–2153, 2180, 2242, 2395, 2457): a `remoteHostKinds: Map<string, RemoteHostKind>` keyed by the tunnel key. Launch reads `cachedHostKind` (line 2137), passes it in, and stores the result after launch. Pairing, stop, and reconnect pass `remoteHostKinds.get(key) ?? "posix"`.

### `packages/ssh/src/windowsRemote.ts` (+527, new; file lines)

- `psSingleQuote` (line 31–32): PowerShell single-quote escaping by doubling `'`.
- `buildPowerShellEncodedCommandArgs` (line 35+): returns `powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand <base64(UTF-16LE)>`.
- `WINDOWS_POWERSHELL_STDIN_ARGS` (line 48–51): an encoded command that runs `& ([scriptblock]::Create([Console]::In.ReadToEnd()))` and propagates `$LASTEXITCODE`. So the script body is sent on stdin, not on the command line.
- `WINDOWS_CONTROL_MASTER_KEEPALIVE_ARGS` (line 53–54): encoded `[Console]::In.ReadToEnd() | Out-Null`.
- `WINDOWS_SHELL_ERROR_PATTERNS` (lines 56–66) and `isWindowsRemoteShellError` (line 73+): returns true only when `exitCode` is non-zero and stderr/stdout/message match one of the patterns. Patterns: English cmd.exe "is not recognized as an internal or external command", "operable program or batch file"; Simplified Chinese cmd.exe text; PowerShell "The term 'sh' is not recognized", "CommandNotFoundException"; Chinese PowerShell text.
- `buildWindowsResolveRunnerSnippet` (line 81+): a PowerShell preamble with `Acquire-LockFile` (line 94), `Release-LockFile` (line 138), and `Resolve-T3Command` (line 147).
  - `Resolve-T3Command`: if a node script path is set, it uses `node` on PATH. Otherwise it reuses a system `t3` whose `--version` equals `t3 v<version>`. Otherwise it installs into `~\.t3\runtime\versions\<version>`, guarded by a lock file.
  - Install: architecture from `PROCESSOR_ARCHITECTURE`/`PROCESSOR_ARCHITEW6432` (ARM64 → `win32-arm64`, AMD64 → `win32-x64`). Downloads `SHA256SUMS` and the zip with `curl.exe` (or `Invoke-WebRequest`). Verifies SHA256. Extracts with `System32\tar.exe --strip-components=1`, or `Expand-Archive` if tar.exe is missing. Checks that `t3.exe --version` runs, writes `.install-complete`, then moves the staging dir into place.
- `buildWindowsRemoteLaunchScript` (line 278+): takes the state key and launcher id. Resolves `t3`. Under `~\.t3\ssh-launch\<stateKey>` it reads `pid`, `port`, `managed`, `launcher`. It probes the default runtime via `__ssh-helper runtime-port`/`wait-ready`, and reuses a live server if one is ready. Otherwise it picks a port with `__ssh-helper pick-port` and starts `t3 serve --host 127.0.0.1 --port <p> --base-dir <home>` with `Start-Process` (hidden window, redirected logs, `T3CODE_NO_BROWSER=1`). It writes the state files, waits for readiness, and polls the runtime record. It ends by printing `{"remotePort":N,"serverKind":"managed"|"external"}`. A launch lock file (`ssh-launch\.launch.lock`) covers the whole script.
- `buildWindowsRemotePairingScript` (line 449+): resolves `t3` and runs `auth pairing create --base-dir <home> --json`.
- `buildWindowsRemoteStopScript` (line 469+): if the launcher id differs from the recorded one, prints `{"stopped":false}`. If the server is managed, it runs `Stop-Process -Force` on the recorded PID, waits up to 2 s, and throws if the process is still alive (keeping ownership files). It removes `pid`, `port`, `managed` and prints `{"stopped":true}`.
- `buildWindowsRemoteLogTailScript` (line 517+): prints the last 80 lines of `server.log` and `server.err.log`.

### `packages/ssh/src/windowsRemote.test.ts` (+190, new)

- Six `it` cases (described in Q5).

## 4. The 15 inline review comments (all by CodeRabbit bot, review `6084703365`, COMMENTED, 2026-11-27T07:14:17Z; comments created 07:14:12–07:14:13Z)

No human replies on any inline comment (`in_reply_to_id` null). Severity and category are the bot's labels in the comment text. Comment ids are `discussion_r<id>`.

Cygwin/Git Bash POSIX runner:

- `tunnel.ts:587` (Major, Functional Correctness), id `4716617973`: convert staging and archive paths with `cygpath -w` before calling `System32/tar.exe`; under Cygwin, POSIX paths are not resolved by native tar.exe.

Shell-error detection and cached host kind:

- `tunnel.ts:1360` (Major, Functional Correctness), id `4716617994`: missing-command detection fails for German `cmd.exe` errors (the bot's suggestion is locale-independent detection). This is the `isWindowsRemoteShellError` call in the launch fallback.
- `tunnel.ts:2137` (Major, Functional Correctness), id `4716617999`: revalidate a cached Windows classification when the SSH endpoint changes.

PowerShell quoting and encoding:

- `windowsRemote.ts:32` (Minor, Functional Correctness), id `4716618020`: escape typographic apostrophes in PowerShell literals.
- `windowsRemote.ts:401` (Major, Functional Correctness), id `4716618072`: preserve argument boundaries when starting `serve`.

Exit-code handling:

- `windowsRemote.ts:50` (Major, Functional Correctness), id `4716618029`: reset `$LASTEXITCODE` after the optional runtime-record poll.
- `windowsRemote.ts:162` (Minor, Functional Correctness), id `4716618043`: require a successful `--version` exit before selecting the system runner.

Locking and concurrency:

- `windowsRemote.ts:119` (Major, Stability and Availability), id `4716618034`: stale-lock reclaim can delete a lock another waiter just acquired.
- `windowsRemote.ts:512` (Minor, Stability and Availability), id `4716618083`: hold the launch lock while stop reads and clears state records.

Runtime state and replacement on reconnect:

- `windowsRemote.ts:363` (Minor, Stability and Availability), id `4716618054`: transfer the managed record to the new state key on the Windows launch path.
- `windowsRemote.ts:376` (Major, Functional Correctness), id `4716618062`: replace a managed Windows server when the runner changes on reconnect.
- `windowsRemote.ts:389` (Major, Stability and Availability), id `4716618066`: wait for the server-home owner before starting a replacement.

Process ownership:

- `windowsRemote.ts:502` (Major, Stability and Availability), id `4716618079`: verify process identity before force-stopping a recorded PID.

Tests:

- `windowsRemote.test.ts:117–136` (Minor, Maintainability), id `4716618007`: replace script token checks with behavior checks.
- `windowsRemote.test.ts:149` (Trivial, Maintainability), id `4716618013`: use the test clock for the simulated SSH retry.

Count by severity: Major 9, Minor 5, Trivial 1.

Bot-generated inline text is quoted in summary form only. The full review body was not read beyond its first ~1500 characters (the prompt-to-fix block).

## 5. How the PR ended, and what the test file asserts

- State: closed, not merged, `draft` false. Head `f7e67c35e8`. Labeled twice by the github-actions bot (2026-11-27 07:03:43Z and 07:04:35Z). Label names not fetched (unverified).
- Closed 2026-11-28T22:54:24Z by the PR author (event). A closing comment by the author (id `7247064079`, url `pull/44019#issuecomment-7247064079`, 2026-11-28T22:54:23Z) says #44018 was closed as not planned and "This PR is a feature addition, so it does not belong here either."
- Reviews: one review, by the CodeRabbit bot (`6084703365`). No maintainer or other human reviews. Issue-level comments: the CodeRabbit walkthrough (id `7212274595`, 2026-11-27T07:14:09Z) and the author's closing comment.
- PR body claims (author, unverified by me): `vp test run ... windowsRemote.test.ts` 6/6 passed, `typecheck` 0 errors, `vp fmt`, `vp lint`, `vp run knip:check` passed, and an end-to-end run of `WINDOWS_POWERSHELL_STDIN_ARGS` scripts against a real Windows 11 OpenSSH host.

Test file (`windowsRemote.test.ts`, 6 `it` cases):

1. Quoting: `psSingleQuote("it's $HOME")` equals `'it''s $HOME'`.
2. Encoding: `buildPowerShellEncodedCommandArgs` round-trips through base64 to UTF-16LE.
3. Error detection: five positive stderr strings (English cmd.exe, Chinese cmd.exe, PowerShell `sh` not recognized, `CommandNotFoundException`) and one negative (`Permission denied (publickey)`, exit 255).
4. Script builders: `assert.include` for `win32-x64`, `win32-arm64`, `__ssh-helper`, `System32\\tar.exe` (launch); `pairing` (pairing); `Stop-Process` (stop); `server.log` (log tail); `-EncodedCommand` in keepalive args.
5. POSIX runner: `SshTunnel.buildRemoteT3RunnerScript` output contains `T3_PLATFORM_KEY="win32-x64"`, `win32-arm64`, `.zip`, and `System32/tar.exe`.
6. Fallback (`it.live`): `launchOrReuseRemoteServer` with a fake `ChildProcessSpawner`. The first spawned command returns exit 1 with the cmd.exe error; the second returns `{"remotePort":3773,"serverKind":"external"}`. Asserts `remotePort`, `remoteServerKind`, `remoteHostKind === "windows"`, two commands spawned, the first includes `sh`, the second includes `-EncodedCommand`. The synthetic target is a documentation-range IP literal (omitted here).

What the tests assert versus run:

- Asserts by string containment on generated PowerShell and POSIX text: 4 and 5 above, plus the first half of 1 and 3.
- Executes code: 1, 2, 3 (pure functions) and 6 (fake spawner).
- Does not run PowerShell, `t3`, the generated launch/stop/pairing scripts, a download, the SHA256 check, or the lock logic.

## 6. PR content vs HEAD (`85a41121fd`, `tunnel.ts` 2662 lines)

Merge-base blob is 2309 lines; PR head is 2488. HEAD's blob differs from the merge-base blob, so PR line numbers do not map to HEAD.

Code the PR modifies that exists on HEAD (HEAD line numbers):

- POSIX runner `REMOTE_RUNNER_SCRIPT` at line 668. The `case "$(uname -s) $(uname -m)"` has only `Darwin arm64`, `Linux arm64|aarch64`, `Linux x86_64|amd64` (lines 716–718). No `MINGW`, `MSYS`, `CYGWIN`, or `.zip` anywhere in `tunnel.ts` (grep confirmed). The `tar.gz` name is at line 721; `tar -xzf` at line 747.
- `buildRemoteT3RunnerScript` at 1412; `buildRemoteLaunchScript` 1450; `buildRemotePairingScript` 1475; `buildRemoteStopScript` 1487; `buildRemoteLogTailScript` 1495; `remoteLoginShellArgs` 1503.
- `launchOrReuseRemoteServer` 1511; `issueRemotePairingToken` 1581; `stopRemoteServer` 1636 (its `sh -s` call and `buildRemoteStopScript` call around 1652); `readRemoteServerLogTail` 1663 (`buildRemoteLogTailScript` call at 1673); `startSshTunnel` 1789; ControlMaster keepalive `"sh -c 'exec cat >/dev/null'"` at 1877; log-tail call at 2039; `makeSshEnvironmentManager` 2083; launch call at 2296; pairing call at 2569.
- Constants the PR references all exist on HEAD: `REMOTE_READY_TIMEOUT_MS` (73), `REMOTE_ARCHIVE_CHECKSUMS_SECONDS` (82), `REMOTE_LAUNCH_LOCK_WAIT_SECONDS` (104), `REMOTE_ARCHIVE_LAUNCH_TIMEOUT_MS` (85), `REMOTE_LAUNCH_TIMEOUT_MS` (115), `isNodeScriptRunner` (166), plus the archive/lock/update-marker constants.
- `__ssh-helper` subcommands used by the PR (`pick-port`, `wait-ready`, `runtime-port`) exist in `apps/server/src/cli/sshHelper.ts` (lines 46, 89, 112).
- `packages/shared/src/cliRelease.ts` already lists `win32-arm64` and `win32-x64` (lines 18–19) and names them `.zip` (line 42). `cliReleaseDownloadBaseUrl` exists.

Code that does not exist on HEAD:

- `packages/ssh/src/windowsRemote.ts` and `windowsRemote.test.ts` (both new in the PR; no such files at HEAD).
- `RemoteHostKind`, `isWindowsRemoteShellError`, the `remoteHostKind` parameter, and the `remoteHostKinds` map. None of these appear in `apps/` or `packages/` at HEAD (grep).

Base-line references that no longer match:

- The review comments' line numbers (`587`, `1360`, `2137`) are PR-head numbers. At HEAD:
  - `tunnel.ts:587` is a shell comment ("directory keeps its own pid, and rmdir refuses a late publication") in a script before `REMOTE_RUNNER_SCRIPT`.
  - `tunnel.ts:1360` is `REMOTE_MANAGED="$(cat "$MANAGED_FILE" ...)"`.
  - `tunnel.ts:2137` is `    }`.
- The same numbers in the merge-base file are also different code: base 587 is `fi` near `T3_STAGING`, base 1360 is `}`, base 2137 is `);`.
- The diff hunk headers' base-line numbers (e.g. `@@ -535`, `@@ -1254`, `@@ -1976`) do not match HEAD either. Mapping of the same symbols:

| Symbol                        | merge-base | PR head | HEAD |
| ----------------------------- | ---------- | ------- | ---- |
| Darwin arm64 mapping (runner) | 535        | 545     | 716  |
| `launchOrReuseRemoteServer`   | 1251       | 1292    | 1511 |
| `issueRemotePairingToken`     | 1315       | n/a     | 1581 |
| `stopRemoteServer`            | 1370       | 1489    | 1636 |
| `readRemoteServerLogTail`     | 1397       | n/a     | 1663 |
| `startSshTunnel`              | 1515       | 1669    | 1789 |
| `sh -c 'exec cat'` keepalive  | 1601       | n/a     | 1877 |
| `makeSshEnvironmentManager`   | 1809       | 1966    | 2083 |

Unverified: the PR-head mapping for `issueRemotePairingToken`, `readRemoteServerLogTail`, and the keepalive line were taken from hunk ranges and not confirmed by grep.
