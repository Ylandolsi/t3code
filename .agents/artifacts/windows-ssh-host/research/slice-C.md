# Slice C: SSH remote launch, tunnel, and SSH device host

Read-only research. Paths are relative to the repo root. Line numbers were checked against the live files on branch `t3/review-discussion-63380-closed-issue`. No tests were run; test references below are titles read from the test files. "unverified" marks anything not confirmed from source in this slice.

Sources: `packages/ssh/src/tunnel.ts` (2662 lines), `packages/ssh/src/command.ts`, `apps/server/src/device/{SshDeviceHost,localSshDeviceHost,sshDeviceScript}.ts`, plus `apps/server/src/device/sshDevice.raw.cjs`, `deviceToolMaintenance.{ts,raw.cjs}` and `apps/server/src/cli/sshHelper.ts` (the archive-mode `__ssh-helper` implementation, read because the launch script calls it).

---

## 1. Remote state

**stateKey** (`packages/ssh/src/command.ts:79-92`)

```ts
export function targetConnectionKey(target) {
  return `${target.alias}\u0000${target.hostname}\u0000${target.username ?? ""}\u0000${target.port ?? ""}`;
}
// remoteStateKey: sha256(targetConnectionKey(target)) -> Hex.encode -> .slice(0, 16)
```

- The key is built from the resolved target. `resolveSshTarget` runs `ssh -G` (`command.ts:419-456`). `ensureEnvironment` then overrides username and port with the user's saved values (`tunnel.ts:2525-2531`).
- Launch, pairing, stop and log tail all derive the key the same way (`tunnel.ts:1526`, `1592`, `1645`, `1673`).

**Per-target directory:** `$HOME/.t3/ssh-launch/<stateKey>/` (`tunnel.ts:819`, `chmod 700` at `833`).

| Entry          | Path                        | Written / read                                                                                                                        | Lines                                         |
| -------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| port           | `<stateKey>/port`           | written by the launch script and read back on reuse                                                                                   | `822`, `1088`, `1103`, `1204`, `1278`         |
| pid            | `<stateKey>/pid`            | server PID; removed on stop and on failed start                                                                                       | `823`, `1102`, `1277`, `1318`, `1299`, `1376` |
| managed        | `<stateKey>/managed`        | `managed` (this launcher started it) or `external` (adopted from `server-runtime.json` or a sibling record)                           | `824`, `1104`, `1107`, `1134`, `1205`, `1279` |
| server.log     | `<stateKey>/server.log`     | server stdout and stderr. Truncated on each fresh start (`1273-1274`). Tailed on failure (`1293`) and by the log-tail script (`1384`) | `825`, `1273-1274`                            |
| run-t3.sh      | `<stateKey>/run-t3.sh`      | installed runner, mode 700, replaced on every launch and pairing                                                                      | `826`, `845`, `864`, `1340-1343`              |
| run-t3.next.$$ | `<stateKey>/run-t3.next.$$` | staging copy of the runner; removed on exit                                                                                           | `827`, `835`                                  |
| launcher       | `<stateKey>/launcher`       | ID of the desktop install that owns the record; validated as 32 hex (`1484-1485`); kept on stop (`1280`)                              | `868-874`, `1137`, `1281-1285`, `1354`        |

**Shared per home (not per key):**

- Launch lock: `$HOME/.t3/ssh-launch/.launch.lock` (`828`). It serializes launches for every target on the same home. Its guard and break files are `.launch.lock.guard` and `.launch.lock.break`.
- Default server runtime file: `$HOME/.t3/userdata/server-runtime.json` (`821`). The server writes it. The script only reads it.
- Update marker: `$HOME/.t3/runtime/desktop-update-in-progress` (`contracts/src/desktopBootstrap.ts:45-46`; read at `tunnel.ts:1041`, `1216-1227`). TTL is 60 000 ms.
- Owner locks, checked by `home_owned` (`tunnel.ts:963-964`): `$HOME/.t3/runtime/service-serving.lock` and `$HOME/.t3/userdata/server-owner.sqlite`. Machine-owner records are in `$HOME/.t3/userdata/server-owner-machines/` (`983-988`).
- Runtime install (archive mode): `$HOME/.t3/runtime/versions/<ver>/` with `.install-complete` (`697-701`, `760`). Staging is `.staging-XXXXXX` in the same directory (`726`). Install lock is `.<ver>.install.lock` (`703`).
- The runner uses a host-provided `t3` on PATH only if `t3 --version` prints exactly `t3 v<ver>` (`tunnel.ts:687-692`).

