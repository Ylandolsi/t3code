---
type: research-questions
repos:
  - identifier: pingdotgg/t3code (fork: Ylandolsi/t3code)
    sha: 85a41121fd0c3b5b970e7aae2846a20ec96409e6
flow: design-discussion
---

# Research Questions: Managed SSH environments and the remote host platform

## Key Context Pointers

- Code: `packages/ssh/src/{tunnel,command,auth,config,errors}.ts`, tests `tunnel.test.ts`, `command.test.ts`, `auth.test.ts`, `launcherTestHarness.ts`
- Shared: `packages/shared/src/cliRelease.ts` (+ `cliRelease.test.ts`)
- Server: `apps/server/src/cli/sshHelper.ts`, `apps/server/src/cloud/pinnedRuntime.ts`, `apps/server/src/device/{SshDeviceHost,localSshDeviceHost,sshDeviceScript}.ts`
- Desktop/web: `apps/desktop/src/ssh/`, `apps/desktop/src/ipc/methods/sshEnvironment.ts`, `apps/web/src/components/settings/ConnectionsSettings.logic.ts`
- Docs: `docs/user/remote-access.md:73-80`, `docs/user/devices.md:36-42`, `docs/internals/05_remote.md`
- GitHub (read via `gh` only): discussion pingdotgg/t3code#63380, issue #44018, PR #44019 (diff and inline review comments)

## Section A: Launch and bootstrap (`packages/ssh/src/tunnel.ts`, `command.ts`)

1. What exact remote command string and arguments does the code send over ssh to start a script (`tunnel.ts` ~1503-1510, 1651, 1672, 1877)? How is each piece quoted, and which shell syntax does it use?
2. How are scripts delivered to the remote side (stdin, argument, file)? Trace `stdinStream` and `runSshCommandInScope` (`command.ts` ~238-376) and the callers in `launchOrReuseRemoteServer`.
3. What does `REMOTE_RUNNER_SCRIPT` (`tunnel.ts` ~668-760) do step by step, and which `uname -s` / `uname -m` values does the platform case (~715-719) map to which outcome?
4. What quoting and escaping helpers exist (`shellSingleQuote`, `terminalArg`, `SAFE_SHELL_ARG`, `applyScriptPlaceholders`) and where is each used?
5. What ssh options and environment does the code build (`baseSshArgs`, `controlMasterArgs`, `buildSshChildEnvironment` incl. the Win32-OpenSSH note at `auth.ts` ~253), and what do they assume about the local and remote OS?
6. How do the tests fake the remote side (`launcherTestHarness.ts`, `tunnel.test.ts` ~114-184): what is stubbed, and what runs for real?

## Section B: Runtime install and pairing

1. How does the remote runtime get chosen, downloaded, verified (checksums) and extracted (`tunnel.ts` ~682-760, 1388-1440)? Where does it live on the remote, and how is the version pinned and checked?
2. Which platform keys and archive names/formats does `cliRelease.ts` define (`cliArchivePlatformKey`, `cliArchiveFileName`, `cliArchiveTarCommand`), and how do `pinnedRuntime.ts` (~205-260, 490-530) and the SSH install script each use them?
3. What does the runner need on the remote to execute the runtime (node, bundled binary, `t3` on PATH)? Trace `buildRemoteT3RunnerScript` and the `--version` resolution.
4. How is a pairing credential issued and consumed for an SSH environment (`issueRemotePairingToken` ~1581-1632, manager ~2578, desktop `DesktopSshEnvironment.ts`)? Which command runs remotely and what output format is parsed?
5. What role does `apps/server/src/cli/sshHelper.ts` play (`__ssh-helper`), and what does its default-home probe and version check do?
6. Which tests cover install, extraction and pairing, and which of them run commands for real versus assert on script text?

## Section C: Server lifecycle (locks, PID, stop, keepalive, log tail)

1. What files and directories form the remote state (`~/.t3/ssh-launch/<stateKey>/`, `port`, `pid`, `managed`, `server.log`, `run-t3.sh`, launch lock, install lock)? How is `stateKey` derived (`remoteStateKey`, `command.ts` ~83)?
2. How do the lock helpers (`REMOTE_LOCK_SCRIPT` ~491-560) acquire, wait on and reclaim locks, and what tools do they rely on?
3. How does the launch script decide to reuse, adopt, replace or start a server (~812-1318, incl. `REMOTE_MANAGED_SERVER_RUNNING_SCRIPT` ~772)? How is PID liveness and ownership checked?
4. How does the server process get started, detached, and its port picked (`REMOTE_PICK_PORT_SCRIPT` ~293)? What does readiness look like?
5. How do stop (`REMOTE_STOP_SCRIPT` ~1348, `stopRemoteServer` ~1636) and log tail (`REMOTE_LOG_TAIL_SCRIPT` ~1380, `readRemoteServerLogTail` ~1663) work?
6. How are the local port forward, keepalive (ServerAlive args at `command.ts` ~274, `tunnel.ts` ~1846), tunnel hold command (~1877) and reconnect (`makeSshEnvironmentManager` ~2083, per-target lock ~2095) implemented?
7. How does `SshDeviceHost.ts` (heartbeat, `UNHEALTHY_PROBE_LIMIT`, `HOLD_TUNNEL`, `bootstrap`) relate to the managed-environment path in `tunnel.ts`, and what remote assumptions does `sshDeviceScript.ts` make?

## Section D: Errors, surfaces and docs

1. Which tagged errors exist in `packages/ssh/src/errors.ts`, where is each raised, and what messages reach the user (`DesktopSshEnvironment.ts` ~13-58, 129-153; `sshEnvironment.ts` ~28-106)?
2. Where does the web client clean or display SSH errors and validate host input (`ConnectionsSettings.logic.ts` ~246-250, `platform.ts` ~245, 368)? Do mobile or mobile-nitro have any SSH environment entry point?
3. What does `docs/user/remote-access.md:73-80`, `docs/user/devices.md:36-42` and `docs/internals/05_remote.md` currently say about supported hosts and requirements?
4. Which SSH-related user-facing strings exist in `apps/web/src/i18n/translations` and `apps/mobile/src/i18n/translations`, and what keys cover errors or host requirements?
5. What does `docs/internals/18_client-parity.md` say about desktop-only features, and which client surfaces does the desktop `ensure-ssh-environment` flow touch?

## Section E: Prior discussion, issue and PR

1. What does discussion #63380 report (environment, shell, exact error output) and what do its comments say, including any maintainer reply?
2. What did issue #44018 request, how and by whom was it closed, and what reason was given?
3. What does PR #44019 change file by file (`tunnel.ts` +224/-45, `windowsRemote.ts` +527, `windowsRemote.test.ts` +190)? How does it detect the remote platform, build and send commands, install the runtime, and manage start/stop?
4. What does each of the 15 inline review comments on PR #44019 say (file, line, severity, topic)? Group them by topic.
5. How did the PR end (state, author action, human reviews), and what does its test file assert versus run?
6. Which parts of PR #44019 correspond to code that exists on `main` today, and which of its base-line references (e.g. `tunnel.ts:587`, `1360`, `2137`) no longer match the current file?
