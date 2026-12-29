---
type: design-discussion
repos:
  - identifier: pingdotgg/t3code (fork Ylandolsi/t3code)
    sha: 85a41121fd0c3b5b970e7aae2846a20ec96409e6
---

# Design Discussion: Windows hosts for SSH environments

## Summary of the Request

From T3 Code desktop, add a Windows 11 machine reached over OpenSSH as an SSH environment, run threads on it, and disconnect and reconnect it, just as with a Linux host. Linux and macOS hosts behave exactly as they do today.

## Current State

Adding a Windows host fails at once. With PowerShell or `cmd.exe` as the host's SSH shell, the user sees `'sh' is not recognized`. With Git for Windows on `PATH`, the user sees `Remote host MINGW64_NT-… has no t3 release archive`. The docs say the host must be Linux or Apple Silicon macOS. Every step T3 runs on the host is a POSIX `sh` script, so nothing works without `sh`.

```text
desktop ──ssh──► host default shell ──► sh -c '…'   ✗ on PowerShell / cmd
```

## Desired End State

The user adds the devbox the same way as any other host. On the first connect, T3 installs its runtime there and starts a server that keeps running after the SSH command ends. Threads run on the devbox. Disconnecting stops only the server T3 started. Reconnecting reuses it, or starts a fresh one.

## Scope

- **In:** Windows 10 1803+ and 11 hosts with Win32-OpenSSH, with PowerShell or `cmd.exe` as the default shell. Install, launch, pairing, stop, log tail, the 2FA keepalive path, and docs.
- **Out:** changes to the Linux and macOS behaviour; Git Bash, MSYS or Cygwin as the default shell (these get a clear error only); installing T3 as a Windows service; older Windows; the separate SSH device-host feature.
- **Surfaces:** SSH environments exist only in desktop. Web shows the errors desktop returns, and both mobile apps already say SSH environments are desktop-only, so no change there. The wire format doesn't change. Error text comes from `packages/ssh`, in English, like today's SSH errors.

## Design

### D1. A Windows host is added exactly like a Linux host

The add-host flow, settings and buttons stay the same, and the user picks no host type. T3 finds out what the host is the first time it connects. The first connect to a Windows host costs one extra short SSH call (D4).

<details>
<summary>Alternatives and motivation (1)</summary>

#### A "Windows host" toggle in the add-host form

The user would pick the host type, which saves the extra call. But it adds UI on desktop and web plus copy in every language, and a wrong pick breaks the connection in a confusing way. Detection costs one round trip, once per app session.

</details>

### D2. A host whose default shell is Git Bash, MSYS or Cygwin gets an error that names the fix

Instead of "has no t3 release archive", the user reads: _"This Windows host's SSH default shell is a POSIX emulation (MINGW64_NT-…). T3 supports PowerShell or cmd.exe as the OpenSSH default shell."_ This error links to the docs.

<details>
<summary>Alternatives and motivation (1)</summary>

#### Install the Windows runtime through the POSIX script (what #44019 did)

This needs `cygpath` path conversion, `System32/tar.exe` behind an emulated `sh`, and a third lifecycle (POSIX scripts driving Windows processes). The bot review on #44019 already found a Cygwin path bug there. The user doesn't need it, and the request leaves it out.

</details>

### D3. Disconnecting stops only the server T3 started, and checks it is the same process

Before T3 stops anything, three checks must pass: the PID is alive, its executable is the T3 runtime, and its command line is `serve --host 127.0.0.1 --port <recorded port>`. The process's creation time must also match the time recorded at launch. If any check fails, T3 stops nothing and just removes its record. Stopping ends the server and the agent processes it started.

<details>
<summary>Alternatives and motivation (1)</summary>

#### Trust the recorded PID (what #44019 did, `Stop-Process -Force`)

Windows reuses PIDs quickly. After a reboot, or once the server has died, the recorded PID can belong to any other program on the user's work machine. The bot review on #44019 marked this Major.

</details>

### D4. T3 tries the POSIX launch first, and checks the host's OS only when it fails

```text
launch(target)
  kind = cache[target] ?? "posix"
  try   run launch for kind
  catch e: SshCommandError, e.exitCode != 255   (remote ran, connection fine)
    if kind == "posix" and probe(target) == "windows"
      cache[target] = "windows"; run launch for windows
    else if kind == "windows"
      cache.delete(target); retry once as posix
    else rethrow e
```

