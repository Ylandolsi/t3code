# Slice B: SSH remote runtime, install, runner, pairing, helper, tests

Read-only research. Nothing was run; every claim below comes from reading source. Line numbers are from the live files in this worktree. Paths are repo-relative.

Key files:

- `packages/ssh/src/tunnel.ts` (2662 lines)
- `packages/shared/src/cliRelease.ts` (172 lines), `cliRelease.test.ts` (45 lines)
- `apps/server/src/cloud/pinnedRuntime.ts` (1246 lines), `pinnedRuntime.test.ts` (790 lines)
- `apps/server/src/cli/sshHelper.ts` (231 lines), `sshHelper.test.ts` (39 lines)
- `apps/desktop/src/ssh/DesktopSshEnvironment.ts` (232 lines)
- `packages/ssh/src/command.ts`, `packages/ssh/src/launcherTestHarness.ts`, `packages/ssh/src/tunnel.test.ts` (1857 lines)

---

## 1. Runtime choice, download, checksum, extraction, location, version pin

### Choice (desktop side)

`resolveDesktopSshCliRunner` (`apps/desktop/src/ssh/DesktopSshEnvironment.ts:86-102`):

```ts
if (environment.isDevelopment && devRemoteEntryPath !== undefined) {
  return { nodeScriptPath: devRemoteEntryPath, nodeEngineRange: serverPackageJson.engines.node };
}
const releaseBaseUrl = env[CLI_RELEASE_BASE_URL_ENV]?.trim() || undefined;
return {
  archiveVersion: environment.appVersion,
  ...(releaseBaseUrl === undefined ? {} : { releaseBaseUrl }),
};
```

- Dev builds with a source entry point use `nodeScriptPath` (Node mode). Everything else uses `archiveVersion = environment.appVersion` (archive mode).
- `T3CODE_RELEASE_BASE_URL` (`CLI_RELEASE_BASE_URL_ENV`, `cliRelease.ts:9`) optionally overrides the download base.
- The runner is wired in `apps/desktop/src/main.ts:124-125` through `resolveCliRunner`, then read in the manager at `packages/ssh/src/tunnel.ts:2536-2537`.
- The version is pinned by value: `archiveVersion` is validated against `EXACT_ARCHIVE_VERSION` (`tunnel.ts:1400-1401`, a strict SemVer regex). Anything else throws `SshInvalidArchiveVersionError` (`tunnel.ts:1418-1419`, tested at `tunnel.test.ts:117-137`). The comment says the version becomes a directory name the runner removes and recreates.

### Where the remote script is built

`buildRemoteT3RunnerScript` (`tunnel.ts:1412-1439`) substitutes the version, base URL and timeouts into `REMOTE_RUNNER_SCRIPT` (`tunnel.ts:668-767`). The base URL is `cliReleaseDownloadBaseUrl("", releaseBaseUrl)` with the trailing `/v` stripped (`tunnel.ts:1421-1424`). The default is `https://github.com/pingdotgg/t3code/releases/download` (`cliRelease.ts:45-52`). The shown URL is redacted of credentials (`tunnel.ts:1430-1432`).

Timeouts (`tunnel.ts:82-85`): checksums 30 s, archive download 240 s, lock wait 360 s, whole archive launch 900 000 ms.

### Where it lives on the remote

- Runner script: `~/.t3/ssh-launch/<stateKey>/run-t3.sh`. The state key is the first 16 hex chars of SHA-256 of the connection key (`packages/ssh/src/command.ts:83-92`). It is written by the launch script (`tunnel.ts:842-845`, `chmod 700`) or the pairing script (`tunnel.ts:1340-1343`).
- Installed runtime: `$HOME/.t3/runtime/versions/<version>/t3` (`tunnel.ts:697`). Its readiness marker is `.install-complete` containing the version (`tunnel.ts:699`, `760`).
- Staging: `mktemp -d $HOME/.t3/runtime/versions/.staging-XXXXXX` (`tunnel.ts:726`), removed by a trap (`tunnel.ts:706-711`).
- Install lock: `$HOME/.t3/runtime/versions/.<version>.install.lock` (`tunnel.ts:703`).
- The server side uses the same layout: `pinnedRuntimePaths` gives `<baseDir>/runtime/versions/<version>/t3` (`apps/server/src/cloud/pinnedRuntime.ts:75-87`), with `t3.exe` on win32.

