# Slice A: ssh remote command, script delivery, runner, quoting, options, tests

Scope: `packages/ssh/src/{tunnel,command,auth,config,errors}.ts`, `tunnel.test.ts`, `command.test.ts`, `auth.test.ts`, `launcherTestHarness.ts`. All line numbers checked against the live files in this worktree. Nothing was run; every claim below is from reading source.

Test status legend used below: **read** = read the code only, **run** = executed (none were run for this slice).

---

## 1. Remote command strings sent over ssh

ssh is always spawned directly with an argv array, never through a local shell (`command.ts:283-296`, comment at `command.ts:22-23`). The argv after the host spec is `remoteCommandArgs`. The host spec comes from `buildSshHostSpec` (`command.ts:94-103`, `user@alias` or `alias`) and is placed after `--` (`command.ts:270-281`).

**Launch and reuse** (`tunnel.ts:1526-1537`):

- `launchArgs` is `stateKey` or `stateKey + " " + validLauncherId` (`tunnel.ts:1528`).
- `remoteCommandArgs: remoteLoginShellArgs(launchArgs)` (`tunnel.ts:1535`).
- `remoteLoginShellArgs` (`tunnel.ts:1503-1510`):
  ```
  "sh", "-c", shellSingleQuote(
    `case "\${SHELL##*/}" in bash|zsh|ksh|fish|nu) exec "$SHELL" -l -c "exec sh -s${args ? ` -- ${args}` : ""}" ;; *) exec sh -l -s${args ? ` -- ${args}` : ""} ;; esac`,
  )
  ```
  With a launch ID, the remote shell receives roughly:
  `sh -c 'case "${SHELL##*/}" in bash|zsh|ksh|fish|nu) exec "$SHELL" -l -c "exec sh -s -- <stateKey> <launcherId>" ;; *) exec sh -l -s -- <stateKey> <launcherId> ;; esac'`
- Quoting: the single quotes produced by `shellSingleQuote` are literal characters in the argv element. They exist for the remote login shell, not the local one. The `args` are unquoted; this is safe only because `stateKey` is 16 hex chars (`command.ts:83-92`, slice of sha256) and `launcherId` must match `/^[0-9a-f]{32}$/` (`tunnel.ts:1483-1485`).
- Shell syntax: POSIX `sh` for the wrapper and the payload. The wrapper branches on `$SHELL` for bash/zsh/ksh/fish/nu so those shells read their login profile first; any other shell (csh, pwsh, ...) gets plain `sh -l -s`. The comment at `tunnel.ts:1501-1502` states this.

**Pairing token** (`tunnel.ts:1597-1600`): `remoteCommandArgs: remoteLoginShellArgs()` (no args, so the payload is `exec sh -s` / `exec sh -l -s`). Stdin: `buildRemotePairingScript`.

**Stop** (`tunnel.ts:1650-1653`): `remoteCommandArgs: ["sh", "-s"]`, stdin `buildRemoteStopScript(stateKey, validLauncherId(launcherId))`. No login-shell wrapper.

**Log tail** (`tunnel.ts:1671-1674`): `remoteCommandArgs: ["sh", "-s"]`, `timeoutMs: 10_000`, stdin `buildRemoteLogTailScript`.

**Tunnel, direct forward** (`tunnel.ts:1834-1855`): no remote command. Args are `-n -N -L <localPort>:<remoteHost>:<remotePort> -- <hostSpec>`, so ssh only forwards.

**Tunnel, ControlMaster mux client** (`tunnel.ts:1866-1882`): `-T -L 127.0.0.1:<port>:<forward> -- <hostSpec> "sh -c 'exec cat >/dev/null'"`. The remote command is one argv element (`tunnel.ts:1877`). It holds a session open on stdin so the mux client's exit means the tunnel is gone (comment at `tunnel.ts:1863-1865`).

**Forward cancel** (`tunnel.ts:1890-1896`): `preHostArgs: [...controlMasterArgs, "-O", "cancel", "-L", forward]`, no remote command.

**Liveness check** (`command.ts:462-478`): `preHostArgs: ["-G"]` to read `controlpath`, then `-O check` via `controlMasterArgs`.

Not verified in this repo: OpenSSH joins multiple remote-command argv elements with spaces before the remote shell parses them. The code relies on that (e.g., `tunnel.ts:1503-1510`). This is external OpenSSH behaviour (read: not checked here).

---

## 2. How scripts reach the remote side