---

## 2. Lock helpers (`REMOTE_LOCK_SCRIPT`, `tunnel.ts:491-666`)

The same text is interpolated into the runner (`705`) and the launch script (`829`). Two locks use it:

- Install lock: `t3_acquire_lock "$T3_LOCK" 360 ... installation` (`712`). The 4th argument enables the legacy directory-style stale recovery (`564-598`).
- Launch lock: `t3_acquire_lock "$LAUNCH_LOCK" <335> ... launch` (`859`). See the value below.

**Acquire** (`t3_acquire_lock`, `529-666`):

1. Opens `$1.guard` on fd 9 (`532`). Each acquire attempt runs `t3_claim_guard`.
2. `t3_claim_guard` (`491-503`) uses `flock -n 9` if present. Otherwise it uses a Perl `flock` on fd 9 (macOS has no `flock`). Otherwise it sets `T3_GUARDED=0` and continues unguarded.
3. Before reading the owner PID, it claims `$1.break` with a noclobber write of its own PID (`545`). A live owner of the break file makes the attempt wait (`555`). An empty break file is tolerated for four polls (`550-552`).
4. Stale reclaim for a file lock (`599-630`). If the file holds a PID and `t3_pid_alive` (`kill -0`, digit check, `525-528`) says it is dead, the file is removed (`625`). An empty file counts as unowned for five polls before reclaim (`601-604`).
5. If the lock was held by an unguarded process or a `.releasing.<pid>` marker exists, it stops with "Cannot safely recover" (`606`, `631-634`).
6. Creates the lock with a noclobber write of `$$`, under `umask 077` (`636-651`). A write failure (rc 3) retries up to five times, or until the wait budget runs out (`653-659`).
7. Waits one second per iteration (`661`) and gives up after `$2` seconds (`660`, `664-665`: "Another ... has held ... for too long").

**Wait budgets:**

- Install lock: 360 s (`tunnel.ts:84`).
- Launch lock: `REMOTE_LAUNCH_LOCK_WAIT_SECONDS` is a sum of timeouts (`tunnel.ts:104-114`): 60 000 + 120 000 + 2×2 000 + 3×2 000 + 10 000 + 5×1 000 + 67 000 (update wait) + 63 000 (owner wait) = 335 000 ms, so **335 s**. This value is computed from the constants, not hard-coded.

**Release** (`t3_release_lock`, `506-524`): removes the lock file only if its content equals `$$` (`507`). When unguarded, it writes a `.releasing.$$` marker around the `rm` (`511-515`). It also removes `.break` if this process held it, and closes fd 9 (`523`). Traps: the runner (`710-711`) and the launch script (`838`, `841`). HUP, INT, PIPE and TERM exit 1.

**Tools relied on:** `flock` or `perl` (fallback), `kill -0`, `ps`, `cat`, `printf`, `rm`, `mkdir`, `mv`, `cmp`, `sleep` (fractional `sleep 0.1` is used at `898` and `1322`, so fractional sleep is assumed), `date`, `id`, `sed`, `tr`, `cut`, `grep`, plus POSIX `sh` features (`set -C`, `umask`, `exec 9>>`).

---

## 3. Reuse, adopt, replace, or start (`REMOTE_LAUNCH_SCRIPT`, `tunnel.ts:812-1331`)

