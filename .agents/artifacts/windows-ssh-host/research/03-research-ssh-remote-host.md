---
date: 2026-12-29T14:55:00+01:00
repos:
  - identifier: "pingdotgg/t3code (fork: Ylandolsi/t3code)"
    sha: 85a41121fd0c3b5b970e7aae2846a20ec96409e6
topic: "Managed SSH environments and the remote host platform"
type: research
tags: [research, ssh, packages/ssh, desktop, remote-host, pr-44019]
status: complete
---

# Research: Managed SSH environments and the remote host platform

## Research Question

Questions A1-A6, B1-B6, C1-C7, D1-D5, E1-E6 from `02-research-questions-windows-ssh-host.md`. Each finding below names its question IDs. Slice reports with fuller detail: `slices/slice-A.md` (A), `slices/slice-B.md` (B), `slices/slice-C.md` (C), `slices/slice-D.md` (D), `slices/slice-E.md` (E).

## Research Methodology

Five Haiku slices read source at HEAD `85a41121fd`. Nothing was run, and no ssh to any host. GitHub material was read through `gh` only. The driver spot-checked `tunnel.ts:714-721`, `1503-1510`, `1877`, `auth.ts:253-254` and `remote-access.md:73-75`. All matched. Test status is "read" unless stated. Remote-side OS behaviour (OpenSSH argv joining, `nohup` survival, `kill $PPID`) is outside the repo and is marked unverified. People are named by role only.

## Summary

The managed-environment path in `packages/ssh/src/tunnel.ts` sends POSIX `sh` scripts over ssh stdin. The ssh argv is `sh -c '<case on $SHELL> ... exec sh -l -s -- <stateKey>'` (`tunnel.ts:1503-1510`). Stop and log tail send plain `sh -s`. The runner script maps `uname -s`/`uname -m` to three archive keys (`darwin-arm64`, `linux-arm64`, `linux-x64`) and downloads a `.tar.gz`. Any other value, such as a Git-Bash `MINGW64_NT-*` string, exits with "has no t3 release archive" (`tunnel.ts:715-719`). The shared release module already defines `win32-arm64` and `win32-x64` with `.zip` names (`cliRelease.ts:14-21,41-43`), and the server-side installer uses them. The remote shell runner does not.

Remote state is a per-target directory `~/.t3/ssh-launch/<stateKey>/` (`port`, `pid`, `managed`, `launcher`, `server.log`, `run-t3.sh`). It also has a launch lock shared by the whole home. The runtime installs to `~/.t3/runtime/versions/<version>/`. Locks use `flock` or a Perl fallback. Process ownership uses `kill -0`, `ps -o ruid=/uid=/stat=/args=` and optionally `/proc`. Start uses `nohup ... &`. Stop sends SIGTERM only. Pairing runs `auth pairing create --json` via the runner and parses `{credential}`. The archive path needs only `sh`, `uname`, `tar`, `curl`/`wget` and `sha256sum`/`shasum` on the remote. A separate SSH device-host feature (`apps/server/src/device/`) shares only `command.ts`. It requires Node and POSIX paths, and it detects and rejects Windows hosts with `SshWindowsHostError`.

Docs say "Linux or Apple Silicon macOS host" (`remote-access.md:75`). Mobile and mobile-nitro only have an "unsupported" gateway stub. Discussion #63380 (open, four author comments, no maintainer reply) reports both failure modes. Issue #44018 was closed `not_planned` by a maintainer after about 3 minutes. PR #44019 (+941/-45, Windows PowerShell fallback) was closed unmerged by its author. Its only review was a bot's 15 inline comments (9 Major, 5 Minor, 1 Trivial). Its new files and `remoteHostKind` code do not exist at HEAD.

## Detailed Findings

### 1. Remote commands are POSIX `sh` strings and scripts travel on stdin (A1, A2)

| Operation       | Remote command argv                               | Stdin                      | Cite                  |
| --------------- | ------------------------------------------------- | -------------------------- | --------------------- |
| Launch          | `remoteLoginShellArgs(stateKey [launcherId])`     | `buildRemoteLaunchScript`  | `tunnel.ts:1526-1540` |
| Pairing         | `remoteLoginShellArgs()`                          | `buildRemotePairingScript` | `tunnel.ts:1597-1600` |
| Stop            | `["sh","-s"]`                                     | stop script                | `tunnel.ts:1650-1653` |
| Log tail        | `["sh","-s"]`, 10 s timeout                       | tail script                | `tunnel.ts:1671-1674` |
| Direct tunnel   | none (`-n -N -L`)                                 | none                       | `tunnel.ts:1834-1855` |
| Mux tunnel hold | `sh -c 'exec cat >/dev/null'` as one argv element | piped, held open           | `tunnel.ts:1877`      |

```
remoteLoginShellArgs = ["sh","-c", shellSingleQuote(
  `case "${SHELL##*/}" in bash|zsh|ksh|fish|nu) exec "$SHELL" -l -c "exec sh -s -- ARGS" ;; *) exec sh -l -s -- ARGS ;; esac`)]
```