### Runner flow (`REMOTE_RUNNER_SCRIPT`, `tunnel.ts:668-767`)

1. **Node mode** (`tunnel.ts:672-681`): only when `nodeScriptPath` is set. Requires `node` on PATH after `ensure_remote_node_path`, then `exec node <script>`.
2. **Host t3 reuse** (`tunnel.ts:687-692`):
   ```sh
   T3_SYSTEM_EXECUTABLE="$(command -v t3 ...)"
   if [ -n "$T3_SYSTEM_EXECUTABLE" ] && T3_SYSTEM_VERSION="$("$T3_SYSTEM_EXECUTABLE" --version ...)" && [ "$T3_SYSTEM_VERSION" = "t3 v$T3_ARCHIVE_VERSION" ]; then
     exec "$T3_SYSTEM_EXECUTABLE" "$@"
   ```
   It is used only on an exact text match with `t3 v<version>`.
3. **Ready check** (`tunnel.ts:697-701`): the runtime is ready if `t3` is executable and `.install-complete` equals the version. Then it execs.
4. **Lock** (`tunnel.ts:702-712`): `t3_acquire_lock` on the install lock.
5. **Platform** (`tunnel.ts:715-720`): `uname -s` and `uname -m` map to `darwin-arm64`, `linux-arm64` (or `Linux aarch64`), or `linux-x64` (or `amd64`). Anything else prints "has no t3 release archive" and exits 1. Archive name is `t3-<version>-<key>.tar.gz` (`tunnel.ts:721`).
6. **Tools** (`tunnel.ts:722-725`): `tar` is required. `t3_fetch` uses `curl -fsSL` or `wget` (`tunnel.ts:727-735`). gzip is only blamed when extraction fails (`tunnel.ts:747-752`).
7. **Download** (`tunnel.ts:736-737`):
   ```sh
   t3_fetch "$T3_RELEASE_BASE_URL/v$T3_ARCHIVE_VERSION/SHA256SUMS" ...
   t3_fetch "$T3_RELEASE_BASE_URL/v$T3_ARCHIVE_VERSION/$T3_ARCHIVE" ...
   ```
   On failure the message points at `https://t3.codes/install.sh` with `T3CODE_VERSION` (`tunnel.ts:732`).
8. **Checksum** (`tunnel.ts:738-746`):
   ```sh
   T3_EXPECTED="$(grep " \*\{0,1\}$T3_ARCHIVE$" "$T3_STAGING/SHA256SUMS" | cut -d' ' -f1)"
   T3_ACTUAL="$(sha256sum ... | cut -d' ' -f1)"   # else shasum -a 256
   if [ -z "$T3_EXPECTED" ] || [ "$T3_ACTUAL" != "$T3_EXPECTED" ]; then ... "Checksum mismatch" ... exit 1
   ```
   The checksum file comes from the same base URL as the archive, so the check is against that release's own `SHA256SUMS`. No signature is checked (unverified: no signature step appears anywhere in this script).
9. **Extract** (`tunnel.ts:747`): `tar -xzf <archive> -C <staging> --strip-components=1`. The archive and SHA256SUMS are then deleted (`tunnel.ts:754`).
10. **Proof of run** (`tunnel.ts:757-759`): `"$T3_STAGING/t3" --version` must exit 0. It checks the exit status only, not the printed version (the version match only applies to the host-PATH branch, `tunnel.ts:688`).
11. **Publish** (`tunnel.ts:760-762`): write `.install-complete`, `rm -rf` the old runtime dir, `mv` staging into place.
12. **Exec** (`tunnel.ts:764-766`): release the lock, `exec "$T3_RUNTIME_DIR/t3" "$@"`.

### Server-side install (the TypeScript path used by `service install` and self-update)

