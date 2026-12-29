# Worker 3: real-PowerShell tests for the Windows scripts

You own ONE file: `packages/ssh/src/windowsRemoteScripts.test.ts` (create it). Edit nothing else (the harness `windowsRemoteTestHarness.ts` and `windowsRemote.ts` are read-only for you; report problems instead). Do not commit. Sub-agents are not allowed.

Read first, in full: `packages/ssh/src/windowsRemoteTestHarness.ts` (fake `t3.exe`, fake release, `runScript`, helpers), `packages/ssh/src/windowsRemote.ts` (the scripts; read the PowerShell, it is the behaviour under test), `C:/Users/USER/.claude/skills/work-mode/references/implementer-rules.md` "Testing Guidelines", and `.agents/artifacts/windows-ssh-host/phase-1/phase.md` rows marked "real PowerShell" (the cases below are those rows; do not drop or weaken any).

Shape: `import { assert, describe, it } from "@effect/vitest"`; `describe.skipIf(!onWindows)` around everything, then `describe.each(shellsOnThisPc)("%s", (shell) => {...})`. Use plain async `it("...", async () => {...})` tests. Each test: `const host = makeFakeHost()` in `beforeEach`, and in `afterEach` `killRecorded(host)` then `host.cleanup()`. Test timeout 120_000 ms. Keyed rows for tables; named values; expected values written out; no sleeps beyond waiting on a real condition (poll `processAlive` with a short loop and a deadline). Never kill by process name; only pids you got from the harness or state files.

Cases (one test each unless a table fits; each name states setup and outcome):
INSTALL (use `launchScript` with `launcherId: "a".repeat(32)`; the first launch also starts a server, that is fine; assert on install effects):

1. first install, good checksum: after a launch, `versions\9.9.9\t3.exe` and `versions\9.9.9\.install-complete` (content `9.9.9`) exist, `.staging-*` entries are gone, and `host.callsLog()` contains `version` (the fake's `--version` ran).
2. bad checksum: overwrite `SHA256SUMS` in `host.releaseDir/v9.9.9` so the hash is 64 zeros -> exit status non-zero, stderr contains `Checksum mismatch`, and `versions` has no `9.9.9` dir and no `.staging-*` entry.
3. failed download: delete the release dir -> non-zero, stderr contains `Could not download t3 9.9.9`, nothing left in `versions`.
4. install already complete: run a launch once, stop the server (case in STOP), delete the release dir, run launch again -> succeeds (no download needed). And separately: a `t3.exe` on PATH (`installFakeOnPath`, pass `extraPath`) printing `t3 v9.9.9` with the release dir deleted -> launch succeeds and `versions\9.9.9` does not exist.
   LAUNCH:
5. no server: stdout is one JSON line `{"remotePort":<N>,"serverKind":"managed"}` with N a number in the scanned range; state files `pid`, `port` (== N), `managed` (`managed`), `launcher` (the id), `started` exist; the pid is alive and is a `t3.exe` (check via `Get-CimInstance` or `tasklist /FI "PID eq <pid>"`); `callsLog()` has exactly one `serve <N>`; the server answers (TCP connect to N).
6. server outlives the launching process (the script has exited): pid still alive 2 s after `runScript` resolved.
7. our live recorded server: a second launch prints the same port and `managed`, pid file unchanged, `callsLog()` still has exactly one `serve` entry.
8. a live server in the default home that we did not record: first install via a launch then stop it (so the runtime exists, state cleared), then `startUnrecordedServer(host, port)` and wait until `userdata\server-runtime.json` exists; launch -> `serverKind` `external`, `managed` file `external`, no `pid` file, and `callsLog()` has no new `serve` entry. Kill that server's pid at the end (you have it from the return value) with `taskkill /PID <pid> /T /F`.
9. two launches at once (start both `runScript` before awaiting either; use `Promise.all`): both exit 0, both print the same `remotePort`, exactly one `serve` in `callsLog()`.
10. server not ready in time: write `never-ready` to `host.t3Home/fake-mode`, launch with `readyTimeoutMs: 1500` -> non-zero, stderr contains `did not become ready`, no `pid`/`port`/`managed`/`started` files, and the server pid you read from `host.t3Home/fake-calls`... use the child/own pid: before the launch fails you cannot read the pid, so assert instead that `fake-child.pid` (host.t3Home) names a process that is no longer alive after the script exits (the tree was killed).
11. pairing: `pairingScript(host)` -> exit 0, stdout line `{"credential":"fake-pairing-credential"}`.
    STOP (start a server with `launchScript` first, read `pid` and `host.t3Home/fake-child.pid`):
12. stop our server: `stopScript()` -> stdout `{"stopped":true}`, exit 0, server pid and the fake child pid are no longer alive, `pid`/`port`/`managed`/`started` files gone.
13. PID reused, table of three keyed rows, each: tamper, run `stopScript()`, expect stdout `{"stopped":true}`, the server pid STILL alive, record files removed (kill the server yourself at the end):

- `started` file content replaced with `1` (creation time differs);
- `port` file replaced with `1` (arguments differ: the process serves another port);
- `pid` file replaced with the pid of an unrelated process you spawn (`ping -n 120 127.0.0.1` via `child_process.spawn`) so the executable differs; assert that unrelated process is still alive and kill it at the end.

14. different launcher id: `stopScript("b".repeat(32))` -> `{"stopped":false}`, server still alive, record files intact.
15. external server: write `managed` = `external` (after the launch above) and remove nothing else -> stop leaves the server alive, prints `{"stopped":true}`, removes the files.

Checks you run: `vp test run packages/ssh/src/windowsRemoteScripts.test.ts` (all cases, both shells where present) and `vp run check packages/ssh/src/windowsRemoteScripts.test.ts`. Run nothing else. If a case fails because of the scripts or the harness, do NOT edit them: report the exact failure, the script lines involved and your diagnosis, and keep the test as the row demands. After every run, make sure no `t3.exe` fake you started is left alive (kill only pids you know).

Report (short): cases written, counts passed/failed/skipped per shell, failures with diagnosis.