(`tunnel.ts:1503-1510`.) The single quotes are literal characters for the remote login shell. `stateKey` is 16 hex and `launcherId` must match `/^[0-9a-f]{32}$/`, so they are interpolated unquoted (`command.ts:83-92`, `tunnel.ts:1483-1485`).

- ssh is spawned with an argv array, never via a local shell (`command.ts:22-23`). The host spec follows `--` (`command.ts:94-103,270-281`).
- `stdinStream` emits one encoded chunk with `endOnDone: true` (`command.ts:238-240,294-299`). `runSshCommand` has a 60 s default timeout (`command.ts:18,377-392`).
- The runner script is embedded in the launch and pairing scripts through a quoted heredoc `<<'SH'` (`tunnel.ts:842-845,1340`). The launch script is one `{ ... }` brace group (`tunnel.ts:812-1331`).
- Unverified: OpenSSH joins remote-command argv with spaces before the remote shell parses it. The code relies on this.

#### Testing Patterns

`launcherTestHarness.ts:17-59` stubs `ChildProcessSpawner` to capture stdin. It never runs ssh. `runLauncher` (`:69-324`) runs the captured script under real `/bin/sh -s` with fake `node`, `sleep`, `nohup`, `ps`, `kill`, a fake clock and real `node:sqlite` locks. Archive mode pre-seeds a fake runtime, so `uname`, download and checksum are skipped (`:227-257`). `tunnel.test.ts:139-210` runs the real runner with fake `uname`, `curl` and `t3`. `tunnel.test.ts:269-345` runs the captured wrapper string under real `sh`, `bash`, `zsh`, `tcsh` and `nu` where present, and is skipped on win32. Tests were read, not run.

### 2. The runner maps three uname pairs to archives and rejects everything else (A3, B1, B3)

`REMOTE_RUNNER_SCRIPT` (`tunnel.ts:668-767`) runs in this order:

1. Node dev mode: `exec node <script>` (`:671-681`).
2. Require `T3_ARCHIVE_VERSION` (`:683-686`).
3. Reuse a host `t3` if `--version` prints exactly `t3 v<version>` (`:687-692`). No uname check on this path.
4. Reuse `~/.t3/runtime/versions/<v>/t3` if `.install-complete` matches (`:694-701`).
5. Take the install lock `.<v>.install.lock` (`:703-713`).
6. Platform case (`:714-721`):

| `uname -s` `uname -m`          | Result                                                   |
| ------------------------------ | -------------------------------------------------------- |
| `Darwin arm64`                 | `darwin-arm64`                                           |
| `Linux arm64`, `Linux aarch64` | `linux-arm64`                                            |
| `Linux x86_64`, `Linux amd64`  | `linux-x64`                                              |
| anything else                  | `Remote host <uname> has no t3 release archive.`, exit 1 |

The archive name is hard-coded `t3-<v>-<key>.tar.gz` (`:721`). 7. Require `tar`. Fetch `SHA256SUMS` and the archive with `curl -fsSL` or `wget` from `$BASE/v<v>/` (`:722-737`). Verify the SHA-256 against that same `SHA256SUMS`. There is no signature check (`:738-750`). 8. Extract with `tar -xzf ... --strip-components=1` (`:751-761`). 9. Run `"$STAGING/t3" --version`. It checks the exit status only. Then write `.install-complete`, `mv` into place, release the lock, `exec` (`:757-766`).

- Archive mode needs no Node. It needs POSIX `sh`, `uname`, `tar`, `curl` or `wget`, and `sha256sum` or `shasum`. Node mode is dev-only (`tunnel.ts:848-857,1455`).
- `--version` is answered early in `apps/server/src/binMain.ts:8-12`. `cliVersion.ts:5-15` prints `t3 v<version>`, with color only on a TTY.
- The version is pinned to `EXACT_ARCHIVE_VERSION` (strict SemVer, `tunnel.ts:1400-1419`). The desktop passes `appVersion` (`DesktopSshEnvironment.ts:86-102`). The mirror override is `T3CODE_RELEASE_BASE_URL`. The default is `https://github.com/pingdotgg/t3code/releases/download` (`cliRelease.ts:9,45-52`). Mirror errors are redacted (`tunnel.ts:1430-1432`).
- Timeouts (`tunnel.ts:82-85`): checksums 30 s, archive download 240 s, install lock 360 s, whole archive launch 900 s.
- Shell tests: `tunnel.test.ts:139-210` run the runner for real with fake `uname`/`curl`. Nothing tests tar extraction or checksum matching of the shell runner (read).

### 3. Shared release helpers know Windows, the SSH shell runner does not (B2)

- Keys: `darwin-arm64`, `linux-arm64`, `linux-x64`, `win32-arm64`, `win32-x64` (`cliRelease.ts:14-21`). The comment excludes darwin-x64.
- `cliArchiveFileName` gives `.zip` for `win32*`, else `.tar.gz` (`:41-43`). `cliArchiveTarCommand` gives `%SystemRoot%\System32\tar.exe` on win32 and `tar` otherwise. The comment says Git-for-Windows GNU tar cannot open zip (`:32-39`). `parseChecksums` reads `<64hex>  name` and `<64hex> *name` (`:70-79`).
- `pinnedRuntime.ts` uses all of them: `cliArchivePlatformKey` (`:452`), `cliArchiveFileName` (`:526`), `cliArchiveTarCommand` (`:501`), `parseChecksums` (`:559`). It does SHA-256 via WebCrypto (`:469-478`) and `tar -xf` without `-z` (`:499-504`).
- The SSH runner does not import the helpers. It repeats three keys in a shell `case` with a comment to stay aligned (`tunnel.ts:714-720`).
- `scripts/install.sh:259-260` uses `.tar.gz`. `scripts/install.ps1:182` uses `.zip`. `release.yml:1076,1133` produces `t3-*.tar.gz` and `t3-*.zip`.