Scripts are never in argv. They go on **stdin**.

- `stdinStream(input)` (`command.ts:238-240`) returns `Stream.make(encoder.encode(input))` (one chunk), or `Stream.empty` when undefined.
- The spawn sets `stdin: { stream: stdinStream(input.stdin), endOnDone: true }` (`command.ts:294-299`).
- `runSshCommandInScope` (`command.ts:242-376`) builds `baseSshArgs` (BatchMode defaults to `yes` unless `interactiveAuth`, `command.ts:268-272`), then `ServerAliveInterval=15` and `ServerAliveCountMax=3` (`command.ts:273-276`), then `preHostArgs`, `--`, host spec, and `remoteCommandArgs`. It collects stdout/stderr and fails with `SshCommandError` on non-zero exit, with stdout redacted (function body `command.ts:242-376`).
- `runSshCommand` (`command.ts:377-392`) wraps the scoped call in `Effect.timeoutOption` with `DEFAULT_SSH_COMMAND_TIMEOUT_MS = 60_000` (`command.ts:18`). On timeout it returns `SshCommandError` with message "SSH command timed out after …ms".

**Callers in `launchOrReuseRemoteServer`:**

- Launch: stdin = `buildRemoteLaunchScript(runner)` (`tunnel.ts:1536`). Timeout is `REMOTE_LAUNCH_TIMEOUT_MS` for node-script runners, otherwise `REMOTE_ARCHIVE_LAUNCH_TIMEOUT_MS + 2 * REMOTE_MIGRATION_GRACE_MS` (`tunnel.ts:1538-1540`). The result is parsed from the last non-empty stdout line, starting at `tunnel.ts:1541`.
- Pairing (`tunnel.ts:1597-1599`), stop (`tunnel.ts:1650-1652`), log tail (`tunnel.ts:1671-1673`): same mechanism, script on stdin.

**Inside the launch script, the runner is also delivered on stdin.** `REMOTE_LAUNCH_SCRIPT` (`tunnel.ts:812-1331`) is one `{ ... }` brace group (opens at `tunnel.ts:814`, closes at `tunnel.ts:1331`) so `sh -s` parses the whole launch before running it (comment at `tunnel.ts:813-815`). The runner text is written with a quoted heredoc:

```
cat >"$RUNNER_NEXT" <<'SH'
@@T3_RUNNER_SCRIPT@@
SH
```

(`tunnel.ts:842-844`), made executable (`tunnel.ts:845`), and moved to `$STATE_DIR/run-t3.sh` once the launch lock is held (`tunnel.ts:864`). The quoted `'SH'` delimiter means no expansion inside the body.

Pairing does the same with `RUNNER_FILE` (`tunnel.ts:1334-1347`, heredoc at `tunnel.ts:1340`): heredoc, then `"$RUNNER_FILE" auth pairing create --base-dir … --json`.

Stop and log tail send no runner; they only read state files under `$HOME/.t3/ssh-launch/<stateKey>` (`tunnel.ts:1348-1392`).

---

## 3. REMOTE_RUNNER_SCRIPT, step by step (`tunnel.ts:668-767`)

Template is `#!/bin/sh`, `set -eu`, then the node-env helpers are inserted (`tunnel.ts:670`).