The script arrives on stdin of `sh -s`. Remote command is built by `remoteLoginShellArgs` (`tunnel.ts:1503-1509`). Order of decisions:

1. Prepare: create `STATE_DIR` (`831`), write the runner to `run-t3.next.$$` (`842-845`). In archive mode the runner's `--version` call fetches the archive before any probe (`851`).
2. Take the launch lock (`859`). Compare the new runner with the installed one; `RUNNER_CHANGED=1` if they differ (`860-864`).
3. Launcher ownership (`868-874`). If the recorded launcher differs from this request's ID, `FOREIGN_LAUNCHER=1` (another desktop's server; it is borrowed, not replaced).
4. `adopt_default_server` (`1062-1120`) reads `server-runtime.json` (`resolve_default_runtime_port`, or `__ssh-helper runtime-port`). If the runtime PID is ours (`pid_ours`) and it answers within 2 s, the server is adopted:
   - If our recorded PID is `managed`, the old PID is killed and the record becomes `external` (`1094-1104`). Otherwise the port and `external` are recorded (`1106-1109`).
5. If the adopted server is `external` and no longer alive (`server_running`), the record is cleared (`1146-1157`).
6. If a `managed` record exists and `managed_server_running` (`794-803`) holds:
   - Replace when `RUNNER_CHANGED=1`, the launcher is ours, and `keeps_running_server` is false. The old server is killed and waited on (`1161-1166`). `keeps_running_server` is archive-mode only and checks that the runtime file names this PID with a version at or above the runner's (`920-923`; `apps/server/src/cli/sshHelper.ts:155-177`).
   - Otherwise, if `managed_server_stopping` (`929-935`) says it is shutting down (runtime PID matches and `wait-ready` returns 2, meaning refused), wait 2 s, then `kill -9`, and fail if it is still running (`1167-1177`).
   - Otherwise, if it is not ready within 60 s, fail with "still running but did not become ready... left running" (`1181-1183`).
   - Otherwise a foreign launcher makes it `external` (`1184-1185`). Otherwise the server is reused as is.
7. If there is still no port, borrow a sibling key's `managed` server if its PID is alive and it answers in 2 s (`1195-1211`).
8. If there is still no port, wait while the update marker is present, up to its TTL, adopting the default server if it appears (`1212-1235`).
9. Owner wait (`1241-1259`): while no port is known and the home is held (`home_owned`, `940-968`), adopt if possible. If `owner_elsewhere` names another machine, exit 1 with a shared-home message (`1248-1252`). Otherwise wait up to `T3_READY_TIMEOUT_SECONDS` (60 s), then exit 1 (`1253-1256`).
10. Start, only if still no port (`1260-1324`). Details are in section 4.
11. Output: `{"remotePort":N,"remoteHost"?:"::1","serverKind":"managed|external"}` (`1325-1329`). Parsed by `decodeRemoteLaunchOutput` (`tunnel.ts:248-251`, `1551-1577`).

**PID liveness and ownership**

- `pid_ours` (`772-793`): `kill -0` must succeed; the state must not be zombie (`Z`) or dead (`X`); real and effective UID must equal `id -u` (`792`), read from `ps -o ruid= -o uid=`, or `/proc/<pid>/status` when `ps` is missing (`781-791`). On `/proc`, `Tgid` must equal the PID so a thread is not taken for a process (`785`).
- `managed_server_running` (`794-803`): `pid_ours` and the process's command line must contain ` serve --host 127.0.0.1 --port <digits>` (`798`). If `ps` cannot read the process's args, it returns true only when `ps` cannot read `$$` (`802`). This fallback is as written; not verified on hosts without `ps`.
- `server_running` (`903-908`): `kill -0` and not zombie. It has no UID or argument check. It is used for the adopted PID (`1149`).

**Server-side runtime record:** the comment at `tunnel.ts:88-89` says the server publishes `server-runtime.json` after it answers HTTP. The launch script waits up to 10 s for it to name this server (`1304-1323`).

---

