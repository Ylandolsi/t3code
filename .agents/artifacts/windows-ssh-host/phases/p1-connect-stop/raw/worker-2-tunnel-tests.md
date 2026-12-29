# Worker 2: host-kind tests in `packages/ssh/src/tunnel.test.ts`

You own ONE file: `packages/ssh/src/tunnel.test.ts` (append one new `describe` block at the end; do not change existing tests or imports except adding what you need). Edit nothing else. Do not commit. Sub-agents are not allowed.

Read first (in full): `packages/ssh/src/tunnel.ts` lines 1-60, and the new `launchForHost` / `probeHostKind` / `hostKinds` code in `makeSshEnvironmentManager` plus the new `hostKind` parameters on `launchOrReuseRemoteServer`, `issueRemotePairingToken`, `stopRemoteServer` (search `hostKind`). Then `packages/ssh/src/windowsRemote.ts` lines 1-50. Then `tunnel.test.ts` lines 40-115 (helpers `makeSuccessfulProcess`, `makeRunningProcess`, `commandArgs`, `ARCHIVE`) and lines 380-450 (a manager test with a stub spawner: copy that pattern). Also `C:/Users/USER/.claude/skills/work-mode/references/implementer-rules.md` "Testing Guidelines".

Design (what must hold): Linux/macOS launch is unchanged: POSIX runs first; only a launch that ran remotely and failed with an exit code other than 255 (and not null) triggers ONE probe call `echo %OS% $env:OS`; a Windows answer retries the launch through `powershell.exe ... -EncodedCommand` and caches "windows" for that target inside the manager.

## Cases (new `describe("windows host kind", ...)`, all platforms, stub spawner, no real ssh)

Make a stub spawner that records every ssh remote command (the args after `--` and the host: `command.args.slice(command.args.indexOf("--") + 2)`) and its stdin text (see `captureLauncherFor` in `packages/ssh/src/launcherTestHarness.ts` for reading stdin), lets you script per-call results `{ exitCode, stdout, stderr }`, and answers `-G` (ssh config) calls and the `-N` tunnel process like the existing tests do. Use `SshTunnel.SshEnvironmentManager` with `ensureEnvironment` / `disconnectEnvironment`, as the existing test at line ~435 does.

1. POSIX launch succeeds: exactly one remote command for the launch; its args equal the literal `["sh", "-c", "'case \"${SHELL##*/}\" in bash|zsh|ksh|fish|nu) exec \"$SHELL\" -l -c \"exec sh -s -- <KEY>\" ;; *) exec sh -l -s -- <KEY> ;; esac'"]` (KEY = `yield* remoteStateKey(target)`; no launcher id), stdin equals `SshTunnel.buildRemoteLaunchScript(ARCHIVE)`, and no recorded command contains `%OS%`.
2. Launch fails with ssh exit 255: no probe; the manager fails with the original `SshCommandError` (exitCode 255).
3. Launch fails with exit 1 and the probe answers `Windows_NT $env:OS` (cmd) -> then the same with `%OS%\nWindows_NT\n` (PowerShell) as two rows: recorded order is [posix launch, probe, windows launch]; the windows launch args start with `powershell.exe` and end with an `-EncodedCommand` value; stdin of the windows launch is a PowerShell script that contains the state key. After `disconnectEnvironment(target)` and a second `ensureEnvironment`, the commands recorded after the first ensure contain NO probe and NO `sh` command (windows stop via powershell args, then windows launch).
4. Launch fails with exit 1 and the probe answers `%OS% :OS` (sh): the manager fails with the original exit-1 `SshCommandError`; exactly [posix launch, probe] recorded.
5. Launch fails with exit null (spawn error or timeout, like `new SshCommandError({ exitCode: null, ... })` produced by the stub failing the spawn): no probe.
6. Pairing on a windows host: `ensureEnvironment(target, { issuePairingToken: true })` where the host is windows: the pairing command uses `powershell.exe` args and its stdout `{"credential":"pair-token-1"}\n` is returned as `pairingToken`.

Expected values are written out, never computed by the code under test. Keyed rows for tables. Every test must be able to fail: say in a one-line comment which production change would turn it red (e.g. "probing before every launch fails case 1").

## Checks you run

`vp test run packages/ssh/src/tunnel.test.ts -t "windows host kind"` and `vp run check packages/ssh/src/tunnel.test.ts`. Both must pass. Run nothing else (no repo-wide runs). Never kill processes by name.

## Report (short)

Cases written, command outputs (counts), anything in `tunnel.ts` that looks wrong (report, do not edit).