#### Testing Patterns

`cliRelease.test.ts` (45 lines, read) asserts `parseChecksums`, `cliArchiveTarCommand` strings and `newestCliReleaseVersion`. It does not cover `cliArchivePlatformKey` or `cliArchiveFileName`. `pinnedRuntime.test.ts:76-110,411-433` runs a real SHA-256 and compares it. It fakes tar and the HTTP client.

### 4. Quoting helpers and ssh options (A4, A5)

| Helper                          | Cite                 | Use                                                                                                                                   |
| ------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `shellSingleQuote`              | `command.ts:179-181` | runner placeholders `tunnel.ts:1427-1432,1444`, login-shell wrapper `:1506`, grep patterns `:912-913`                                 |
| `SAFE_SHELL_ARG`, `terminalArg` | `command.ts:183-189` | only the copy-paste ssh line in `hostKeyVerificationMessage` (`:207`). `terminalArg` wraps in `"` on win32 without escaping inner `"` |
| `applyScriptPlaceholders`       | `tunnel.ts:281-291`  | replaces `@@TOKEN@@` per entry with a function replacer. Callers at `:1426,1443,1451,1476,1488,1496`                                  |

- `applyScriptPlaceholders` runs one pass per token. Whether any value can contain another token is unverified.
- `baseSshArgs`: `BatchMode`, `ConnectTimeout=10`, `RemoteCommand=none`, `RequestTTY=no`, `-p` (`command.ts:113-131`). `controlMasterArgs`: `-F none`, `ControlPath`, `ProxyCommand=false` (`:134-136`). Every `runSshCommand` adds `ServerAliveInterval=15` and `ServerAliveCountMax=3` (`:268-276`).
- `resolveSshCommand` returns `ssh.exe` on win32 and `ssh` elsewhere (`command.ts:24-29`).
- `buildSshChildEnvironment` (`auth.ts:216-277`) uses `SSH_ASKPASS` only with `interactiveAuth`. On win32 it branches on `isWin32OpenSsh()`, which runs `ssh.exe -V` and checks for `OpenSSH_for_Windows` (`auth.ts:205-214`). Win32-OpenSSH gets a quoted `"<execPath>" "<helper.cjs>"` string, plus `NODE_OPTIONS` when running as t3.exe (`auth.ts:244-263`). Other win32 ssh gets a `#!/bin/sh` helper. The note at `auth.ts:253-254` says "Win32-OpenSSH uses a value that starts with a quote as the command line as written; an unquoted one is split after a lower-case '.exe' only."
- Assumptions in code: local `ssh` on PATH, remote POSIX `sh` plus `uname`, `mktemp`, `tar`, `curl`/`wget`, `grep`, `cut`, `cmp`, `id`, `ps`, fractional `sleep` (`tunnel.ts:768-800,898,1322`). BusyBox `ps` has no `-p` (`:768-769`).

### 5. Pairing issues a one-time credential through the runner (B4, B5)

- `REMOTE_PAIRING_SCRIPT` (`tunnel.ts:1334-1346`) writes `run-t3.sh` and runs `"$RUNNER_FILE" auth pairing create --base-dir "$HOME/.t3" --json`.
- `issueRemotePairingToken` (`:1581-1634`) uses `sh -l -s` via `remoteLoginShellArgs()`. It tolerates login-shell noise before the JSON (`:228-246`). It decodes `{credential}` (`:221-226`). It raises `SshPairingError` on empty output, unparseable output or an empty credential (`:1605-1626`). Output is built in `apps/server/src/cliAuthFormat.ts:50-55`.
- The manager issues it only when `issuePairingToken` is true (`tunnel.ts:2564-2577`). It returns `pairingToken` (`:2593`). Desktop passes options through (`DesktopSshEnvironment.ts:201-207`). Web consumes it at `apps/web/src/connection/platform.ts:305-325`.
- `__ssh-helper` (`apps/server/src/cli/sshHelper.ts:220-231`, unlisted) has seven subcommands: `pick-port`, `wait-ready`, `runtime-port`, `keep-server`, `home-owned`, `owner-elsewhere`, `update-remaining`. `runtime-port` (`:112-148`) reads `server-runtime.json`, requires a loopback `http:` origin and a live pid, and prints `<pid> <port> <host>`. `keep-server` (`:155-177`) is true when the runtime file names this pid with `serverVersion` at or above the binary's version.

#### Testing Patterns

No test was found that parses pairing output (grep for `SshPairingError` returned none). `tunnel.test.ts` ~283-345 calls `issueRemotePairingToken` with a stub spawner but runs only the wrapper strings. `sshHelper.test.ts` (39 lines) covers `keepsRunningServer` and `probe` only. There is no test file for `DesktopSshEnvironment.ts`. `pair.test.ts:878` covers the CLI side.