## 4. Process start, detach, port pick, readiness

**Port pick** (`REMOTE_PICK_PORT_SCRIPT`, `tunnel.ts:293-342`):

- Preferred port is the number in `PORT_FILE` if it parses, otherwise 3773 (`DEFAULT_REMOTE_PORT`, `65`). It scans `start` through `start+199` (`REMOTE_PORT_SCAN_WINDOW`, `66`).
- A port is free only if `canBind` on `127.0.0.1` succeeds and `answersOnLoopback` fails. `answersOnLoopback` treats a 1 s connect timeout as "answers" (`316-330`).
- Exits 1 when no port is free. The launch script then prints "Failed to find an available port" (`1263-1270`).
- Archive mode calls `__ssh-helper pick-port` (`875-879`), which is implemented in `apps/server/src/cli/sshHelper.ts:20-65` and mirrors this logic.

**Start** (`tunnel.ts:1273-1279`):

```sh
rm -f "$LOG_FILE"
(umask 077 && : >"$LOG_FILE")
nohup env T3CODE_NO_BROWSER=1 "$RUNNER_FILE" serve --host 127.0.0.1 --port "$REMOTE_PORT" --base-dir "$DEFAULT_SERVER_HOME" 9>&- >>"$LOG_FILE" 2>&1 < /dev/null &
REMOTE_PID="$!"
```

- Detachment is `nohup`, a trailing `&`, stdin from `/dev/null`, and fd 9 closed (`9>&-`) so the child does not hold the lock fd. The script does not use `setsid`, `systemd-run` or `tmux`. Whether the process survives SSH session teardown depends on `nohup` alone; this is not confirmed on all hosts (unverified).
- The launch script then exits 0 (`1330`). The lock is released by its EXIT trap, so the server outlives the launch.

**Readiness:**

- `wait_for_new_server` (`915-918`): `wait_ready` for 60 s (`REMOTE_READY_TIMEOUT_MS`, `73`). If the server is still migrating, wait 120 s more (`REMOTE_MIGRATION_GRACE_MS`, `74`).
- `wait_ready` (`884-892`) calls `__ssh-helper wait-ready` (archive) or the Node script (`REMOTE_WAIT_READY_SCRIPT`, `344-395`). Each probe is `GET /` on `REMOTE_HOST` (`127.0.0.1`, or `::1` when adopted), with a 1 s probe timeout and a 100 ms gap. 2xx is ready. Exit 2 means every probe was refused.
- `server_migrating` (`910-914`) is true when the log contains the migration-started or progress message and not the finished message. The strings come from `packages/shared/src/databaseMigrationLog.ts:5-7`.
- On failure (`1286-1301`): prints the log tail (80 lines, `1293`) or notes an empty log, kills the server, waits 2 s, and removes `pid`, `port` and `managed`. A server still migrating is left running and the launch exits 1 with a retry message (`1287-1290`).

---

## 5. Stop and log tail

**Stop** (`REMOTE_STOP_SCRIPT`, `tunnel.ts:1348-1378`; `stopRemoteServer`, `tunnel.ts:1636-1661`):

- `stopRemoteServer` pipes the script to `sh -s` over SSH (`1650-1656`).
- If the recorded launcher differs from the requesting launcher (both non-empty), it returns `{"stopped":false}` and changes nothing (`1355-1359`).
- If `managed` is not `external` and `managed_server_running` holds, it sends SIGTERM and polls for up to 20×0.1 s (2 s) (`1363-1370`). If the server is still running, it prints "did not stop within 2 seconds. Its ownership files were kept" and exits 1 (`1371-1374`). There is no SIGKILL in this script.
- On success it removes `pid`, `port` and `managed`, and keeps `launcher`, `run-t3.sh` and `server.log` (`1376`). It prints `{"stopped":true}` (`1377`).
- Callers: the entry finalizer (`tunnel.ts:2360-2381`) runs only if the entry is still the current tunnel (`2360`). An explicit disconnect calls it under the target lock (`2613-2634`).

