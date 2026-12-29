---
type: structure-outline
repos:
  - identifier: pingdotgg/t3code (fork Ylandolsi/t3code)
    sha: 85a41121fd0c3b5b970e7aae2846a20ec96409e6
---

# Windows hosts for SSH environments: outline

The work adds one new module, `packages/ssh/src/windowsRemote.ts`. Its PowerShell scripts mirror the POSIX ones step for step, and `tunnel.ts` picks between the two per target ([design](04-design-discussion-windows-ssh-host.md) D4, D10). Phase 1 delivers the whole main path, with a safe stop. Later phases add robustness and the error path.

## Desired End State

A Windows devbox works as a managed SSH environment from T3 Code desktop: connect, run threads, disconnect, and reconnect. Linux and macOS hosts run exactly the same commands as today.

## Use Cases

| #   | A person can…                                                                                                        | Phases | Try it after |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------ | ------------ |
| U1  | add a Windows host (default shell PowerShell or cmd) → first connect installs T3 there → environment shows connected | 1      | 1            |
| U2  | start a thread on that host → the agent runs a command there                                                         | 1      | 1            |
| U3  | disconnect → the T3 server on the host stops; reconnect → it starts again or is reused                               | 1, 2   | 1 (basic), 2 |
| U4  | connect a host that needs a password or 2FA → the tunnel stays up                                                    | 2      | 2            |
| U5  | point T3 at a host whose default shell is Git Bash / MSYS / Cygwin → a clear error naming the fix                    | 3      | 3            |

## Implementation Overview

- [ ] Phase 1: a Windows host connects, runs a thread, and disconnects safely (**demo**)
- [ ] Phase 2: reconnects, upgrades and 2FA hosts work on Windows
- [ ] Phase 3: unsupported shells get a clear error, and the docs say Windows works

## Phase 1: a Windows host connects, runs a thread, and disconnects safely

Tackles: U1, U2, U3 in part. Lane: **full**, because it installs and starts processes on the user's work machine, and a wrong stop could kill someone else's process.

This is the thinnest slice the user can try. Stop comes in now, not later: without it, disconnect would leave the server running, and a stop that trusted the PID would be unsafe (D3).

### Change Outline

```text
packages/ssh/src/windowsRemote.ts (new)
  psQuote(value)                         single-quoted literal, doubles ' and the typographic quotes
  powerShellStdinArgs()                  ["powershell.exe","-NoLogo","-NoProfile","-NonInteractive",
                                          "-ExecutionPolicy","Bypass","-EncodedCommand",<b64 UTF-16LE>]   (D5)
  WINDOWS_PROBE_ARGS / parseProbe(out)   "echo %OS% $env:OS" → "windows" | "other"                         (D4)
  buildWindowsLaunchScript(opts)         lock → resolve/install runtime → adopt | reuse | start → wait-ready
                                         → print {"remotePort","remoteHost"?,"serverKind"}                 (D6–D9)
  buildWindowsPairingScript(opts)        runtime → t3.exe auth pairing create --base-dir … --json
  buildWindowsStopScript(opts)           lock → launcher-id check → identity check (exe, args, CreationDate)
                                         → kill the tree (taskkill /T /F) → wait for exit → remove record → {"stopped"}   (D3)

packages/ssh/src/tunnel.ts
  launchOrReuseRemoteServer / issueRemotePairingToken / stopRemoteServer
    + hostKind param; "windows" → windowsRemote args + script; "posix" → today's code unchanged
  makeSshEnvironmentManager
    + hostKinds: Map<targetKey, "windows">   next to tunnels / preferredPorts (tunnel.ts:2087-2092)
    + launch fallback (D4): on SshCommandError with exitCode !== 255 → probe → retry as windows
      (re-checking a cached windows host that starts failing waits for Phase 2)
```