### 6. Remote state, locks and ownership live under `~/.t3` (C1, C2, C3)

- `stateKey` is `sha256(alias\0hostname\0username\0port)` sliced to 16 hex (`command.ts:79-92`). Username and port come from saved values (`tunnel.ts:2525-2531`).

| Path                                                                                     | Role                                      | Cite                          |
| ---------------------------------------------------------------------------------------- | ----------------------------------------- | ----------------------------- |
| `~/.t3/ssh-launch/<key>/{port,pid,managed,launcher,server.log,run-t3.sh,run-t3.next.$$}` | per-target state, dir mode 700            | `tunnel.ts:819-833,1273-1285` |
| `~/.t3/ssh-launch/.launch.lock` (+`.guard`, `.break`)                                    | shared by all targets on the home         | `:828`                        |
| `~/.t3/userdata/server-runtime.json`                                                     | written by the server, read by the script | `:821`                        |
| `~/.t3/runtime/desktop-update-in-progress`                                               | update marker, 60 s TTL                   | `:1041,1216-1227`             |
| `~/.t3/runtime/versions/<v>/`, `.install-complete`, `.<v>.install.lock`                  | runtime                                   | `:697-703`                    |

- Locks (`REMOTE_LOCK_SCRIPT`, `tunnel.ts:491-666`): `flock -n 9` on a `.guard` fd, else Perl `flock`, else unguarded (`T3_GUARDED=0`). Owner is the PID in a lock file written with a noclobber `set -C`. A `.break` file serializes stale reclaim. A dead owner is reclaimed with `kill -0`. An unguarded or `.releasing` state stops with "Cannot safely recover". The wait is 1 s per iteration: 360 s for install, 335 s for launch (computed from constants, `:104-114`).
- Decision order in the launch script (`:812-1331`): take the launch lock, then compare runners, then `adopt_default_server` (`:1062-1120`), then clear a dead external record, then handle a managed record (replace, wait out shutdown, wait for readiness, or reuse), then borrow a sibling key's server, then wait for the update marker, then wait for the owner, then start (`:1260-1324`). Output is `{"remotePort":N,"remoteHost"?,"serverKind"}` (`:1325-1329`).
- Ownership: `pid_ours` needs `kill -0`, a non-Z/X state, and ruid and euid equal to `id -u`, from `ps` or `/proc/<pid>/status` with `Tgid` (`:772-793`). `managed_server_running` also needs ` serve --host 127.0.0.1 --port <n>` in the args (`:794-803`). If `ps` cannot read args it falls back to true only when `ps` cannot read `$$` (`:802`, unverified on ps-less hosts). `server_running` is `kill -0` and non-zombie only (`:903-908`).

#### Testing Patterns

`tunnel.test.ts` has describes at `:116` (scripts), `:1316` (archive launch), `:1549` (launch during desktop update) and `:1800` (stop). Several are skipped on win32 or need linux, `/proc` or a machine id (`:1052,1317,1638,1707-1741`). Titles were read. Bodies of `:1316-1548` were skimmed. Locks use real SQLite in `runLauncher` (read).

### 7. Start, readiness, stop, log tail (C4, C5)

- `pick_port`: scan 200 ports from the saved port or 3773 (`tunnel.ts:65-66,293-342`). A port is free only when `canBind` on 127.0.0.1 succeeds and `answersOnLoopback` fails. Archive mode calls `__ssh-helper pick-port` (`:875-879`).
- Start (`:1273-1279`): `nohup env T3CODE_NO_BROWSER=1 "$RUNNER_FILE" serve --host 127.0.0.1 --port "$REMOTE_PORT" --base-dir "$DEFAULT_SERVER_HOME" 9>&- >>"$LOG_FILE" 2>&1 < /dev/null &`. There is no `setsid`, `systemd-run` or `tmux`. Whether `nohup` alone survives ssh teardown on every host is unverified.
- Readiness: `GET /` 2xx, probe 1 s with a 100 ms gap, 60 s wait, +120 s if the log shows migrations running (`:73-74,884-918`). The script then waits up to 10 s for `server-runtime.json` to name the server (`:1304-1323`). On failure it prints `tail -n 80` of the log, kills the server (except one still migrating) and removes `pid`, `port` and `managed` (`:1286-1301`).
- Stop (`REMOTE_STOP_SCRIPT`, `tunnel.ts:1348-1378`; `stopRemoteServer` `:1636-1661`): refuses when launcher ids differ. For a managed running server it sends SIGTERM and polls up to 2 s. There is no SIGKILL. If still alive it exits 1 and keeps the files. Otherwise it removes `pid`, `port` and `managed` and prints `{"stopped":true}`. Callers: the entry finalizer (`:2360-2381`) and disconnect under the target lock (`:2613-2634`).
- Log tail: `tail -n 80 "$STATE_DIR/server.log"`, 10 s timeout, used only by the readiness-failure diagnostic (`:1380-1386,1663-1680,2038-2063`).

### 8. Tunnel, keepalive and reconnect are on-demand (C6)