**Log tail** (`REMOTE_LOG_TAIL_SCRIPT`, `tunnel.ts:1380-1386`; `readRemoteServerLogTail`, `tunnel.ts:1663-1680`):

- Runs `tail -n 80 "$STATE_DIR/server.log"` if the file exists. Timeout is 10 s (`1674`). Its output is `trim()`ed.
- Used only by the tunnel-readiness failure diagnostic (`tunnel.ts:2038-2040`, `2063`). Not used by the stop path.

---

## 6. Local port forward, keepalive, hold, reconnect

**Direct forward** (`startSshTunnel`, `tunnel.ts:1833-1855`):

```
baseSshArgs(...)            // BatchMode, ConnectTimeout=10, RemoteCommand=none, RequestTTY=no, -p
-o ExitOnForwardFailure=yes
-o ControlMaster=no  -o ControlPath=none  -o ControlPersist=no
-o ServerAliveInterval=15  -o ServerAliveCountMax=3     // tunnel.ts:1845-1848
-n -N -L <localPort>:<remoteHost>:<remotePort> -- <hostSpec>
```

The process is `ssh` itself, held by `-N`. Its exit means the forward is gone.

**Keepalive, everywhere:**

| Path                                                             | Setting                                                                                 | Lines                      |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------- |
| All `runSshCommand` calls (launch, stop, pair, log tail, probes) | ServerAliveInterval=15, CountMax=3                                                      | `command.ts:272-276`       |
| Direct tunnel                                                    | ServerAliveInterval=15, CountMax=3                                                      | `tunnel.ts:1845-1848`      |
| Multiplexed tunnel (below)                                       | no ServerAlive option in its arg list (it spawns ssh directly, not via `runSshCommand`) | `tunnel.ts:1865-1878`      |
| Device host connection                                           | ServerAliveInterval=10, CountMax=3                                                      | `SshDeviceHost.ts:419-422` |

**Multiplexed tunnel (ControlMaster present):** `findLiveControlPath` reads `ControlPath` from `ssh -G` and checks it with `ssh -O check` (`command.ts:459-479`). `ensureTunnelEntry` only uses it after an auth failure on the direct path (`tunnel.ts:2335-2342`).

- The mux client runs `-T -L 127.0.0.1:<localPort>:<remote>` with ControlMaster=no and ExitOnForwardFailure=yes (`1865-1876`). The remote command is `sh -c 'exec cat >/dev/null'` on a piped stdin (`1877`, `1879`). This is the **tunnel hold**. Its stdin stays open, so the mux client does not exit when the master takes the forward. Its exit still means the tunnel is gone (`1863-1864`).
- The scope finalizer cancels the forward on the master with `ssh -O cancel -L ...` (`1888-1904`).

**Readiness and failure of a new tunnel** (`tunnel.ts:2010-2079`):

- Race: `waitForTunnelForward` (local listener probe every 100 ms, up to `SSH_TUNNEL_CONNECT_TIMEOUT_MS` = 90 s, `1767-1787`) then `waitForHttpReady` at the forwarded base URL with a 20 s overall timeout (`SSH_READY_TIMEOUT_MS`, `67`) against `exitFailure` (ssh exit with stderr tail, `1970-2009`).
- On failure: the diagnostic is logged with the remote log tail (`2031-2070`), and ssh is killed with SIGTERM and a 2 s force timeout (`2071-2078`).
- After readiness, no watcher restarts a dead tunnel. The stderr drain is forked into the entry scope (`1959-1969`). Nothing in `tunnel.ts` forks a loop that checks `ssh` after readiness (grep: `forkIn` at `1968` only).

**Reconnect** (`makeSshEnvironmentManager`, `tunnel.ts:2083-2640`):