The probe runs `echo %OS% $env:OS`, which already works in `SshDeviceHost.ts`. `cmd` prints `Windows_NT $env:OS`, PowerShell prints `%OS% Windows_NT`, and `sh` prints `%OS% :OS`. The check matches `Windows_NT`, so it doesn't depend on the host's language. Exit code 255 means ssh itself failed (network, auth), so no probe runs then. On Linux and macOS a successful launch is byte-for-byte the same as today. A failed launch costs one extra short call before the original error is shown again.

The cache lives in the manager's memory, keyed like its existing per-target maps (`tunnels`, `preferredPorts`). If a cached Windows host starts failing, T3 drops the cache and retries once as POSIX (Phase 2). This covers the bot's "revalidate the cached kind" finding.

<details>
<summary>Alternatives and motivation (2)</summary>

#### Match the shell's "not recognized" error text (what #44019 did)

The wording changes with the host's language. #44019 matched English and Chinese, and the review found German missing. A work devbox can run any language.

#### Probe every host before the first launch

This is simpler, but every Linux connect gets an extra SSH call, which breaks "Linux unchanged".

</details>

### D5. Every Windows step runs through `powershell.exe -EncodedCommand`, with the script sent on stdin

```text
ssh … -- powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass
         -EncodedCommand <base64 UTF-16LE of: & ([scriptblock]::Create([Console]::In.ReadToEnd()))>
stdin:   the step's script (UTF-8)
stdout:  one JSON line          stderr: diagnostics
```

`powershell.exe` (5.1) ships with every supported Windows version and runs the same way whether the default shell is `cmd` or PowerShell. The command line stays short and has no quotes to escape. The script travels on stdin, as today's POSIX scripts do, which also avoids `cmd`'s 8191-character limit. Every script starts by setting `$ProgressPreference = 'SilentlyContinue'` and `$ErrorActionPreference = 'Stop'`, so no progress records reach stderr. It ends with an explicit `exit <code>`, and it checks `$LASTEXITCODE` after each native call. Values go into the scripts as single-quoted PowerShell literals. That quoting doubles every apostrophe, including the typographic ones the bot flagged.

<details>
<summary>Alternatives and motivation (1)</summary>

#### Require PowerShell 7 (`pwsh`)

PowerShell 7 is cleaner, but it isn't installed by default, and a work devbox may not allow installing it. The scripts stay compatible with 5.1. PowerShell 7 also runs them, which lets the tests run on both.

</details>

### D6. The Windows runtime installs from the same release, with the same checks and layout

The host downloads `t3-<v>-win32-<x64|arm64>.zip` and `SHA256SUMS` from the release base the POSIX runner already uses. It checks the SHA-256, then extracts with `%SystemRoot%\System32\tar.exe -xf … --strip-components=1`, which is what `pinnedRuntime.ts` does on Windows. It runs `t3.exe --version` and then marks the install complete. Downloads use `System32\curl.exe`. Everything lands in `%USERPROFILE%\.t3\runtime\versions\<v>\`, with `.install-complete`, as on POSIX. A `t3` on `PATH` that prints exactly `t3 v<v>` is used instead, as on POSIX.

### D7. The server starts outside the SSH session, so it outlives the command that launched it

Win32-OpenSSH puts every session's processes in a job object that is killed when the session ends. Its maintainers call this "by design" ([Win32-OpenSSH#1195](https://github.com/PowerShell/Win32-OpenSSH/issues/1195)). The launch command is its own short SSH session, so a server started with `Start-Process` can die when that command returns. Instead, T3 creates the process through `Invoke-CimMethod Win32_Process Create`. That process is created by the WMI service, outside the session's job.

```text
Win32_Process.Create(
  cmd.exe /d /c "set T3CODE_NO_BROWSER=1&& "<t3.exe>" serve --host 127.0.0.1 --port <p> --base-dir <home>\.t3 >>"<state>\server.log" 2>&1")