- Direct forward: `ExitOnForwardFailure=yes`, `ControlMaster=no`, `ServerAliveInterval=15`, `ServerAliveCountMax=3`, `-n -N -L` (`tunnel.ts:1833-1855`). The ssh process exit means the forward is gone.
- The multiplexed path is used only after an auth failure on the direct path (`:2335-2342`). It runs `-T -L ... "sh -c 'exec cat >/dev/null'"` on piped stdin (`:1865-1882`). The arg list has no ServerAlive options. The finalizer cancels with `ssh -O cancel` (`:1888-1904`). `findLiveControlPath` uses `ssh -G` and `-O check` (`command.ts:459-479`).
- Readiness: a local listener probe (90 s cap) races an HTTP check (20 s) against ssh exit (`tunnel.ts:2010-2079`). After readiness nothing watches the ssh process. Reconnect happens on the next `ensureEnvironment`.
- `makeSshEnvironmentManager` (`:2083-2640`): a `KeyedLock` per `targetConnectionKey` (`:2091-2101`) guards `ensureEnvironment` (`:2543`), claim settlement (`:2146`) and disconnect (`:2613`). `ensureTunnelEntry` (`:2417-2511`) probes a live entry for 5 s. It reuses the entry if ready and otherwise closes it without a remote stop and creates a new one. The preferred local port is the last one used (`:2305`).

### 9. The SSH device host is a separate feature with its own remote assumptions (C7)

- It shares only `command.ts` (`runSshCommand`, `baseSshArgs`, `resolveSshCommand`, `SshCommandError`) with `tunnel.ts` (`SshDeviceHost.ts:8-9`). Its remote tree is `~/.t3/device/{tools,hosts/<owner>}`. The owner is 24 hex of sha256 over `environmentId\0stateDir\0hostId` (`:212-226`).
- Bootstrap: `sh -c` with `command -v node || exit 1; exec node`, script on stdin. Timeouts are 1 300 000 ms for `start` and `agent-start`, 45 000 ms otherwise (`SshDeviceHost.ts:116-132`).
- Keepalive: a 10 s heartbeat writes `"\n"` to ssh stdin. The remote `HOLD_TUNNEL` shell uses `trap USR1` and kills `$PPID` after 60 s of silence (`:32-44,399-447`). ServerAlive is 10/3 (`:419-422`). `UNHEALTHY_PROBE_LIMIT = 3` probes of hub `/readyz` and daemon `/health` trigger reconnect with backoff of 1 s doubling to 30 s (`:554-596`). Whether `kill $PPID` ends the sshd connection is unverified.
- Remote assumptions (`sshDeviceScript.ts:7-36`, `sshDevice.raw.cjs`): POSIX `sh`, `$HOME`, `node` 22.12 or newer and `npm` on PATH (`raw.cjs:245-249`), PATH extended with `~/.local/bin:/opt/homebrew/bin:/usr/local/bin`, Android SDK under `ANDROID_HOME` or `~/Library/Android/sdk` or `~/Android/Sdk`, iOS only on darwin with `xcrun simctl` (`:208`), `ps -p <pid> -o command=`, symlink-based locks with no Windows branch (`:127-136`), and detached hub spawn. `deviceToolMaintenance.raw.cjs:87-98` has a PowerShell `Get-CimInstance Win32_Process` branch for win32.
- After a failed bootstrap it runs `echo %OS% $env:OS` and `node -p process.platform`, and raises `SshWindowsHostError` for a Windows match. The message says SSH device hosts need macOS or Linux (`SshDeviceHost.ts:46-55,172-210`).
- `localSshDeviceHost.ts:23-84` drops hosts that resolve to local addresses, via `ssh -G` plus DNS.

#### Testing Patterns

`SshDeviceHost.test.ts` (titles at `:24,216,279,341,460`), `sshDeviceScript.test.ts` (`:64-250`) and `localSshDeviceHost.test.ts` (`:62,82`). Read as titles only. Slice C did not read `serverOwnerMachine.ts`, `serviceLauncher.ts` or `DesktopUpdateMarker.ts`.

### 10. Errors are tagged in `packages/ssh` and cleaned in the web client (D1, D2)

| Error                    | Raised                                                            | Message                                                                                         |
| ------------------------ | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `SshHostDiscoveryError`  | `config.ts:453-456`                                               | "Failed to discover SSH hosts."                                                                 |
| `SshInvalidTargetError`  | `command.ts:104-110,428`                                          | "SSH host alias is required."                                                                   |
| `SshCommandError`        | `command.ts:259,306,329,350,406`, `tunnel.ts:1823,1926,1976,1989` | text not read (unverified)                                                                      |
| `SshLaunchError`         | `tunnel.ts:1546,1554,1562`                                        | "SSH launch did not return a remote port."                                                      |
| `SshPairingError`        | `tunnel.ts:1606,1614,1622`                                        | "SSH pairing did not return a credential."                                                      |
| `SshHttpBridgeError`     | `tunnel.ts:1745`                                                  | cause message or "Invalid SSH forwarded http base URL."                                         |
| `SshReadinessError`      | `tunnel.ts:1699,1710,1716,1781,2458`                              | probe timeout, probe failed, "did not come up within 90000ms", "The SSH tunnel process exited." |
| `SshPasswordPromptError` | `tunnel.ts:2181,2201`                                             | "SSH authentication failed for …", "SSH authentication cancelled for …"                         |