- Per-target lock: `KeyedLock.make<string>()` (`2091`). `withTargetLock` (`2096-2101`) takes the lock keyed on `targetConnectionKey`. Its comment: "Keep one lock per target so reconnect cannot reuse a server while stop is pending" (`2095`). It is used by `ensureEnvironment` (`2543`), claim settlement (`2146`) and disconnect (`2613`).
- `ensureEnvironment` (`2513-2600`) resolves the target (`2525`), then calls `ensureTunnelEntry` under the lock (`2551`).
- `ensureTunnelEntry` (`2417-2511`): if a live entry exists, it probes the local HTTP base URL for 5 s (`2439-2457`). A slow answer from a still-listening, ssh-live forward is kept (`2461-2475`). A ready answer reuses it (`2476-2485`). A failed probe closes the entry without remote stop (`2493-2495`) and creates a new one (`2498`).
- `createTunnelEntry` (`2281-2415`): `launchOrReuseRemoteServer` (`2292-2297`). The local port prefers the last one (`preferredPorts`, `2305`, `2088`, `2347`). Then `startSshTunnel` (`2315-2345`) with auth fallback. The entry's scope finalizer kills ssh and, only if still current, runs the remote stop (`2352-2407`).
- Reconnect is on demand. A dead tunnel is noticed the next time `ensureEnvironment` runs; there is no timer in `tunnel.ts`. This is read from the code; runtime behavior is not verified.

**Tests (titles read, not run):**

- `packages/ssh/src/tunnel.test.ts`: `ssh tunnel scripts` describe (`116`), including "reuses the local port when an idle tunnel is rebuilt" (`695`), "replaces a forward whose ssh exited without probing its old port" (`571`), "waits for a tunnel whose ssh connection outlasts the readiness timeout" (`381`), "fails with a readiness error when ssh never connects" (`740`). Also `archive launch script` (`1316`), `SSH launch during desktop update` (`1549`), `remote stop script` (`1800`), `stale managed pid file` (`1052`, Linux-only).
- `packages/ssh/src/command.test.ts`: 5 tests, including "derives a stable remote state key" (`80`), "redacts credentials from stdout in non-zero command failures" (`103`).

---

## 7. Device host (`SshDeviceHost.ts`) versus the managed-environment path

**Relationship.** The device host shares no launch or tunnel code with `tunnel.ts`. Its only `@t3tools/ssh` import is `command.ts` (`SshDeviceHost.ts:8-9`: `runSshCommand`, `baseSshArgs`, `resolveSshCommand`, `SshCommandError`). It uses its own remote tree and its own locks:

- Managed environment: `~/.t3/ssh-launch/<key>/`, lock `~/.t3/ssh-launch/.launch.lock` and `~/.t3/runtime/versions/...` (sections 1-4).
- Device host: `~/.t3/device/tools/<name>@<ver>/` and `~/.t3/device/hosts/<owner>/`, with a symlink lock (`sshDevice.raw.cjs:122-170`, `253-256`).
- `owner` = first 24 hex of sha256 of `environmentId\0stateDir\0hostId` (`SshDeviceHost.ts:212-226`).

**Bootstrap** (`SshDeviceHost.ts:116-132`): runs `sh -c <quoted env + script>`. The script is `command -v node ... || { echo "Node is missing..." ; exit 1; }; exec node`, with the device script on stdin (`remoteDeviceScript`). Modes: `probe`, `start`, `agent-start`, `stop-agent`, `stop`. Timeout is 1 300 000 ms for `start` and `agent-start`, and 45 000 ms otherwise (`127`). `probe` runs from `inspect` and `platformAvailability` (`232`, `341`, `686`) and from `ensureReady` (`630`). `start` runs from `connectOnce` (`358`) and returns JSON with `hubPort`, `hubToken`, optional `daemonPort`, `token`, `entryPath`, `helpers` (`89-100`, `360`).

**Heartbeat and hold** (`SshDeviceHost.ts:32-44`, `399-447`):