1. **Dev mode (node script path set), `tunnel.ts:671-681`:** `T3_NODE_SCRIPT_PATH` is set. Runs `ensure_remote_node_path || true`, fails with exit 1 if `node` is missing on PATH, otherwise `exec node "$T3_NODE_SCRIPT_PATH" "$@"`. The comment says this is the only path that needs Node.
2. **Archive version required, `tunnel.ts:683-686`:** if `T3_ARCHIVE_VERSION` is empty, print "No t3 release version was provided…" and exit 1.
3. **Reuse a host `t3`, `tunnel.ts:687-692`:** `command -v t3`; if `t3 --version` prints exactly `t3 v<archiveVersion>`, exec it. No uname check happens on this path.
4. **Reuse the pinned runtime, `tunnel.ts:694-701`:** `$HOME/.t3/runtime/versions/<version>/t3` is executable and `.install-complete` contains the version → exec it.
5. **Install, under lock, `tunnel.ts:703-713`:** mkdir the versions dir, set a lock file `.<version>.install.lock`, install traps that remove staging and release the lock, and acquire the lock (`t3_acquire_lock`, wait per `@@T3_ARCHIVE_LOCK_WAIT_SECONDS@@`).
6. **Platform mapping, `tunnel.ts:714-721`:** see table below. Unknown → exit 1.
7. **Require `tar`, `tunnel.ts:722-726`.**
8. **Stage and download, `tunnel.ts:727-737`:** `mktemp -d` under the versions dir. `t3_fetch` uses `curl -fsSL` or `wget -q`, with timeouts from the placeholders, and fetches `SHA256SUMS` then `t3-<version>-<platformKey>.tar.gz` from `$BASE/v<version>/`. On failure it prints a message that names the mirror via `T3_RELEASE_BASE_URL_SHOWN` (credentials redacted by `redactConfiguredUrl`, `tunnel.ts:1431-1433`) and suggests installing manually.
9. **Verify checksum, `tunnel.ts:738-750`:** expected hash is grepped from `SHA256SUMS`; actual is `sha256sum` or `shasum -a 256`. Mismatch → exit 1.
10. **Extract, `tunnel.ts:751-761`:** `tar -xzf … --strip-components=1`. On failure, reports the tar error (and a gzip hint if gzip is missing). Removes the archive and SHA file.
11. **Smoke test and publish, `tunnel.ts:762-768`:** runs `"$STAGING/t3" --version`; failure → "does not run on this host" exit 1. Writes `.install-complete`, removes any old runtime dir, `mv` staging into place (`tunnel.ts:762`).
12. Release lock, clear traps, `exec "$RUNTIME_DIR/t3" "$@"` (`tunnel.ts:764-766`).

**Platform case (`tunnel.ts:715-719`):** key is `"$(uname -s) $(uname -m)"`.

| `uname -s` + `uname -m`                                  | Outcome                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------ |
| `Darwin arm64`                                           | archive key `darwin-arm64`                                         |
| `Linux arm64` or `Linux aarch64`                         | `linux-arm64`                                                      |
| `Linux x86_64` or `Linux amd64`                          | `linux-x64`                                                        |
| anything else (e.g. `Darwin x86_64`, empty uname output) | prints "Remote host <uname> has no t3 release archive." and exit 1 |

Notes from the source:

- The comment at `tunnel.ts:714` says the list must stay aligned with `CLI_ARCHIVE_PLATFORM_KEYS` in `packages/shared/src/cliRelease.ts:14-20`. That shared list also has `win32-arm64` and `win32-x64`; the shell `case` has no Windows entries. Read only; the mismatch is a fact of the source.
- Musl Linux on x86_64 matches `Linux x86_64`, downloads `linux-x64`, and then fails the smoke test at `tunnel.ts:757`. The comment at `tunnel.ts:689-690` says a matching host `t3` is the intended route for such hosts.

---

## 4. Quoting and escaping helpers

- **`shellSingleQuote`** (`command.ts:179-181`): `'${value.replaceAll("'", "'\\''")}'`.
  - Used at `tunnel.ts:912-913` (grep patterns in the migration-progress check), `tunnel.ts:1427-1432` (runner placeholders: node path, archive version, release base URL, redacted base URL), `tunnel.ts:1444` (engine range), `tunnel.ts:1506` (login-shell wrapper), and `command.ts:188` (POSIX branch of `terminalArg`).
- **`SAFE_SHELL_ARG`** (`command.ts:183`): `/^[\w@%+=:,./-]+$/u`. Used only in `terminalArg`.
- **`terminalArg`** (`command.ts:186-189`): returns safe values unchanged; otherwise `"value"` on `win32` (inner `"` is not escaped) or `shellSingleQuote` elsewhere. Used only in `hostKeyVerificationMessage` (`command.ts:207`) to render a copy-paste `ssh …` line in user-facing error text. It does not build the executed argv.
- **`applyScriptPlaceholders`** (`tunnel.ts:281-291`): for each `[token, value]`, `result.replaceAll("@@TOKEN@@", () => value)`. The function replacer keeps `$` patterns literal. Callers: `tunnel.ts:1426` (runner), `1443` (node env), `1451` (launch), `1476` (pairing), `1488` (stop), `1496` (log tail).
  - Each token is replaced in a separate pass in `Object.entries` order, so a value inserted early is scanned by later passes. Whether any caller can pass a value containing another `@@TOKEN@@` is not checked here (unverified reachability).