Defined in `errors.ts:3-62`. `SshInvalidArchiveVersionError` and `SshMissingRunnerError` are in `tunnel.ts:1388,1403`, not `errors.ts`.

- Desktop: the operation error union is at `DesktopSshEnvironment.ts:49-56`. `toSshPasswordPromptError` (`:144-171`) maps six prompt errors to messages such as "T3 Code window is not available for SSH authentication." The IPC handler turns a prompt cancellation into a success value (`sshEnvironment.ts:134-165`). Loopback HTTP failures read `[ssh_http:<status>] SSH remote API request failed during <operation>.` (`:81-94`).
- Web: `formatDesktopSshConnectionError` strips `Error invoking remote method 'desktop:ensure-ssh-environment':` and a leading `Ssh…Error:` tag (`ConnectionsSettings.logic.ts:242-255`). Whether the IPC prefix really appears is unverified. `sshPreparationError` (`platform.ts:201-215`) turns a message containing "cancel" into a blocked-authentication error and anything else into a transient "Could not prepare the SSH environment: {message}". `[ssh_http:500]` becomes a configuration error when `descriptor.serverVersion !== appVersion` (`:331-345`). A descriptor with a different `environmentId` is rejected (`:376-383`).
- Host input validation: `parseManualDesktopSshTarget` (`ConnectionsSettings.logic.ts:124-176`) rejects an empty host and a port outside 1-65535 (messages at `:134,172,176`). Nothing in the web client validates the host's OS.
- Mobile and mobile-nitro have no SSH host form. They provide only an `SshEnvironmentGateway` stub returning `unsupported` ("SSH environments are only available in the desktop app.") at `apps/mobile/src/connection/platform.ts:144-170` and `apps/mobile-nitro/src/connection/platform.ts:195-205`. The nitro text is hard-coded English (`:34-38`).

### 11. Docs name Linux and Apple Silicon macOS as the managed-SSH host (D3, D4, D5)

- `docs/user/remote-access.md:73-75`: "T3 Code downloads its runtime to `~/.t3/runtime` on the Linux or Apple Silicon macOS host". The doc has no Windows mention. Line 77 requires provider CLIs on a non-interactive login shell's `PATH`. It also covers 2FA via ControlMaster and session revocation.
- `docs/user/devices.md:36-42`: a separate device-host feature, "another macOS or Linux machine". It needs SSH, Node.js 22.12+, npm and SDK tools.
- `docs/internals/05_remote.md`: line 4 names SSH as a client-to-server path. Line 74 says cleanup stops a server only if the launcher started it. It has no host-OS requirements.
- Web `en.json` has about 30 SSH keys, including `5bbacca51fb6de81` "Could not prepare the SSH environment: {message}", `a35015b99f6767d7` "SSH environments are only available in the desktop app.", `9cbd84a5ede57a8d`/`f3e39020b6a86231` for validation, and `5cb52026e1ff75f1` "SSH host or alias" (full list in `slices/slice-D.md` §4). No key covers a host-OS requirement. Mobile `en.json` has `4a7775ae5fe46d1b` for the unsupported stub plus two shared strings. `apps/mobile-nitro/src/i18n/messages.ts` was not checked.
- `18_client-parity.md:13-19` lists the only reasons to skip a client: Electron windows, pop-outs, install and update flows, and hover for desktop. Haptics, widgets and similar for mobile. A client that lacks the feature. It does not mention SSH. The ensure flow is: web renderer, `bridge.ensureSshEnvironment` (`platform.ts:245,368`), channel `desktop:ensure-ssh-environment` (`ipc/channels.ts:76`), `sshEnvironment.ts:134-165`, `DesktopSshEnvironment.ts:201-207`, then `SshEnvironmentManager`. It then runs descriptor fetch, bearer bootstrap and session-state fetch over a loopback base URL (`sshEnvironment.ts:187-230`).

### 12. Discussion #63380 and issue #44018 describe the Windows-host failure and a quick close (E1, E2)

- Discussion #63380 (Ideas, created 2026-12-22, open, unanswered) reports a Windows 11 host with OpenSSH Server, PowerShell default shell and Git for Windows. Two errors appear:
  - `SshCommandError: sh : The term 'sh' is not recognized as the name of a cmdlet, function, script file, or operable program.`, followed by the `sh -c 'case "${SHELL##*/}" ...` command.
  - After Git's `sh` is on PATH: `Remote host MINGW64_NT-10.0-26100 x86_64 has no t3 release archive.`
- The body lists workarounds: headless `t3` on the host, WSL or a Linux VM, or manual `ssh -t pwsh`. It suggests mapping `MINGW64_NT-*`, `MSYS_NT-*` and `CYGWIN_NT-*`, or rejecting them with a clear error.
- Four comments, all by the author, with no replies and no maintainer reply. Two comments are screenshots (contents unverified). One links #44018. The last tags a maintainer and asks whether a PR would be accepted.
- Issue #44018, "Support Windows hosts as SSH remote environments", was created 2026-11-27T07:02:53Z. It asks for a PowerShell fallback for launch, pairing, stop, log tail and keepalive, a verified `win32-{x64,arm64}.zip` install, reuse of `t3.exe __ssh-helper`, and `MINGW*/MSYS*/CYGWIN*` zip support in the POSIX runner. A maintainer closed it at 07:06:14Z as `not_planned`. The closing comment says it "asks for new behaviour rather than reporting a defect" and that feature ideas go to Discussions.