- `UNHEALTHY_PROBE_LIMIT = 3` (`32`).
- `TUNNEL_HEARTBEAT` is `Stream.tick("10 seconds")` writing `"\n"` to the ssh stdin (`37-40`, `438`).
- `HOLD_TUNNEL` (`41-44`) runs on the remote: `trap n=0 USR1`, then `exec 3<&0` and a background reader. Each heartbeat line sends `USR1` to the shell, resetting `n`. If stdin reaches EOF, the reader runs `kill $$`. The main loop sleeps 10 s, six times. After 60 s with no heartbeat it kills the reader and `$PPID`. The comment (`34-36`) says `$PPID` ends the sshd connection. Whether `kill $PPID` ends sshd's connection on real hosts is unverified.
- The ssh command is `-L 127.0.0.1:<hubPort>:127.0.0.1:<remoteHub>` (+ daemon), `ExitOnForwardFailure=yes`, `ClearAllForwardings=no`, `ControlMaster=no`, `ControlPath=none`, `ControlPersist=no`, `ServerAlive 10/3`, `-T` (`402-437`). The remote command is `exec sh -c HOLD_TUNNEL`.
- Forwards are confirmed by the stdout marker `t3-device-forwards-held` (`33`, `462-477`). Nothing is sent to the ports before the marker arrives (`458-461`). Ready is checked with `/readyz` on the hub and `/health` on the daemon (`519-539`).

**Unhealthy and reconnect** (`SshDeviceHost.ts:554-597`):

- `unhealthy` sleeps 10 s, probes hub `/readyz` and daemon `/health` (5 s timeout each), and counts consecutive misses (`554-573`). Three misses end it.
- `Effect.raceFirst(child.exitCode, unhealthy)` (`575`). If the connection is still current and not stopped, status becomes "starting" with "Reconnecting to device host" and the scope closes (`576-579`).
- Reconnect loop (`580-596`): delay starts at 1000 ms and doubles to 30 000 ms. Each attempt runs `connect()` under the host lock (`584-587`).
- `stop` (`644-655`) closes the connection and runs `bootstrap(..., "stop")` only if the host was ever activated.

**Local-host filter** (`localSshDeviceHost.ts:23-84`): `isLocalSshDeviceHost` runs `ssh -G` (5 s), returns false when port is not 22 or a proxy is set (`41-45`), resolves the host name (IP literal or DNS, 2 s), and returns true only if all addresses are local or loopback (`58-70`). `remoteSshDeviceHosts` drops hosts for which this is true (`74-84`).

**Tests (titles read, not run):**

- `apps/server/src/device/SshDeviceHost.test.ts`: "preserves installed status after probes and cleans failed agent activation" (`24`), "sends nothing to a forwarded port until ssh reports it holds the port" (`216`), "does not go ready on a forward whose ssh exited after confirming it" (`279`), "lists Android devices without probing the host again once it reports Android" (`341`), and one more at `460`.
- `apps/server/src/device/sshDeviceScript.test.ts`: "uses the SDK the probe accepted for later SSH commands" (`64`), "finds Android Studio Java on macOS when the java launcher has no JDK" (`81`), "preserves shell metacharacters and newlines in remote arguments" (`108`), "stop kills a hub that ignores SIGTERM instead of leaving it running" (`190`), "stop keeps the hub record and fails when the hub outlives SIGKILL" (`250`).
- `apps/server/src/device/localSshDeviceHost.test.ts`: "removes only self targets from a fanned-out host list" (`62`), "sees an address added after the server started" (`82`).

**Remote assumptions made by `sshDeviceScript.ts` and the raw script it embeds**

`sshDeviceScript.ts` builds the script from `remoteDeviceEnvironment` (`7-20`), `deviceToolMaintenanceScript`, `sshDevice.raw.cjs` and the versions (`25-36`). The assumptions:

1. POSIX `sh` runs the command (`SshDeviceHost.ts:111-115`), and `$HOME` is set (`SshDeviceHost.ts:321`, `cd "$HOME/.t3/device/hosts/<owner>"`).
2. `node` on the non-interactive PATH (`SshDeviceHost.ts:124`). The probe requires Node 22.12 or newer (`sshDevice.raw.cjs:245-247`) and `npm` on PATH (`248-249`).
3. PATH extended with `$HOME/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin` (`sshDeviceScript.ts:7`).
4. Android SDK discovery: `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `$HOME/Library/Android/sdk`, `$HOME/Android/Sdk` (`sshDeviceScript.ts:8-13`). Android Studio JBR for Java, with `java -version` as a check (`14-19`). The raw script needs `platform-tools/adb`, `emulator/emulator` and `cmdline-tools/latest/bin/avdmanager` under the SDK (`sshDevice.raw.cjs:220-234`).
5. iOS needs `process.platform === "darwin"` and `xcrun simctl help` (`sshDevice.raw.cjs:208`).
6. Hub platform is `android` unless on darwin (`302`). The emulator gets `-gpu host` on darwin (`318`) and camera flags from `emulator -help-camera-*` (`303-314`).
7. Home is `os.homedir()` with `.t3/device` under it (`sshDevice.raw.cjs:7-8`). Tools are `~/.t3/device/tools/<name>@<ver>/` with `.install-complete` (`41`).
8. Process inspection: `ps -p <pid> -o command=` (`53`, `92`); `ps -ax -o command=` in maintenance (`deviceToolMaintenance.raw.cjs:99`); PowerShell `Get-CimInstance Win32_Process` on `win32` (`87-98`). `process.kill(pid, 0)` semantics (`sshDevice.raw.cjs:80-87`; `deviceToolMaintenance.raw.cjs:4-11`).
9. Symlink-based locking: `fs.symlinkSync` and `fs.readlinkSync` (`sshDevice.raw.cjs:127`, `136`). No Windows branch is in `acquireLock`. Whether symlink creation works on a Windows host is unverified.
10. `npm install --prefix` can reach the registry, with a 600 s timeout (`187-191`).
11. Detached hub spawn: `detached: true` and `child.unref()` (`364-383`).
12. Hub and daemon CLI flags and paths: `--port --host --require-token --hide-sidebar --hide-boot-device --platform` (`351-361`); `../../vendor/serve-sim/dist` relative to the hub entry (`456`); `daemon stop --state-dir` and `devices --json` on the agent CLI (`274`, `425-431`, `448`); `AGENT_DEVICE_*` env (`440-447`). The behavior of these external CLIs is not in this repo (unverified).
13. Hub prints `token=<value>` to its log, read with `/\btoken=([\w.~-]+)/` (`345-348`). Endpoints `/readyz` and `/health` (`SshDeviceHost.ts:520-521`).

**Windows note (facts only).** `SshDeviceHost.ts:172-210` detects Windows after a failed bootstrap. It runs `echo %OS% $env:OS` and `node -p process.platform` over SSH. A match yields `SshWindowsHostError` (`47-54`). The device scripts above are POSIX-shell and use POSIX paths, so they are not written for Windows hosts. Behavior on a real Windows host is unverified; this slice did not run anything.

---

## Summary of unverified items

- Whether `kill $PPID` in `HOLD_TUNNEL` ends the sshd connection on real hosts (`SshDeviceHost.ts:34-36`).
- Whether a `nohup`-only detach keeps the managed server alive across every SSH host configuration (`tunnel.ts:1275`).
- `ps`-less host behavior of `managed_server_running` (`tunnel.ts:802`).
- Symlink lock behavior on Windows hosts (`sshDevice.raw.cjs:136`).
- External CLI behavior: `agent-device`, `expo-device-hub`, `npm` (outside this repo).
- `serverOwnerMachine.ts`, `serviceLauncher.ts` (`stateDirOwned`, `serviceLauncherIsServing`), `DesktopUpdateMarker.ts` and `compareExactServiceVersions` were not read. Their behavior is inferred only from call sites in `sshHelper.ts:16-18`, `195-218`.
- No tests were run.