- `downloadArchive` (`pinnedRuntime.ts:449-480`) fetches the archive, computes SHA-256 with WebCrypto (`pinnedRuntime.ts:469-473`), and compares it to the expected hex (`pinnedRuntime.ts:474-478`).
- `publishedArchive` (`pinnedRuntime.ts:522-567`) fetches `SHA256SUMS` through the release asset URL, or through the GitHub API for preview builds (`pinnedRuntime.ts:543-558`), then parses it with `parseChecksums` (`pinnedRuntime.ts:559`).
- `installFromArchive` (`pinnedRuntime.ts:482-519`) runs `tar -xf <archive> -C <staging> --strip-components=1` through the process runner (`pinnedRuntime.ts:499-504`). It does not pass `-z`.
- `installPinnedRuntime` (`pinnedRuntime.ts:579-711`) writes `.install-complete` with the version (`pinnedRuntime.ts:669-676`), renames staging into place, and calls `input.validate` (`pinnedRuntime.ts:668`). The validate callbacks are `runStagedServicePreflight` in `apps/server/src/cloud/bootService.ts:1657` and `apps/server/src/cloud/selfUpdate.ts:266`.

---

## 2. Platform keys, archive names, tar command, and how each consumer uses them

From `packages/shared/src/cliRelease.ts`:

- **Keys** (`cliRelease.ts:14-21`): `darwin-arm64`, `linux-arm64`, `linux-x64`, `win32-arm64`, `win32-x64`. The comment says darwin-x64 is excluded because Node single-executables segfault there.
- **`cliArchivePlatformKey(platform, arch)`** (`cliRelease.ts:23-29`): matches `` `${platform}-${arch}` `` against the list, otherwise `undefined`.
- **`cliArchiveTarCommand(platform, env)`** (`cliRelease.ts:32-39`): `"tar"` off Windows. On win32 it is `<SystemRoot>\System32\tar.exe`, falling back to `C:\Windows`. The comment says Git-for-Windows GNU tar cannot open zip.
- **`cliArchiveFileName(version, key)`** (`cliRelease.ts:41-43`): `t3-<version>-<key>.zip` when the key starts with `win32`, else `t3-<version>-<key>.tar.gz`.
- **`parseChecksums`** (`cliRelease.ts:70-79`): reads `<64 hex>  <name>` and `<64 hex> *<name>` lines.

Usage:

| Consumer                                                | Uses                                                                                                                                                                                                                                                                                     | Where                                    |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `pinnedRuntime.ts` (server, service install and update) | `cliArchivePlatformKey` (452), `cliArchiveFileName` (526), `parseChecksums` (559), `cliArchiveTarCommand` (501), `cliReleaseAssetUrl` (441). Win32 zip goes through System32 bsdtar.                                                                                                     | `apps/server/src/cloud/pinnedRuntime.ts` |
| SSH remote runner (`REMOTE_RUNNER_SCRIPT`)              | Does not import the helpers. It repeats the key list in a `case` with the comment "Keep aligned with CLI_ARCHIVE_PLATFORM_KEYS" (`tunnel.ts:714-720`). Only three keys: darwin-arm64, linux-arm64, linux-x64. Hard-codes `.tar.gz` (`tunnel.ts:721`). Uses `tar -xzf` (`tunnel.ts:747`). | `packages/ssh/src/tunnel.ts`             |
| Public installer `scripts/install.sh`                   | `stem="t3-${version}-${platform}-${arch}"`, `archive="${stem}.tar.gz"` (line 259-260), checksum via grep on SHA256SUMS (line 285). Not a TS consumer.                                                                                                                                    | `scripts/install.sh`                     |
| Public installer `scripts/install.ps1`                  | `$archive = "$stem.zip"` (line 182), checksum by regex on SHA256SUMS (line 211).                                                                                                                                                                                                         | `scripts/install.ps1`                    |
| Release workflow                                        | Archive globs and names: `t3-*.tar.gz t3-*.zip` (line 1076), `-{darwin-arm64,linux-arm64,linux-x64}.tar.gz -win32-{arm64,x64}.zip` (line 1133). Flags `cli_archive` rows (lines 706-840).                                                                                                | `.github/workflows/release.yml`          |

Note: `tunnel.ts` has no win32 branch, so a Windows remote host never gets the archive path in the runner script. That is a remote POSIX host check.

---

## 3. What the runner needs on the remote

Two modes, chosen by `buildRemoteLaunchScript` (`tunnel.ts:1455`: `T3_ARCHIVE_MODE` is `"0"` for node script, `"1"` otherwise).

**Archive mode (default):**