- **Inputs before interpolation:** `archiveVersion` must match `EXACT_ARCHIVE_VERSION` (`tunnel.ts:1400-1401`; check at `tunnel.ts:1418-1420`); `nodeScriptPath`, `releaseBaseUrl`, `nodeEngineRange` go through `shellSingleQuote`; `stateKey` is hex; `launcherId` goes through `validLauncherId` (`tunnel.ts:1483-1485`) before use at `tunnel.ts:1528` and `tunnel.ts:1652`.
- **Unquoted interpolations:** `stateKey` appears inside double quotes in the stop, log-tail and pairing scripts (e.g., `STATE_DIR="$HOME/.t3/ssh-launch/@@T3_STATE_KEY@@"`, `tunnel.ts:1335`, `1349`, `1381`). `LAUNCHER_ID="@@T3_LAUNCHER_ID@@"` (`tunnel.ts:1353`) is safe because it is hex or empty.
- **Host spec:** `buildSshHostSpec` output is passed unquoted as one argv element after `--` (`command.ts:94-103`, `command.ts:270-281`).

---

## 5. ssh options and environment

**`baseSshArgs`** (`command.ts:113-131`): `BatchMode=<input, default no>`, `ConnectTimeout=10`, `RemoteCommand=none`, `RequestTTY=no`, and `-p <port>` when a port is set. Comment at `command.ts:122-123`: T3 always supplies its own remote command or only forwards, so a host alias's `RemoteCommand`/`RequestTTY` must not apply.

**`controlMasterArgs`** (`command.ts:134-136`): `-F none`, `ControlPath=<path>`, `ProxyCommand=false`. Comment at `command.ts:132-133`: `-F none` keeps user-configured forwards out; `ProxyCommand=false` fails closed when the master is gone.

**Per-call additions:**

- `runSshCommandInScope`: `BatchMode` default `yes` when not `interactiveAuth`; `ServerAliveInterval=15`; `ServerAliveCountMax=3` (`command.ts:268-276`).
- Direct tunnel (`tunnel.ts:1834-1855`): `ExitOnForwardFailure=yes`, `ControlMaster=no`, `ControlPath=none`, `ControlPersist=no`, `ServerAliveInterval=15`, `ServerAliveCountMax=3`, `-n -N`.
- Mux client (`tunnel.ts:1866-1882`): `baseSshArgs(batchMode yes)`, `controlMasterArgs`, `ExitOnForwardFailure=yes`, `ControlMaster=no`, `-T`.

**Binary:** `resolveSshCommand` returns `ssh.exe` on win32 and `ssh` elsewhere (`command.ts:24-29`), resolved through PATH. The comment at `command.ts:22-23` says it is spawned directly, not via cmd.exe.

**`buildSshChildEnvironment`** (`auth.ts:216-277`):

- Without `interactiveAuth`, returns `{ ...baseEnv }` (early return in `buildSshChildEnvironment`, `auth.ts:216-226`). The spawn passes `env` with `extendEnv: true` (`command.ts:294`).
- With `interactiveAuth`: sets `SSH_ASKPASS`, `SSH_ASKPASS_REQUIRE=force`, and `T3_SSH_AUTH_SECRET` when a secret is given (`auth.ts:241-242` and the return blocks below it). On POSIX it adds `DISPLAY=t3code` if no display is set (`auth.ts:272-275`).
- Win32 branch (`auth.ts:244-263`): if `isWin32OpenSsh()` is false → `SSH_ASKPASS` is the `.sh` helper (Cygwin/MSYS ssh). If true → `SSH_ASKPASS` is `"<execPath>" "<helper.cjs>"`, plus `ELECTRON_RUN_AS_NODE=1` and `NODE_OPTIONS=--require "…"` when `HostProcess.IsExecutable` is true.
- **The Win32-OpenSSH note, `auth.ts:253-254`:** "Win32-OpenSSH uses a value that starts with a quote as the command line as written; an unquoted one is split after a lower-case '.exe' only. The single-executable t3.exe ignores a script argument, so it loads the helper through NODE_OPTIONS instead."
- `isWin32OpenSsh` (`auth.ts:205-214`) spawns `ssh.exe -V` and checks stderr for `OpenSSH_for_Windows`; any failure is `false`.

**Assumptions about the local OS:**

- Windows: `ssh.exe` on PATH; either Win32-OpenSSH or a Cygwin/MSYS ssh that can exec a `#!/bin/sh` helper (`auth.ts:92-94`).
- POSIX: `ssh` on PATH; helper is `#!/bin/sh` (`auth.ts:80-88`).
- Local shell is never used to run ssh (`command.ts:22-23`).