The remote state layout matches POSIX, under `%USERPROFILE%\.t3\`: `ssh-launch\<key>\{port,pid,managed,launcher,started,server.log}` plus `runtime\versions\<v>\`. The archive name comes from `cliArchiveFileName` in TypeScript (D11, Patterns).

**Tests**

- `windowsRemote.test.ts`, all platforms:
  - `psQuote` round trips (apostrophes, typographic quotes, spaces).
  - The encoded command decodes back to the stdin reader.
  - `parseProbe` gives the right answer for the cmd, PowerShell and sh outputs.
- `tunnel.test.ts`, all platforms, stub spawner:
  - A POSIX launch that succeeds runs no probe, and its argv is byte-identical to today's.
  - Exit 1 plus a Windows probe answer leads to a Windows launch, then the cache. A second ensure sends no probe.
  - Exit 255 means no probe, and the original error comes back.
- `windowsRemote.test.ts`, win32 only (skipped elsewhere), real `powershell.exe` and `pwsh` when present, temp `USERPROFILE`, fake `t3.exe` built from a small Node or `.cmd` stub, fake release in a local directory:
  - Install: a good checksum gives `.install-complete`. A bad checksum gives a non-zero exit and leaves nothing in `versions\`.
  - Launch: start writes the record, and a second launch reuses it. A live unrecorded `runtime-port` answer is adopted as `external`.
  - Concurrent launches: the second waits for the lock.
  - Stop:
    - stops the recorded server and its child process;
    - refuses, stopping nothing, when the PID's executable, arguments or creation time differ;
    - refuses when the launcher id differs;
    - leaves an `external` server untouched.

### Validation

#### Automated Verification

- [ ] `vp test run packages/ssh/src/windowsRemote.test.ts packages/ssh/src/tunnel.test.ts`: all pass on this Windows PC. The win32-only cases run and are not skipped.
- [ ] `vp run check packages/ssh`: clean.
- [ ] `vp run check:changed`: clean, before the commit.

#### Manual Verification

- [ ] `live` **First try** (the user, about 10 minutes). Run the try build of desktop on this PC (see Open Questions O1). Then:
  - Add the devbox, with its current default shell. Check: the environment connects, and the first connect installs the runtime.
  - Wait a minute. Check: it stays connected after the launch command has returned. This proves the server outlives the SSH session (D7).
  - Start a thread, and ask it to run `whoami` and `Get-Location`.
  - Disconnect. Check: on the devbox, `Get-Process t3` shows no server.

**Demo stop.** After the try:

- **Waits for your answer:** Phase 2. If CIM launch is blocked on the devbox, D7 switches to `Start-Process` first.
- **Goes on meanwhile:** Phase 3. Its error text and docs don't depend on the try.

## After the Try

- **Phase 2: reconnects, upgrades and 2FA hosts work on Windows** (U3, U4). This phase covers:
  - replacing the server when the runner version changes (`keep-server`), and the bot's "replace when the runner changes" finding;
  - waiting out a launch that is still shutting down;
  - re-checking a cached Windows host that starts failing: drop the cache and retry once as POSIX (D4);
  - the log tail on readiness failure, so a failed start shows its last 80 log lines;
  - the multiplexed hold command for password and 2FA hosts;
  - a second try covering disconnect, reconnect, close and reopen of the desktop app, and a 2FA host if the devbox needs one.

  Lane: full.

- **Phase 3: unsupported shells get a clear error, and the docs say Windows works** (U5). This phase covers:
  - the MINGW, MSYS and CYGWIN case in the POSIX runner prints the D2 message;
  - `docs/user/remote-access.md` names Windows hosts, the default-shell requirement and the PowerShell 5.1 or 7 note.

  Lane: light.

## Shipping

Each phase is one commit series on this branch now, and can become one PR later, stacked P1 → P2 → P3 and each under about 600 production lines (`shipping.md`). If P1 passes 600, its lead splits it by behaviour into 1.1 (connect, install, thread) and 1.2 (safe stop), each runnable with its tests. Opening any PR waits for a maintainer request (R9).

## Open Questions

- **O1. How the try build gets a Windows runtime.** The desktop pins the remote runtime to its own version (`DesktopSshEnvironment.ts:86-102`), and dev builds may use the Node-script runner, which a Windows host can't run (`tunnel.ts:848-857`). **Recommended:** the Phase 1 lead finds how the dev desktop chooses the runner and the version. The try then uses archive mode, pinned to the newest published release that has a `win32-x64` zip, without changing release code. The lead then puts one exact command under "You do". The other option is building a packaged desktop (`vp run dist:desktop:win`). That is slower, and it isn't needed when the published `t3.exe` already has every helper D9 uses.
- **O2. CIM launch could be blocked on a locked-down work devbox (D7).** **Recommended:** keep CIM as the only launch path in Phase 1. If the try shows it is blocked, Phase 2 adds `Start-Process` as the fallback, and the try shows whether that survives.
