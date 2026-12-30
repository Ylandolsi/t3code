# Turning telemetry off, locally and on the Windows SSH host

Written 2026-12-30 from the steps done on the devbox. Sources: `apps/server/src/telemetry/AnalyticsService.ts:117-118`, `scripts/dev-runner.ts:358-362`, `packages/shared/src/otelEnvironment.ts`, `docs/user/telemetry.md`. Placeholders: `<vm-host>`, `<vm-user>`.

## What is on by default

- **A headless `t3 serve` reports usage events** to `https://ingest.t3.codes/v2/events` (Minimal tier: versions, OS, model names, token counts, hashed install ID; not prompts, paths or repo names). This is what runs on the SSH host.
- **The desktop app is off only when started through `dev-runner`.** `dev-runner` sets `T3CODE_TELEMETRY_ENABLED=false`. The installed Nightly build does not get that, so it defaults to Minimal. It also stays paused until a first-run prompt is answered.
- **Official release builds may send relay traces** (T3 Connect relay to Axiom). The endpoint is baked in at build time, so the hostname is not in the source.
- **Not telemetry, but outbound:** the model manifest fetch (`raw.githubusercontent.com`, off with `enableProviderUpdateChecks=false`) and the Nightly's GitHub update check (off with `T3CODE_DISABLE_AUTO_UPDATE`).

No other ingest host exists in the repo. `T3CODE_TELEMETRY_HOST` is the only override, and it was empty on both machines.

## Layers

| Layer                    | Where     | What it does                                | Applies to                                  |
| ------------------------ | --------- | ------------------------------------------- | ------------------------------------------- |
| Environment variables    | PC and VM | Ask the process not to send                 | New processes only                          |
| Hosts-file block         | PC and VM | `ingest.t3.codes` resolves to `0.0.0.0`     | Any program, that one name only             |
| Launcher command         | VM server | Sets the two variables in the start command | Servers this launcher starts (decision R16) |
| Firewall rule (optional) | VM        | Blocks the binary's outbound traffic        | Any host, no list needed                    |

## Steps on your PC (PowerShell)

```powershell
setx /M T3CODE_TELEMETRY_ENABLED false     # run as administrator for /M
setx /M T3CODE_OTEL_SDK_DISABLED true
setx /M DO_NOT_TRACK 1
Add-Content C:\Windows\System32\drivers\etc\hosts "0.0.0.0 ingest.t3.codes"   # administrator
ipconfig /flushdns
```

Then quit T3 Code completely, including the tray icon, and reopen it. A running process keeps the environment it started with, and `export` in a bash shell does not reach an app started from the Start menu. Check **Settings → Telemetry** shows Off.

## Steps on the VM (administrator PowerShell)

```powershell
setx /M T3CODE_TELEMETRY_ENABLED false
setx /M T3CODE_OTEL_SDK_DISABLED true
setx /M DO_NOT_TRACK 1
Add-Content C:\Windows\System32\drivers\etc\hosts "0.0.0.0 ingest.t3.codes"
ipconfig /flushdns
```

Then restart the server from T3: disconnect the environment, then reconnect it. Disconnect stops the server and keeps the installed runtime, the log and the server data. The first connect after the launcher change starts a server with the variables in its own command (R16).

Optional hard block. The rule is tied to one runtime version path, so a new version needs a new rule:

```powershell
New-NetFirewallRule -DisplayName "T3 server no outbound" -Direction Outbound -Program "$env:USERPROFILE\.t3\runtime\versions\0.1.18\t3.exe" -Action Block -Profile Any
# undo: Remove-NetFirewallRule -DisplayName "T3 server no outbound"
```

It blocks `t3.exe`'s own outbound traffic (telemetry, model manifest, update checks) and not loopback, so the SSH tunnel keeps working. Agent CLIs run as separate processes and keep their own network access.

## How to check it

**PC**

```powershell
foreach($n in 'T3CODE_TELEMETRY_ENABLED','T3CODE_OTEL_SDK_DISABLED','DO_NOT_TRACK','T3CODE_TELEMETRY_HOST'){ "{0}: user={1} machine={2}" -f $n,[Environment]::GetEnvironmentVariable($n,'User'),[Environment]::GetEnvironmentVariable($n,'Machine') }
Resolve-DnsName ingest.t3.codes -Type A        # expect 0.0.0.0
```

**VM: the server was started with the variables.** A new PID and start time after the reconnect, and both variables inside the `cmd.exe` wrapper:

```powershell
Get-Process t3 | Select-Object Id,StartTime
(Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object CommandLine -match 'serve --host').CommandLine
```

The command line should contain `set T3CODE_TELEMETRY_ENABLED=false&& set T3CODE_OTEL_SDK_DISABLED=true&&` before `t3.exe`. The old server's command line had only `set T3CODE_NO_BROWSER=1`.

**VM: it only talks on loopback.** Expect `Listen` on `127.0.0.1:3773` and loopback connections from the tunnel:

```powershell
Get-NetTCPConnection -OwningProcess (Get-Process t3).Id | Select-Object State,LocalAddress,LocalPort,RemoteAddress,RemotePort
```

**VM: watch for 5 minutes while you use the environment.** An empty result means no external connection in that window. A public address is worth a reverse lookup:

```powershell
$id=(Get-Process t3).Id; $seen=@{}; 1..150 | ForEach-Object { Get-NetTCPConnection -OwningProcess $id -ErrorAction SilentlyContinue | Where-Object { $_.RemoteAddress -notin '127.0.0.1','0.0.0.0','::1' } | ForEach-Object { $seen["$($_.RemoteAddress):$($_.RemotePort)"]=$true }; Start-Sleep -Seconds 2 }; $seen.Keys
```

## What this does not prove

- A connection snapshot is one moment. Telemetry goes out in short batches, so a quiet snapshot proves little. The 5-minute watch is better, and the firewall rule is the only option that does not depend on a hostname or a variable.
- The process environment of a running server cannot be read from PowerShell. The check above shows the command that started it, not that the process kept the variables.
- The hosts block covers one name. Relay and update hosts are different names, and some are unknown.
- Linux and macOS SSH hosts are not covered by the launcher change.

## The hardcoded launcher setting

`Start-T3Server` in `packages/ssh/src/windowsRemote.ts` sets both variables for every Windows SSH server (commit `221a2a4920`). It is a fork policy, recorded as decision R16 in [decisions.md](decisions.md). It must be replaced by forwarding the desktop's own values, or dropped, before any upstream PR.