### 13. PR #44019 added a PowerShell fallback and was closed unmerged by its author (E3-E5)

Head `f7e67c35e8`, closed 2026-11-28T22:54:24Z by the author. The closing comment says it "is a feature addition, so it does not belong here either." Not merged. The only review is the CodeRabbit bot's (id `6084703365`, 15 inline comments, no human replies). Human reviews: none. The PR body's claims of 6/6 tests, typecheck, lint and an end-to-end run on a Windows 11 host are the author's and unverified.

| File                               | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tunnel.ts` +224/-45               | adds `MINGW*\|MSYS*\|CYGWIN*` to the runner's platform case (`win32-x64` and `win32-arm64`), a `.zip` branch that extracts with `System32/tar.exe` or `unzip`, and a `remoteHostKind` parameter (default `"posix"`) on launch, pairing, stop and log tail. POSIX is tried first. On `isWindowsRemoteShellError` it falls back to PowerShell. A per-tunnel-key `remoteHostKinds` map caches the result. On Windows the mux keepalive uses `WINDOWS_CONTROL_MASTER_KEEPALIVE_ARGS`                                                                                                                                                                                |
| `windowsRemote.ts` +527 (new)      | `psSingleQuote`. `buildPowerShellEncodedCommandArgs` (`powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand <base64 UTF-16LE>`). `WINDOWS_POWERSHELL_STDIN_ARGS` runs `[scriptblock]::Create([Console]::In.ReadToEnd())` so the script goes on stdin. Error patterns in English and Chinese, plus German per the review. Resolve-or-install preamble with lock files, SHA-256 check, `curl.exe`/`Invoke-WebRequest` and `tar.exe`/`Expand-Archive`. Launch via `Start-Process` hidden, state files and `__ssh-helper pick-port/wait-ready/runtime-port`. Stop via `Stop-Process -Force`. Log tail of `server.log` and `server.err.log` |
| `windowsRemote.test.ts` +190 (new) | six `it` cases                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Test file: cases 1-3 are pure functions (quoting, UTF-16LE round trip, error-pattern matching). Case 4 uses `assert.include` on generated script text. Case 5 checks the POSIX runner text for `win32-x64`, `.zip` and `System32/tar.exe`. Case 6 runs `launchOrReuseRemoteServer` with a fake spawner whose first command fails with a cmd.exe error and whose second succeeds. It asserts `remoteHostKind === "windows"` and `-EncodedCommand` in the second command. Nothing runs PowerShell, `t3`, the scripts, a download, the checksum or the lock logic.

**Review comments (E4):** all 15 are by the bot: 9 Major, 5 Minor, 1 Trivial.

| Topic                           | Comments (file:line, severity)                                                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cygwin path                     | `tunnel.ts:587` Major: use `cygpath -w` before `System32/tar.exe`                                                                                           |
| Shell-error detection and cache | `tunnel.ts:1360` Major: German cmd.exe missed. `tunnel.ts:2137` Major: revalidate a cached Windows kind when the endpoint changes                           |
| PowerShell quoting              | `windowsRemote.ts:32` Minor: typographic apostrophes. `:401` Major: argument boundaries for `serve`                                                         |
| Exit codes                      | `:50` Major: reset `$LASTEXITCODE`. `:162` Minor: require a successful `--version` exit                                                                     |
| Locking                         | `:119` Major: stale-lock reclaim race. `:512` Minor: hold the launch lock during stop                                                                       |
| State on reconnect              | `:363` Minor: move the managed record to the new state key. `:376` Major: replace the server when the runner changes. `:389` Major: wait for the home owner |
| Process ownership               | `:502` Major: verify identity before `Stop-Process -Force`                                                                                                  |
| Tests                           | `windowsRemote.test.ts:117-136` Minor: behavior checks instead of token checks. `:149` Trivial: use the test clock                                          |

### 14. Most PR targets exist on HEAD at shifted lines, and its new code does not (E6)

- `tunnel.ts` is 2662 lines at HEAD, 2309 at the PR merge-base and 2488 at PR head. The review's line numbers `587`, `1360` and `2137` are PR-head numbers. At HEAD they land on a shell comment, `REMOTE_MANAGED="$(cat "$MANAGED_FILE" ...)"` and `    }`. At the merge-base they land on `fi`, `}` and `);`.
- Symbol lines:

| Symbol                           | merge-base | PR head | HEAD |
| -------------------------------- | ---------- | ------- | ---- |
| runner `Darwin arm64` case       | 535        | 545     | 716  |
| `launchOrReuseRemoteServer`      | 1251       | 1292    | 1511 |
| `issueRemotePairingToken`        | 1315       | n/a     | 1581 |
| `stopRemoteServer`               | 1370       | 1489    | 1636 |
| `readRemoteServerLogTail`        | 1397       | n/a     | 1663 |
| `startSshTunnel`                 | 1515       | 1669    | 1789 |
| mux keepalive `sh -c 'exec cat'` | 1601       | n/a     | 1877 |
| `makeSshEnvironmentManager`      | 1809       | 1966    | 2083 |

The `n/a` entries were taken from hunk ranges and not confirmed by grep.

- Present at HEAD: the symbols above, `REMOTE_READY_TIMEOUT_MS` (73), `REMOTE_LAUNCH_LOCK_WAIT_SECONDS` (104), `REMOTE_ARCHIVE_LAUNCH_TIMEOUT_MS` (85), `isNodeScriptRunner` (166), `__ssh-helper` `pick-port`, `wait-ready` and `runtime-port` (`sshHelper.ts:46,89,112`), and `win32-*` keys and `.zip` names in `cliRelease.ts:18-19,42`.
- Absent at HEAD: `windowsRemote.ts`, `windowsRemote.test.ts`, `RemoteHostKind`, `isWindowsRemoteShellError`, the `remoteHostKind` parameter and the `remoteHostKinds` map. The runner has no `MINGW`, `MSYS`, `CYGWIN` or `.zip` text (grep).

## Code References

Key files, not exhaustive.

- `packages/ssh/src/tunnel.ts`: runner `668-767`, lock script `491-666`, launch script `812-1331`, pairing `1334-1346`, stop `1348-1378`, log tail `1380-1386`, `remoteLoginShellArgs` `1503-1510`, launch `1511`, pairing `1581`, stop `1636`, tunnel `1789-1904`, manager `2083-2640`.
- `packages/ssh/src/command.ts`: `remoteStateKey` `79-92`, quoting `179-189`, ssh args `113-136`, `runSshCommandInScope` `242-376`, `resolveSshTarget` `419-456`.
- `packages/ssh/src/auth.ts:205-277`, `errors.ts`, `launcherTestHarness.ts`, `tunnel.test.ts`.
- `packages/shared/src/cliRelease.ts`, `apps/server/src/cloud/pinnedRuntime.ts`, `apps/server/src/cli/sshHelper.ts`.
- `apps/server/src/device/{SshDeviceHost,localSshDeviceHost,sshDeviceScript}.ts` and `sshDevice.raw.cjs`.
- `apps/desktop/src/ssh/DesktopSshEnvironment.ts`, `apps/desktop/src/ipc/methods/sshEnvironment.ts`, `apps/desktop/src/ipc/channels.ts:76`.
- `apps/web/src/connection/platform.ts`, `apps/web/src/components/settings/ConnectionsSettings.logic.ts`, `AddEnvironmentDialog.tsx`.
- `apps/mobile/src/connection/platform.ts:144-170`, `apps/mobile-nitro/src/connection/platform.ts:195-205`.
- `docs/user/remote-access.md`, `docs/user/devices.md`, `docs/internals/05_remote.md`, `docs/internals/18_client-parity.md`.

## Architecture Documentation

- The SSH layer drives a remote POSIX `sh` through scripts built from string templates with `@@TOKEN@@` placeholders. It runs them over ssh stdin and parses one JSON line from stdout.
- Remote state is files under `~/.t3`. Ownership is decided by `kill -0`, `ps` and lock files, with no daemon. Launch is idempotent (adopt, reuse, replace, start) under one launch lock per home.
- The desktop app owns the tunnel (renderer, IPC, `SshEnvironmentManager`). Mobile clients get an unsupported stub. The manager's per-target `KeyedLock` serializes ensure, claim settlement and disconnect.
- Release archive naming and platform keys live in `packages/shared`. The SSH shell runner keeps its own three-key copy.
- The device-host path is independent of managed environments. It uses its own `~/.t3/device` tree, Node on the remote, and heartbeat-driven reconnect.

## Open Questions

- Whether OpenSSH joins the multiple remote-command argv elements with spaces, and how Node quotes argv for `ssh.exe` (external behaviour, not checked).
- Whether any caller can pass a value containing `@@TOKEN@@` into `applyScriptPlaceholders`.
- Whether a `nohup`-only detach survives ssh teardown on all hosts, and whether `kill $PPID` ends the sshd connection (`SshDeviceHost.ts:34-36`).
- Behavior of `managed_server_running` on hosts without `ps` (`tunnel.ts:802`) and of symlink locks on Windows hosts (`sshDevice.raw.cjs:136`).
- Text of `SshCommandError` messages, and `SshLaunchError`/`SshPairingError` alternates at `tunnel.ts:1554,1562,1614,1622`.
- Whether the Electron IPC prefix appears in real error text. The preload bridge, the `SshEnvironmentGateway` definition in `client-runtime`, `EnvironmentRoutesSection.tsx:57` (`ssh: "terminal"`) and `apps/mobile-nitro/src/i18n/messages.ts` were not read.
- Contents of the two screenshot comments on #63380, the PR's label names, and the PR-head lines marked `n/a`.
- Bodies of `tunnel.test.ts:1316-1548` and `command.test.ts` stubs were read only at a high level. No tests were run.
- Not read: `serverOwnerMachine.ts`, `serviceLauncher.ts`, `DesktopUpdateMarker.ts`.