**Assumptions about the remote OS** (from scripts, not from a check):

- POSIX `sh`; login shell is `$SHELL`-based and may be bash/zsh/ksh/fish/nu/other (`tunnel.ts:1503-1510`).
- Tools used: `uname`, `command -v`, `mktemp`, `tar`, `curl` or `wget`, `sha256sum` or `shasum`, `grep`, `cut`, `cmp`, `id -u`, `ps -o stat=/ruid=/uid=/args=/ppid=`, optional `/proc/<pid>/status` (`tunnel.ts:772-800`, `tunnel.ts:902-915`). Comment at `tunnel.ts:768-769` says BusyBox `ps` has no `-p`.
- A Windows remote has no entry in the `uname` case (`tunnel.ts:715-719`), so the runner errors with "has no t3 release archive" unless a matching host `t3` exists.

---

## 6. How the tests fake the remote side

### `launcherTestHarness.ts`

Header comment at line 1 disables an oxlint rule because it runs the generated script in a real shell.

**`captureLauncherFor`** (`launcherTestHarness.ts:17-59`):

- Stubs `ChildProcessSpawner` with `ChildProcessSpawner.make`. For each `StandardCommand` it reads the stdin stream into `script` (`:21-28`). Every command returns handle stdout `{"remotePort":3773}\n` with exit 0 (`:29-42`).
- No ssh runs. The captured text is the exact launch script. Real code: `launchOrReuseRemoteServer` with `NodeServices`, `NodeCrypto` (`:45-56`).
- `captureLauncher` uses `nodeScriptPath: "/fake/server.ts"` (`:61`).

**`runLauncher`** (`launcherTestHarness.ts:69-324`) runs the captured script for real:

- Creates a temp home under the repo's `packages/ssh/` (`:104-105`), removed in `finally` (`:321-323`).
- Runs `/bin/sh -s -- test-target` via `spawnSync` with the script on stdin (`:270-307`). A prelude redefines `kill` (`:271-276`) and `printf` (`:277-282`).
- PATH is a fake bin dir then `/usr/bin:/bin` (`:289`).
- **Stubbed commands** (written as shell scripts into the fake bin, `:119-205`):
  - `node`, or `test-node` in archive mode (`:130-168`): answers `server-runtime.json` and port probes from the fake clock; for other paths it execs the real node (`TEST_REAL_NODE`) with `--require clock.cjs`.
  - `sleep` (`:169-184`): advances the fake clock file with awk and can clear markers, jump the clock, or release locks.
  - `nohup` (`:185`): writes `$$` to `started-server` instead of starting a server.
  - `ps` (`:187-205`): answers the recorded-server queries (`-ww -o args= -p`, `-o stat=`, `-o ruid= -o uid=`) and can fail `-p` for BusyBox emulation; otherwise delegates to the real `ps` with `PATH=/usr/bin:/bin`.
- **Fake clock:** `clock.cjs` overrides `Date.now` from a file (`:123-129`).
- **Fake `kill`:** only non-zero signals are recorded and fail; `kill -0` is real (`:271-276`).
- **Real pieces:** the launch script itself, the real `sh`, `awk`, `mv`, `cat`, real `node` for desktop-marker and helper paths, and real `node:sqlite` `BEGIN EXCLUSIVE` locks to hold server-owner, service, or machine-claim files (`:63-67`, `:258-269`).
- **Archive mode** (`:227-257`): a fake `node` that always fails; a pre-seeded `~/.t3/runtime/versions/1.2.3` with `.install-complete` and a fake `t3` shell script. This means the runner's uname, download, and checksum path is **not** exercised by `runLauncher`. Helper subcommands are routed to the real `apps/server/src/cli/sshHelper.ts` through `helper.ts` (`:238-239`).
- **Recorded server** (`:217-226`): writes the test process's pid as a running managed server and extracts the runner text from the captured script by splitting on the heredoc markers.

### `tunnel.test.ts`

Stubs (`tunnel.test.ts:44-103`):

- `makeSuccessfulProcess(stdout)` (`:44-59`), `makeRunningProcess` (`:62-88`), `testHttpClient` (`:90-92`), `hangingHttpClient` (`:94`), `testNetService` (`:96-103`, all probes return true, loopback port 41_773).
- `launchStateKey` (`:113-114`) parses the state key from the `exec sh -s -- <key>` text to skip the account login-shell wrapper.

Tests in the region 116-267 (read; **none run**):

