# Phase 1 implement report: Windows host connects, runs a thread, disconnects safely

Commit: `67a5ecce75` on `t3/review-discussion-63380-closed-issue` (not pushed). One commit, no 1.1/1.2 split: 533 production lines added (`windowsRemote.ts` 387, `tunnel.ts` +146/-13), under the ~600 line cap. Tests are longer than production (1057 test lines, 323 harness lines): the phase rows ask for real-PowerShell proof, and the harness builds a fake `t3.exe` and a local release.

## What changed

- `packages/ssh/src/windowsRemote.ts` (new): `psQuote`, `powerShellStdinArgs`, probe + `parseHostKindProbe`, launch / pairing / stop scripts.
- `packages/ssh/src/tunnel.ts`: `hostKind` parameter on launch, pairing, stop; manager `hostKinds` map, `probeHostKind`, `launchForHost`. POSIX code and argv untouched.
- Nothing outside `packages/ssh`. `packages/shared` only imported (`cliArchiveFileName`).

## Decisions I made inside the edges

- The stdin reader reads raw bytes and decodes UTF-8 (a console code page would break typographic quotes). It also sets `$ProgressPreference` first (else `powershell.exe` 5.1 puts a CLIXML progress record on stderr ahead of any error) and resets `PSModulePath` to its own (found by the real-shell tests: a PowerShell 7 default shell passes its module path down and 5.1 then cannot load `Get-FileHash`). This is a real risk on a devbox whose default shell is `pwsh`.
- A probe runs only for ssh exit codes that are neither 255 nor null (a timeout or spawn failure has no exit code).
- Launch lock files and install lock files are deleted on release (best effort), so `versions\` holds nothing after a failed install.
- Archive names come from `cliArchiveFileName` in TypeScript (both arches embedded); the script picks by `PROCESSOR_ARCHITECTURE`.
- Node-script runner on a Windows host: clear error "needs a released t3 version" (dev runner cannot run there).
- Not in P1 (as outlined): replace on runner change, migration grace, shutdown wait, sibling-alias adoption, update-marker wait, log tail script, mux hold, cache re-check. The launch script still prints the last 40 log lines when the server is not ready.
- Stop after an app restart (no cached host kind) runs the POSIX stop and fails; a launch always comes first in a session, so the try is not affected. Worth a P2 look.

## phase.md rows

All "real PowerShell" rows run under `powershell.exe` 5.1 and `pwsh` on this PC (win32 only; CI Linux skips them; `windows-tests.yml` runs them). "mock" rows run everywhere.

| Row                                                                                           | Proven by                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux/macOS launch succeeds, no probe, argv/stdin byte-identical                              | `tunnel.test.ts` "runs one POSIX launch and no probe…" (literal argv, stdin == `buildRemoteLaunchScript`)                                                                                                               |
| exit 255: no probe, original error                                                            | `tunnel.test.ts` exit-255 case (+ null exit case)                                                                                                                                                                       |
| exit ≠ 255, probe Windows (cmd and PowerShell output): Windows launch, cached, no later probe | `tunnel.test.ts` two rows (order [posix, probe, windows]; after disconnect+ensure no probe, no sh)                                                                                                                      |
| exit ≠ 255, probe sh: original error                                                          | `tunnel.test.ts`                                                                                                                                                                                                        |
| quoting round trip (apostrophes, typographic quotes, spaces)                                  | `windowsRemote.test.ts` table + real-shell round trip (5 values × 2 shells)                                                                                                                                             |
| Windows argv decodes to stdin reader; cmd and PowerShell default shells                       | `windowsRemote.test.ts` (args shape, decode) + real run under simulated cmd and PowerShell shells. A PowerShell default shell reports any failing native command as exit 1, so only failure survives (scripts exit 0/1) |
| first install, good checksum                                                                  | `windowsRemoteScripts.test.ts`                                                                                                                                                                                          |
| bad checksum / failed download                                                                | same; nothing left in `versions\`                                                                                                                                                                                       |
| complete install / `t3` on PATH: no download                                                  | same                                                                                                                                                                                                                    |
| launch with no server (CIM, record, JSON)                                                     | same: records `pid port managed launcher started`, server alive after the script exits                                                                                                                                  |
| live recorded server reused                                                                   | same                                                                                                                                                                                                                    |
| unrecorded live server adopted as `external`                                                  | same                                                                                                                                                                                                                    |
| two launches at once                                                                          | same: one `serve` call                                                                                                                                                                                                  |
| server not ready                                                                              | same: non-zero, tree killed, records removed                                                                                                                                                                            |
| pairing                                                                                       | script test (credential line) + tunnel mock (parsed as `pairingToken`)                                                                                                                                                  |
| stop ours (tree) / PID reused (3 variants) / other launcher / external                        | same file, 4 tests (+3-row table)                                                                                                                                                                                       |
| server outlives the SSH session                                                               | **Not proven**: only that it outlives the launching script. Live (devbox try)                                                                                                                                           |
| `whoami` / `Get-Location` thread                                                              | **Not proven**: live (devbox try)                                                                                                                                                                                       |
| disconnect leaves no `t3` server                                                              | **Not proven** on a real host: live. The stop script itself is proven above                                                                                                                                             |

## Numbers (commit `67a5ecce75`, this Windows PC)

- `vp test run packages/ssh/src/windowsRemote.test.ts packages/ssh/src/windowsRemoteScripts.test.ts`: 62 passed (26 + 36), 0 failed, 0 skipped.
- `vp test run packages/ssh/src/tunnel.test.ts`: 92 passed, 16 failed, 14 skipped (122 incl. 7 new, all passing). All 16 failures are in "SSH launch during desktop update": `spawnSync /bin/sh ENOENT` (the POSIX launcher harness cannot start `/bin/sh` on this PC). I did not re-run them on a clean tree; the harness and tests are untouched by this commit.
- `vp run check packages/ssh`: clean (format, lint, types).
- `vp run check:changed`: all steps pass except the changed-package test step, which fails only on those 16 tests. Knip's two unused harness exports were fixed.
- Break-it, each red then restored: no `CreationDate` check → PID-reused stop test fails; no checksum compare → bad-checksum test fails; no `runtime-port` adopt → adopt test fails; lock not exclusive → concurrent-launch test fails; probe before every launch → 7 new tunnel tests fail. Not done: "stuck lock held past exit" (the exclusive-lock break covers the lock).

## O1: the try build and its one command

- The dev desktop uses the node-script runner (which a Windows host cannot run) only when `T3CODE_DEV_REMOTE_T3_SERVER_ENTRY_PATH` is set (`DesktopConfig.ts:49`, `DesktopSshEnvironment.ts:89-101`). Otherwise it pins the archive to `app.getVersion()`, which in dev should be `apps/desktop/package.json` = `0.1.18`. Release `v0.1.18` is the newest stable and has `t3-0.1.18-win32-x64.zip` and `SHA256SUMS`; its `t3.exe` has `pick-port`, `wait-ready` (with host), `runtime-port`. No release code changes.
- Unverified: that Electron reports 0.1.18 in dev. If the first connect says it cannot download a different version, the message names it.
- **You do** (PowerShell, in this worktree):

```powershell
Remove-Item Env:T3CODE_DEV_REMOTE_T3_SERVER_ENTRY_PATH -ErrorAction SilentlyContinue; vp run dev:desktop
```

Then Settings → Connections → add the devbox (its current default shell), and follow the outline's Manual Verification. If connect fails with "Win32_Process.Create returned N", CIM is blocked (O2): report the number.

## Still owed (user): the three live rows, after this phase.

## DeepSeek V4.1 Flash workers (all `isolation: shared`, no commits)

| Task                                                                                                                                                          | Files                          | Kept / changed / rejected                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 pure tests                                                                                                                                                  | `windowsRemote.test.ts`        | Kept. I changed one test: its premise (exit 7 through a PowerShell shell) was wrong; now expects a failing status. Worker's "defect" report rejected (not a script bug).                |
| 2 tunnel tests                                                                                                                                                | `tunnel.test.ts`               | Kept as written (7 tests). Its three suspected defects: log-tail on Windows = P2; early cache = design D4; node-script timeout = intended.                                              |
| 3 script tests                                                                                                                                                | `windowsRemoteScripts.test.ts` | Kept. Its 16 `powershell.exe` failures found the `PSModulePath` bug (fixed in the production wrapper, not by weakening tests). It dropped the 120 s per-test timeout (lint rule), fine. |
| I wrote the harness (`windowsRemoteTestHarness.ts`, fake `t3.exe` in C#) myself and checked every worker output by running it and by the break-it runs above. |