- No Node is needed. The comment at `tunnel.ts:848-850` says the archive ships its helpers inside the executable.
- Needs: POSIX `sh`, `uname`, `tar`, `curl` or `wget`, `sha256sum` or `shasum`. gzip only when extraction fails.
- The launch script runs `"$RUNNER_NEXT" --version >/dev/null` (`tunnel.ts:851`). That is the first call, which triggers the download and install before the port and readiness probes.
- A host `t3` on PATH is used only if its `--version` output is exactly `t3 v<version>` (`tunnel.ts:688`).

**Node mode (dev, `nodeScriptPath`):**

- Requires `node` on PATH after `ensure_remote_node_path` (`tunnel.ts:675-679`). The launch script checks the same thing at `tunnel.ts:852-857` and checks the engine range through `buildRemoteNodeEnvScript` (`tunnel.ts:1441-1448`).

**`--version` resolution on the server binary:**

- `apps/server/src/binMain.ts:8-12`: when argv is exactly `--version` or `-v`, it calls `printCliVersion()` and returns before loading the CLI graph. Comment: "SSH setup probes the installed version."
- `apps/server/src/cliVersion.ts:5-15`: prints `t3 v<version>\n`. Color (ANSI) is added only if stdout is a TTY or `FORCE_COLOR` is set, and not if `NO_COLOR` or `TERM=dumb`. Under SSH capture stdout is not a TTY, so the plain form is expected (inference from the code, not run).

**`buildRemoteT3RunnerScript`** (`tunnel.ts:1412-1439`):

- Throws `SshMissingRunnerError` when neither `nodeScriptPath` nor `archiveVersion` is set (`tunnel.ts:1415-1417`).
- Validates the version (`tunnel.ts:1418-1419`).
- Returns the runner text with placeholders filled.

---

## 4. Pairing credential: issue, command, output

### Command built

`REMOTE_PAIRING_SCRIPT` (`tunnel.ts:1334-1346`):

```sh
STATE_DIR="$HOME/.t3/ssh-launch/@@T3_STATE_KEY@@"
DEFAULT_SERVER_HOME="$HOME/.t3"
RUNNER_FILE="$STATE_DIR/run-t3.sh"
...
cat >"$RUNNER_FILE" <<'SH'
<runner script>
SH
chmod 700 "$RUNNER_FILE"
PAIRING_BASE_DIR="$DEFAULT_SERVER_HOME"
"$RUNNER_FILE" auth pairing create --base-dir "$PAIRING_BASE_DIR" --json
```

It writes the runner, then runs `auth pairing create --json` through it. The runner (archive mode) installs the runtime if needed, then execs it.

### Issue function

`issueRemotePairingToken` (`tunnel.ts:1581-1634`):

- Runs over SSH with `remoteLoginShellArgs()` (`tunnel.ts:1597-1598`), which is `sh -l -s` (`tunnel.ts:1503-1509`), and the script as stdin (`tunnel.ts:1599`).
- Timeout is `REMOTE_ARCHIVE_LAUNCH_TIMEOUT_MS` (900 s) in archive mode, none in node mode (`tunnel.ts:1600`).
- Empty stdout: `SshPairingError` "did not return a credential" (`tunnel.ts:1605-1610`).
- Parse: `decodeRemotePairingOutput` (`tunnel.ts:251-252`) with schema `{ credential: string }` (`tunnel.ts:221-226`). Uses `decodeRemoteJsonOutput` (`tunnel.ts:228-246`), which first tries the whole stdout, then falls back to `extractJsonObject(stdout)` so login-shell noise before the JSON is tolerated. Failure gives "returned unparseable output" (`tunnel.ts:1611-1620`).
- Empty `credential` after trim: `SshPairingError` "returned an invalid credential" (`tunnel.ts:1621-1626`).

### Output format

The CLI prints (`apps/server/src/cliAuthFormat.ts:50-55`):

```ts
JSON.stringify({ id: credential.id, credential: credential.credential, ...(label ? { label } : {}), ... })
```

Command definition: `apps/server/src/cli/auth.ts:106-135`. It takes `--json`, `--ttl`, `--label`, `--base-url`, and `scopes`. The token subject is `"one-time-token"` (`auth.ts:119`).

### Manager and desktop