- `:117-137` (pure string): archive versions must be a single exact segment; `buildRemoteT3RunnerScript` output contains `T3_ARCHIVE_VERSION='…'`.
- `:139-169` (**real sh**, fake `uname` Linux x86_64, fake `curl` exit 22, real temp HOME): runs the runner with `--version` and asserts non-zero exit, stderr names `mirror.example/t3`, and stderr does not contain the mirror credential.
- `:171-210` (**real sh**, fake `uname` Darwin x86_64, fake host `t3` printing `t3 v<version>`): runner `serve` reuses the host `t3` only on exact version match; otherwise stderr has "has no t3 release archive." This matches the reuse-before-uname order in §3.
- `:212-245` (**real node**): extracts the readiness probe script from the launch and runs it on a local `http` server whose first reply is truncated; asserts exit 0 and two requests.
- `:247-267` (**stub spawner**): stub stdout with leading noise and `{"remotePort":3774}`; asserts the parsed port. No shell runs.
- `:269-` (skipped on win32): captures the remote command strings from stub spawns (`:286-291`), then runs each one locally with real `/bin/sh -c` (and `bash`, `zsh`, `tcsh`, `nu` when present) and a temp `HOME`, `BASH_ENV` and `ZDOTDIR` startup files (`:327-348`). It checks whether `T3_SSH_LOGIN_ENV` is `loaded` or `missing` per shell. This emulates the remote login shell locally.

Other describes in `tunnel.test.ts` (read only, not reviewed in depth): `:1316` archive launch script with a `FAKE_T3` node program (`windowsHost` skip at `:1317`, `:1501`, `:1519`, `:1532`); `:1549` "SSH launch during desktop update" uses `captureLauncher`/`runLauncher` (no describe-level skip); `:1052` runs only on linux; `:1638` needs `/proc/self/status`; `:1707`-`:1741` need a machine id; `:1800` skipped on win32.

### `command.test.ts` and `auth.test.ts` (read only)

- `command.test.ts:38-173`: config parsing, option-shaped alias, stable state key, redaction of non-zero output, output kept on timeout. Stubbed spawner details not checked here (unverified).
- `auth.test.ts:32-54` (linux, real temp file): POSIX askpass helper written and env set (`DISPLAY=t3code`).
- `auth.test.ts:56-147`: stub spawner records `ssh.exe -V` (`:94-130`), `HostProcess.Platform` overridden to `win32` (`:145`), four banner/execPath cases checking which askpass string is produced.
- `auth.test.ts:149-181` (linux): default askpass directory is reused, recreated after deletion, and differs for another user id.

### Summary of what runs for real vs stubbed

| Area                                           | Stubbed                                                                              | Real                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Launch / pairing / stop argv and stdin capture | `ChildProcessSpawner` fake (`launcherTestHarness.ts:21-44`, `tunnel.test.ts:44-103`) | `launchOrReuseRemoteServer` logic and script text              |
| Launch script execution                        | ssh (not run); `node`, `sleep`, `nohup`, `ps`, `kill`, `printf`, clock               | `sh`, `awk`, `mv`, sqlite locks, real node for helpers         |
| Runner `uname` and download path               | `uname`, `curl` stubbed in two `tunnel.test.ts` tests                                | `sh` and the rest of the runner                                |
| Login shell wrapper                            | Remote is local `/bin/sh` and friends                                                | Real login-shell startup files, real shells present on machine |
| Askpass helper selection                       | `ssh.exe -V` stub, Platform layer                                                    | Real helper file writes on linux                               |

---

## Unverified or not checked

- External OpenSSH behaviour: joining remote command argv with spaces; Windows argv quoting by Node for `ssh.exe` (not verified in repo).
- Whether any value can contain another `@@TOKEN@@` during `applyScriptPlaceholders` (mechanism read; reachability not checked).
- Whether `runLauncher` tests pass on Windows (depends on `/bin/sh` from Git Bash; not run).
- Full bodies of `tunnel.test.ts:1316-1548` and `command.test.ts` stub details were read only at a high level.
- `config.ts` was not in scope of the six questions; only its exports were noted (`discoverSshHosts` at `config.ts:379`). `errors.ts` defines `SshCommandError` (`errors.ts:18`), `SshLaunchError` (`:27`), `SshPairingError` (`:33`), `SshReadinessError` (`:48`), `SshPasswordPromptError` (`:56`).
- No tests were run for this slice.