→ record: pid of t3.exe (child of that cmd), its CreationDate, port, "managed", launcher id
```

The server gets the user's registry environment, not the SSH session's. That is the same `PATH` the user's own terminals get, which is what provider CLIs need.

<details>
<summary>Alternatives and motivation (2)</summary>

#### `Start-Process -WindowStyle Hidden` (what #44019 did)

This is simpler and gives the PID directly. #44019's author reports it worked end to end, but the session job kills it on hosts where that applies. If the first try shows CIM is blocked by policy on the devbox, this is the fallback, and the try tells us.

#### A scheduled task

A scheduled task survives anything, but it needs task-scheduler rights and leaves a registration to clean up. That is close to the "Windows service" option the request leaves out.

</details>

### D8. Locks are exclusive file handles that Windows releases when the holder dies

```text
open <state>\.launch.lock  OpenOrCreate, ReadWrite, FileShare.None   (retry 1 s, up to the POSIX wait)
… launch …
dispose
```

A crashed launch frees its lock as soon as its process ends, so there is no stale-lock reclaim and none of the race the bot flagged on #44019. The install lock works the same way. The launch keeps the handle until the script exits, and stop takes the same lock.

### D9. Helpers already in `t3.exe` do the heavy work, and the scripts stay small

The scripts call `t3.exe __ssh-helper pick-port`, `wait-ready`, `runtime-port` and `keep-server`. They already exist, contain no POSIX code, and ship in the same `t3.exe`. If `runtime-port` names a live server in `~/.t3/userdata` that T3 didn't record (for example, the T3 desktop app running on the devbox itself), T3 adopts it as `external` and never stops it. This keeps two servers off one database, as the POSIX path does. `owner-elsewhere` reads `/proc` and always says "no" on Windows, so the Windows scripts don't use it.

### D10. The Windows code lives in one new module, and `tunnel.ts` only picks the kind

```text
packages/ssh/src/
  windowsRemote.ts          new: psQuote, encoded-command args, probe, the PowerShell scripts
                            (runner+install, launch, pairing, stop, log tail), mux hold command
  windowsRemote.test.ts     new
  tunnel.ts                 launch / pairing / stop / log tail / mux hold:
                            if kind == "windows" use windowsRemote, else the existing code unchanged
                            manager: per-target host-kind map (D4)
```

The POSIX scripts and their argv stay exactly as they are. The JSON each Windows step prints is the same as its POSIX twin's (`{"remotePort","remoteHost"?,"serverKind"}`, `{credential}`, `{"stopped"}`). That way, everything above `tunnel.ts` stays the same.

### D11. Tests run the real PowerShell scripts on Windows, and the pure parts everywhere

- **Everywhere (Linux CI):** quoting, encoding, probe parsing, host-kind fallback and cache, with the stub spawner `tunnel.test.ts` already uses.
- **On Windows (skipped elsewhere, like the POSIX shell tests on win32):** each generated script runs for real under `powershell.exe`, and under `pwsh` when present, against a temp `USERPROFILE` and a fake `t3.exe`. The tests cover the install with a local fake release (checksum ok and bad), the launch lock, adopt, reuse and replace, and a stop that refuses a reused PID. This mirrors `launcherTestHarness.ts`, which runs the POSIX scripts under real `sh` with fakes. The bot's "token checks instead of behaviour" finding on #44019's tests is what this avoids.

No test here can show that the server outlives a real SSH session (D7), so the first try on the devbox proves that.

## Patterns to Follow

- **Scripts as templates with placeholders:** `applyScriptPlaceholders` (`tunnel.ts:281-291`) with `@@TOKEN@@`. The Windows scripts use the same helper, and every value goes through `psQuote`, as POSIX values go through `shellSingleQuote` (`command.ts:179-181`).
- **One JSON line on stdout:** the parsers tolerate login noise before the JSON (`tunnel.ts:228-246`), and Windows reuses them.
- **Behavioural script tests:** `launcherTestHarness.ts:69-324` runs captured scripts under real `/bin/sh` with fake tools. The Windows harness does the same under `powershell.exe`.
- **Release helpers:** `cliArchiveFileName`, `cliArchiveTarCommand` and `parseChecksums` in `packages/shared/src/cliRelease.ts`. The Windows runner builds its archive name with them in TypeScript, so the shell code doesn't copy the names.
- **Prior art:** PR #44019 by `ump45nose` (`windowsRemote.ts`, the stdin scriptblock and the encoded-command args). Code reused from it is credited in commits.