- `SshEnvironmentManager.ensureEnvironment` (`tunnel.ts:2536-2600`): pairing runs only when `requestOptions.issuePairingToken` is true (`tunnel.ts:2564-2577`), inside `runWithSshAuth`. On failure it releases the tunnel claim (`tunnel.ts:2571-2575`). The result is returned as `pairingToken` (`tunnel.ts:2593`).
- `DesktopSshEnvironment.ensureEnvironment` (`apps/desktop/src/ssh/DesktopSshEnvironment.ts:201-207`) passes the options straight to the manager. It does not run any pairing step itself.
- IPC contract: `packages/contracts/src/ipc.ts:403` and `414` (`pairingToken: string | null`), `436` (`issuePairingToken` option).
- Consumer (web): `apps/web/src/connection/platform.ts:305-325` reads `bootstrap.pairingToken` and calls `bridge.bootstrapSshBearerSession(httpBaseUrl, pairingToken)`. Web calls `ensureSshEnvironment` with `issuePairingToken: true` at `platform.ts:246` and with `false` at `platform.ts:368`.

---

## 5. What `apps/server/src/cli/sshHelper.ts` is

It is the hidden `__ssh-helper` command (`sshHelper.ts:220-231`, `Command.unlisted`), with seven subcommands. The remote shell scripts call it through `$RUNNER_FILE`.

| Subcommand         | Code                   | Call site in tunnel.ts | What it does                                                                                                                                                                                                                                                                                    |
| ------------------ | ---------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pick-port`        | `sshHelper.ts:46-65`   | `tunnel.ts:877`        | Starts from the recorded port in the port file, or the default. Scans a window for a port that binds on 127.0.0.1 and does not answer on loopback (`canBind` 20-28, `answersOnLoopback` 31-44).                                                                                                 |
| `wait-ready`       | `sshHelper.ts:89-109`  | `tunnel.ts:886`        | Polls `GET /` until 2xx. Exit 2 if every probe was refused, else 1.                                                                                                                                                                                                                             |
| `runtime-port`     | `sshHelper.ts:112-148` | `tunnel.ts:1008`       | **Default-home probe.** Reads `server-runtime.json`, requires integer pid and port and an `http:` origin on loopback, checks liveness with `process.kill(pid, 0)`, prints `<pid> <port> <host>`, else exit 1.                                                                                   |
| `keep-server`      | `sshHelper.ts:165-177` | `tunnel.ts:922`        | **Version check.** `keepsRunningServer` (`sshHelper.ts:155-162`) is true only when the runtime file names this pid and an exact `serverVersion` at or above this binary's `packageJson.version`. Otherwise exit 1. Called from `keeps_running_server` (`tunnel.ts:919-923`, archive mode only). |
| `home-owned`       | `sshHelper.ts:195-205` | `tunnel.ts:942`        | Exit 0 if a service launcher is serving or the state dir is owned.                                                                                                                                                                                                                              |
| `owner-elsewhere`  | `sshHelper.ts:208-218` | `tunnel.ts:975`        | Prints the hostname of another machine that holds this home, else exit 1.                                                                                                                                                                                                                       |
| `update-remaining` | `sshHelper.ts:179-192` | `tunnel.ts:1041`       | Prints remaining desktop-update wait from the marker.                                                                                                                                                                                                                                           |

---

## 6. Tests

Nothing was run. "Runs" means the test spawns a real shell or process. "Asserts" means it checks strings or return values.

### `packages/shared/src/cliRelease.test.ts` (45 lines): asserts only

- `parseChecksums` on literal text, including `*` binary markers (lines 6-18).
- `cliArchiveTarCommand` string results for linux and win32 (lines 20-26). Does not run tar.
- `newestCliReleaseVersion` on literal release lists (lines 28-44).
- Not covered: `cliArchivePlatformKey`, `cliArchiveFileName`, `cliReleaseAssetUrl`. The test file imports only `cliArchiveTarCommand`, `newestCliReleaseVersion`, `parseChecksums`.

### `packages/ssh/src/tunnel.test.ts` (1857 lines)

- **Rejects bad archive versions** (`tunnel.test.ts:117-137`): asserts only, on `buildRemoteT3RunnerScript`.
- **Mirror failure names mirror, not credentials** (`tunnel.test.ts:139-166`): **runs** `sh` on the generated runner with stub `uname` and a stub `curl` that exits 22, and a temp HOME. Asserts stderr. No real download, no checksum, no tar.
- **Host t3 reuse at exact version** (`tunnel.test.ts:168-210`, `it.each` for matching and mismatched versions): **runs** `sh` with a stub `uname` (Darwin) and a stub `t3`. Covers the host-PATH branch (lines 687-692) only.
- **Launch JSON after shell noise** (`tunnel.test.ts:247-262`): stub spawner, no shell. Asserts the port. Does not cover `issueRemotePairingToken`.
- **Login-shell settings** (`tunnel.test.ts:~283-345`, skipped on win32): **runs** real `sh`, `bash`, and zsh or tcsh if present. The remote command strings from both launch and pairing are captured and executed with a substitute stdin (`printf` of `T3_SSH_LOGIN_ENV`), so **the pairing script is not run**. Asserts the login environment. Calls `issueRemotePairingToken` at line 297 with a stub spawner.
- **Archive launch script** (`tunnel.test.ts:1316-1548`): **runs** the generated launcher through `runLauncher` (`launcherTestHarness.ts:69`, `/bin/sh -s -- ...`). Pre-seeds `runtime/versions/<v>/t3` as a shell wrapper around a fake Node `t3` (`FAKE_T3`) and writes `.install-complete` (line 1458). This skips the download, checksum, and tar paths (`tunnel.ts:701`).
- **Desktop update and launch** (`tunnel.test.ts:1549-1857`): **runs** the launcher in a real shell with fake commands. Covers launch, lock, reuse, and stop. Not install or pairing.
- **Pairing parse and empty-credential errors**: no test found. `grep` for `SshPairingError` and "SSH pairing" in test files found no match in `packages/ssh` or `apps/server`.

### `apps/server/src/cloud/pinnedRuntime.test.ts` (790 lines)

- **Installs the verified archive** (`pinnedRuntime.test.ts:76-~110`): the SHA-256 is real (WebCrypto, `archiveHex` lines 36-43). The HTTP client is fake (`releaseHttpClient` 47-54). **tar is fake**: `extractingRunner` (56-75) writes a stub `t3` file and asserts the command is `"tar"` (line 105). No real tar and no run of the binary.
- **Checksum mismatch refused** (`pinnedRuntime.test.ts:411-433`): real digest comparison, fake HTTP. Asserts the step name and that no tar command ran.
- **Staging, validate, publish, replace, prune** (lines 435-672): filesystem tests with fake runner and validate.
- **Windows shim and junction** (lines 672-742): unit-style tests on string or fs state.
- **Process-through-symlink** (lines 743-772, linux only): **runs** a real copied Node binary and a real symlink through `spawner.spawn`. Unrelated to install.
- Not covered by a visible test: the preview GitHub-API checksum path (`pinnedRuntime.ts:543-558`) (unverified: not searched exhaustively).

### `apps/server/src/cli/sshHelper.test.ts` (39 lines)

- `keepsRunningServer` cases (lines 8-18): asserts only.
- `probe` against a truncated response (lines 20-38): **runs** a real HTTP server on 127.0.0.1 that writes a partial body. Asserts `"not-ready"`.
- Not covered: `pick-port`, `wait-ready`, `runtime-port`, `home-owned`, `owner-elsewhere`, `update-remaining`.

### Desktop

- `apps/desktop/src/ssh/` has only `DesktopSshPasswordPrompts.test.ts` (195 lines). There is no test file for `DesktopSshEnvironment.ts`.
- `apps/desktop/src/ipc/methods/sshEnvironment.test.ts` exists but has no `pairingToken` or `issuePairingToken` match (grep, not read in full).
- `apps/web/src/connection/platform.test.ts:131` has a "desktop SSH pairing" block. It is in the web layer and uses bridge stubs (not read in full).
- `apps/server/src/cli/pair.test.ts:878` covers `auth pairing create --base-url`, the CLI side, not the SSH path.

### Not checked

- `scripts/install.sh` and `scripts/install.ps1` have no tests found by name in this slice. Not searched exhaustively.
- The shell behaviour of the install and launch scripts on Windows hosts is outside these tests (the runner script is POSIX; the login test is skipped on win32).
