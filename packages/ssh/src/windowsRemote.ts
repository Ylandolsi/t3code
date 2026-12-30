import { cliArchiveFileName } from "@t3tools/shared/cliRelease";

// Windows hosts run PowerShell scripts that mirror the POSIX ones in tunnel.ts. Prior art:
// pingdotgg/t3code#44019 by ump45nose (stdin script block, encoded-command args, win32 zip install).

export type RemoteHostKind = "posix" | "windows";

/** One element, so cmd, PowerShell and sh each expand only their own variable: `Windows_NT $env:OS`, `%OS% Windows_NT`, `%OS% :OS`. */
export const WINDOWS_PROBE_COMMAND: ReadonlyArray<string> = ["echo %OS% $env:OS"];

export function parseHostKindProbe(stdout: string): RemoteHostKind {
  return /(?:^|\s)Windows_NT(?:\s|$)/u.test(stdout) ? "windows" : "posix";
}

/** PowerShell also ends a single-quoted string at ‘ ’ ‚ ‛, so those double like `'`. */
export function psQuote(value: string): string {
  return `'${value.replace(/['\u2018\u2019\u201A\u201B]/gu, "$&$&")}'`;
}

// Win32-OpenSSH may never forward stdin EOF, so the script is read as `<byte length>\n<script>`.
// Raw bytes keep UTF-8 intact; progress is silenced because -EncodedCommand reports it as CLIXML.
// PSModulePath is reset: a PowerShell 7 default shell hands this 5.1 modules it cannot load.
// The stderr markers show how far a launch got.
const STDIN_READER =
  "$env:PSModulePath=Join-Path $PSHOME 'Modules';$ProgressPreference='SilentlyContinue';$e=[Console]::Error;$e.WriteLine('t3 ssh: reading the launch script');" +
  "$s=[Console]::OpenStandardInput();$h=New-Object Text.StringBuilder;while(($b=$s.ReadByte()) -ge 0 -and $b -ne 10){[void]$h.Append([char]$b)};$n=0;" +
  "if($b -ne 10 -or -not [int]::TryParse($h.ToString(),[ref]$n)){$e.WriteLine('t3 ssh: the launch script length header never arrived');exit 1};" +
  '$u=New-Object byte[] $n;$o=0;while($o -lt $n){$r=$s.Read($u,$o,$n-$o);if($r -le 0){$e.WriteLine("t3 ssh: the launch script ended at $o of $n bytes");exit 1};$o+=$r};' +
  '$e.WriteLine("t3 ssh: running the launch script ($n bytes)");' +
  "& ([scriptblock]::Create([Text.Encoding]::UTF8.GetString($u)))";

/** The stdin the reader above expects: the script's UTF-8 byte length, a newline, then the script. */
export function frameWindowsScript(script: string): string {
  return `${Buffer.byteLength(script, "utf8")}\n${script}`;
}

/** Runs the same under cmd.exe and PowerShell as the host's SSH default shell. The script goes on stdin. */
export function powerShellStdinArgs(): ReadonlyArray<string> {
  return [
    "powershell.exe",
    "-NoLogo",
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-EncodedCommand",
    Buffer.from(STDIN_READER, "utf16le").toString("base64"),
  ];
}

export interface WindowsRunnerOptions {
  /** Already validated as one exact SemVer; empty when the desktop has no release to install. */
  readonly archiveVersion: string;
  readonly releaseBaseUrl: string;
  /** The base URL without credentials, for messages. */
  readonly releaseBaseUrlShown: string;
}

export interface WindowsInstallLimits {
  readonly checksumsSeconds: number;
  readonly downloadSeconds: number;
  readonly lockWaitSeconds: number;
}

export interface WindowsLaunchScriptOptions {
  readonly stateKey: string;
  readonly launcherId: string | null;
  readonly runner: WindowsRunnerOptions;
  readonly install: WindowsInstallLimits;
  readonly defaultRemotePort: number;
  readonly remotePortScanWindow: number;
  readonly readyTimeoutMs: number;
  readonly reuseReadyTimeoutMs: number;
  readonly readyProbeTimeoutMs: number;
  readonly launchLockWaitSeconds: number;
  readonly runtimeRecordWaitSeconds: number;
}

const psNumber = (value: number) => String(Math.trunc(value));

// Every script ends in `exit`: the stdin wrapper has no other way to hand back a status.
// Errors print as plain text because -EncodedCommand otherwise reports them as CLIXML.
const SCRIPT_PRELUDE = `$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
$ExitCode = 0
$HomeDir = $env:USERPROFILE
if (-not $HomeDir) { $HomeDir = [Environment]::GetFolderPath('UserProfile') }
$T3Home = Join-Path $HomeDir '.t3'
function Read-Record([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return '' }
  $line = Get-Content -LiteralPath $Path -TotalCount 1
  if ($null -eq $line) { return '' }
  return ([string]$line).Trim()
}
function Write-Record([string]$Path, [string]$Value) {
  [IO.File]::WriteAllText($Path, $Value + [Environment]::NewLine)
}
function Write-Stage([string]$Value) {
  [Console]::Error.WriteLine("t3 ssh: $Value")
}
function Remove-Records([string[]]$Paths) {
  foreach ($path in $Paths) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
}
# A lock is an exclusive file handle, so Windows frees it when its holder dies.
function Enter-Lock([string]$Path, [int]$WaitSeconds, [string]$What) {
  $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Path)
  $deadline = [DateTime]::UtcNow.AddSeconds($WaitSeconds)
  while ($true) {
    try {
      return [IO.File]::Open($Path, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    } catch {
      $busy = ($_.Exception -is [IO.IOException]) -or ($_.Exception.InnerException -is [IO.IOException])
      if (-not $busy) { throw }
      if ([DateTime]::UtcNow -ge $deadline) { throw "Timed out waiting for $What." }
      Start-Sleep -Seconds 1
    }
  }
}
function Exit-Lock($Handle, [string]$Path) {
  $Handle.Dispose()
  Remove-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
}
# Native commands run with errors off so a stderr line cannot end the script; callers read the exit code.
function Invoke-Native([string]$File, [string[]]$Arguments) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $script:NativeOutput = @(& $File @Arguments 2>$null) } finally { $ErrorActionPreference = $previous }
  return $LASTEXITCODE
}
`;

function runnerFunctions(runner: WindowsRunnerOptions, install: WindowsInstallLimits): string {
  const archiveX64 = cliArchiveFileName(runner.archiveVersion, "win32-x64");
  const archiveArm64 = cliArchiveFileName(runner.archiveVersion, "win32-arm64");
  return `$ArchiveVersion = ${psQuote(runner.archiveVersion)}
$ArchiveX64 = ${psQuote(archiveX64)}
$ArchiveArm64 = ${psQuote(archiveArm64)}
$ReleaseBaseUrl = ${psQuote(runner.releaseBaseUrl)}
$ReleaseBaseUrlShown = ${psQuote(runner.releaseBaseUrlShown)}
$VersionsDir = Join-Path $T3Home 'runtime\\versions'
$RuntimeDir = Join-Path $VersionsDir $ArchiveVersion
function Test-RuntimeReady {
  return (Test-Path -LiteralPath (Join-Path $RuntimeDir 't3.exe')) -and ((Read-Record (Join-Path $RuntimeDir '.install-complete')) -eq $ArchiveVersion)
}
function Get-Download([string]$Url, [string]$OutFile, [int]$Seconds) {
  Write-Stage "downloading $(Split-Path -Leaf $Url)"
  $code = Invoke-Native (Join-Path $env:SystemRoot 'System32\\curl.exe') @('-fsSL', '--connect-timeout', '30', '--max-time', [string]$Seconds, $Url, '-o', $OutFile)
  if ($code -ne 0) {
    throw "Could not download t3 $ArchiveVersion from $ReleaseBaseUrlShown. If this host cannot reach it, install t3 $ArchiveVersion on it with https://t3.codes/install.ps1 (T3CODE_RELEASE_BASE_URL selects a mirror)."
  }
}
function Install-Runtime {
  $arch = $env:PROCESSOR_ARCHITEW6432
  if (-not $arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
  switch ($arch) {
    'AMD64' { $archive = $ArchiveX64 }
    'ARM64' { $archive = $ArchiveArm64 }
    default { throw "Remote host Windows $arch has no t3 release archive." }
  }
  $staging = Join-Path $VersionsDir ('.staging-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
  try {
    $null = New-Item -ItemType Directory -Force -Path $staging
    $sums = Join-Path $staging 'SHA256SUMS'
    $zip = Join-Path $staging $archive
    Get-Download "$ReleaseBaseUrl/v$ArchiveVersion/SHA256SUMS" $sums ${psNumber(install.checksumsSeconds)}
    Get-Download "$ReleaseBaseUrl/v$ArchiveVersion/$archive" $zip ${psNumber(install.downloadSeconds)}
    Write-Stage "verifying $archive"
    $expected = ''
    foreach ($line in (Get-Content -LiteralPath $sums)) {
      if ($line -match ('^([0-9a-fA-F]{64})\\s+\\*?' + [regex]::Escape($archive) + '$')) { $expected = $Matches[1].ToLowerInvariant(); break }
    }
    $actual = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($expected -eq '' -or $actual -ne $expected) { throw "Checksum mismatch for $archive." }
    # System32 bsdtar opens zip; the GNU tar that Git for Windows puts on PATH cannot.
    Write-Stage "extracting $archive"
    $code = Invoke-Native (Join-Path $env:SystemRoot 'System32\\tar.exe') @('-xf', $zip, '-C', $staging, '--strip-components=1')
    if ($code -ne 0) { throw "Could not unpack $archive." }
    Remove-Records @($sums, $zip)
    # Prove the binary runs here before marking it ready, or every later launch would use a broken install.
    Write-Stage "verifying the installed t3.exe"
    if ((Invoke-Native (Join-Path $staging 't3.exe') @('--version')) -ne 0) { throw "The t3 $ArchiveVersion executable does not run on this host." }
    Write-Record (Join-Path $staging '.install-complete') $ArchiveVersion
    if (Test-Path -LiteralPath $RuntimeDir) { Remove-Item -LiteralPath $RuntimeDir -Recurse -Force }
    Move-Item -LiteralPath $staging -Destination $RuntimeDir
  } finally {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }
  }
}
function Resolve-T3Exe {
  if ($ArchiveVersion -eq '') { throw 'A Windows host needs a released t3 version. The node-script dev runner cannot run there.' }
  Write-Stage "checking the T3 runtime"
  $onPath = Get-Command 't3.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($onPath -and ((Invoke-Native $onPath.Source @('--version')) -eq 0) -and (([string]($script:NativeOutput | Select-Object -First 1)).Trim() -eq "t3 v$ArchiveVersion")) {
    return $onPath.Source
  }
  if (-not (Test-RuntimeReady)) {
    $null = New-Item -ItemType Directory -Force -Path $VersionsDir
    $lockPath = Join-Path $VersionsDir ".$ArchiveVersion.install.lock"
    $lock = Enter-Lock $lockPath ${psNumber(install.lockWaitSeconds)} "the t3 $ArchiveVersion installation"
    try { if (-not (Test-RuntimeReady)) { Install-Runtime } } finally { Exit-Lock $lock $lockPath }
  }
  return (Join-Path $RuntimeDir 't3.exe')
}
`;
}

// A recorded PID only counts as our server while the process is still t3.exe serving the
// recorded port and was created when we recorded it; Windows reuses PIDs quickly.
const SERVER_FUNCTIONS = `function Get-OwnedServer([string]$PidText, [string]$Port, [string]$Started) {
  $id = 0
  if (-not [int]::TryParse($PidText, [ref]$id) -or $id -le 0 -or $Port -notmatch '^\\d+$' -or $Started -eq '') { return $null }
  $process = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $id" -OperationTimeoutSec 10 -ErrorAction SilentlyContinue
  if ($null -eq $process -or $process.Name -ne 't3.exe') { return $null }
  if ($process.CommandLine -notmatch ('\\sserve --host 127\\.0\\.0\\.1 --port ' + $Port + '(\\s|$)')) { return $null }
  if ([string]$process.CreationDate.ToUniversalTime().Ticks -ne $Started) { return $null }
  return $process
}
function Stop-OwnedServer([string]$PidText, [string]$Port, [string]$Started) {
  $server = Get-OwnedServer $PidText $Port $Started
  if ($null -eq $server) { return $true }
  $null = Invoke-Native (Join-Path $env:SystemRoot 'System32\\taskkill.exe') @('/PID', [string]$server.ProcessId, '/T', '/F')
  for ($i = 0; $i -lt 50; $i++) {
    if ($null -eq (Get-OwnedServer $PidText $Port $Started)) { return $true }
    Start-Sleep -Milliseconds 100
  }
  return $false
}
`;

function scriptBody(body: string): string {
  return `try {
${body}
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  $ExitCode = 1
}
exit $ExitCode
`;
}

export function buildWindowsLaunchScript(options: WindowsLaunchScriptOptions): string {
  return `${SCRIPT_PRELUDE}${runnerFunctions(options.runner, options.install)}${SERVER_FUNCTIONS}$StateKey = ${psQuote(options.stateKey)}
$LauncherId = ${psQuote(options.launcherId ?? "")}
$StateDir = Join-Path $T3Home ('ssh-launch\\' + $StateKey)
$LaunchLock = Join-Path $T3Home 'ssh-launch\\.launch.lock'
$RuntimeFile = Join-Path $T3Home 'userdata\\server-runtime.json'
$PortFile = Join-Path $StateDir 'port'
$PidFile = Join-Path $StateDir 'pid'
$ManagedFile = Join-Path $StateDir 'managed'
$LauncherFile = Join-Path $StateDir 'launcher'
$StartedFile = Join-Path $StateDir 'started'
$LogFile = Join-Path $StateDir 'server.log'
function Wait-Ready([string]$Port, [string]$ServerHost, [int]$TimeoutMs) {
  return (Invoke-Native $T3Exe @('__ssh-helper', 'wait-ready', $Port, [string]$TimeoutMs, '${psNumber(options.readyProbeTimeoutMs)}', $ServerHost))
}
# The live server that holds the default home, whoever started it: @{ Pid; Port; Host } or $null.
function Get-DefaultRuntime {
  if ((Invoke-Native $T3Exe @('__ssh-helper', 'runtime-port', $RuntimeFile)) -ne 0) { return $null }
  $parts = ([string]($script:NativeOutput | Select-Object -First 1)).Trim() -split '\\s+'
  if ($parts.Count -lt 3) { return $null }
  return @{ Pid = $parts[0]; Port = $parts[1]; Host = $parts[2] }
}
# WMI creates the server outside this SSH session. Win32-OpenSSH ends every process in the
# session's job when the session closes, which would end a server started from here.
function Start-T3Server([string]$Port) {
  Write-Stage "starting the remote T3 server"
  if (($T3Exe + $T3Home + $LogFile) -match '["%]') { throw 'T3 cannot start a server from a path that contains a " or % character.' }
  # Telemetry is forced off for every server this launcher starts (fork policy, decision R16).
  $command = 'cmd.exe /d /c "set T3CODE_NO_BROWSER=1&& set T3CODE_TELEMETRY_ENABLED=false&& set T3CODE_OTEL_SDK_DISABLED=true&& "' + $T3Exe + '" serve --host 127.0.0.1 --port ' + $Port + ' --base-dir "' + $T3Home + '" >>"' + $LogFile + '" 2>&1"'
  $created = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $command; CurrentDirectory = $T3Home } -OperationTimeoutSec 30
  if ($created.ReturnValue -ne 0) { throw "Windows would not start the T3 server (Win32_Process.Create returned $($created.ReturnValue))." }
  $deadline = [DateTime]::UtcNow.AddSeconds(10)
  while ([DateTime]::UtcNow -lt $deadline) {
    $server = Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId = $($created.ProcessId) AND Name = 't3.exe'" -OperationTimeoutSec 10 | Select-Object -First 1
    if ($server) { return $server }
    if ($null -eq (Get-Process -Id $created.ProcessId -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 100
  }
  return $null
}
function Get-LogTail {
  if (-not (Test-Path -LiteralPath $LogFile)) { return '' }
  return ((Get-Content -LiteralPath $LogFile -Tail 40) -join [Environment]::NewLine)
}
${scriptBody(`  $null = New-Item -ItemType Directory -Force -Path $StateDir
  $T3Exe = Resolve-T3Exe
  $launchLock = Enter-Lock $LaunchLock ${psNumber(options.launchLockWaitSeconds)} 'another T3 launch'
  try {
    $recPid = Read-Record $PidFile
    $recPort = Read-Record $PortFile
    $recManaged = Read-Record $ManagedFile
    $recStarted = Read-Record $StartedFile
    $recLauncher = Read-Record $LauncherFile
    # Desktops with the same connection details share this record. A server another desktop
    # launched is only borrowed, and that desktop's ID stays on record.
    $foreign = ($LauncherId -ne '' -and $recLauncher -ne '' -and $recLauncher -ne $LauncherId)
    if ($LauncherId -ne '' -and -not $foreign) { Write-Record $LauncherFile $LauncherId }
    $serverHost = '127.0.0.1'
    $adopted = $false
    $runtime = Get-DefaultRuntime
    if ($runtime) {
      if ($recManaged -eq 'managed' -and $runtime.Pid -eq $recPid) {
        $recPort = $runtime.Port
        Write-Record $PortFile $recPort
      } elseif ((Wait-Ready $runtime.Port $runtime.Host ${psNumber(options.reuseReadyTimeoutMs)}) -eq 0) {
        # Only one server owns the home, so a live one this launcher did not record is adopted and never stopped.
        if ($recManaged -eq 'managed' -and -not (Stop-OwnedServer $recPid $recPort $recStarted)) { throw "The previous remote T3 server (PID $recPid) is still shutting down. Retry once it has exited." }
        Remove-Records @($PidFile, $StartedFile)
        $recPid = ''
        $recPort = $runtime.Port
        $recManaged = 'external'
        $serverHost = $runtime.Host
        $adopted = $true
        Write-Record $PortFile $recPort
        Write-Record $ManagedFile 'external'
      }
    }
    if ($recManaged -eq 'external' -and -not $adopted) {
      Remove-Records @($PidFile, $PortFile, $ManagedFile, $StartedFile)
      $recPid = ''; $recPort = ''; $recManaged = ''
    } elseif ($recManaged -ne 'external' -and $recPort -ne '' -and $null -ne (Get-OwnedServer $recPid $recPort $recStarted)) {
      if ((Wait-Ready $recPort $serverHost ${psNumber(options.readyTimeoutMs)}) -ne 0) { throw 'Remote T3 server is still running but did not become ready. Retry the connection; the server was left running.' }
      if ($foreign) { $recManaged = 'external' }
    } elseif (-not $adopted) {
      Remove-Records @($PidFile, $PortFile, $ManagedFile, $StartedFile)
      $recPid = ''; $recPort = ''; $recManaged = ''
    }
    if ($recPort -eq '') {
      if ((Invoke-Native $T3Exe @('__ssh-helper', 'pick-port', $PortFile, '${psNumber(options.defaultRemotePort)}', '${psNumber(options.remotePortScanWindow)}')) -ne 0 -or -not $script:NativeOutput) {
        throw 'Failed to find an available port on the remote host.'
      }
      $recPort = ([string]($script:NativeOutput | Select-Object -First 1)).Trim()
      # Start this launch's log empty. Unlink rather than truncate: a process from an earlier launch may still write to the old one.
      Remove-Item -LiteralPath $LogFile -Force -ErrorAction SilentlyContinue
      $server = Start-T3Server $recPort
      if ($null -eq $server) { throw "Remote T3 server did not start on 127.0.0.1:$recPort. $(Get-LogTail)" }
      $recPid = [string]$server.ProcessId
      $recManaged = 'managed'
      $recStarted = [string]$server.CreationDate.ToUniversalTime().Ticks
      Write-Record $PidFile $recPid
      Write-Record $StartedFile $recStarted
      Write-Record $PortFile $recPort
      Write-Record $ManagedFile 'managed'
      if ($LauncherId -ne '') { Write-Record $LauncherFile $LauncherId } else { Remove-Records @($LauncherFile) }
      Write-Stage "waiting for the remote T3 server"
      if ((Wait-Ready $recPort $serverHost ${psNumber(options.readyTimeoutMs)}) -ne 0) {
        $tail = Get-LogTail
        $null = Stop-OwnedServer $recPid $recPort $recStarted
        Remove-Records @($PidFile, $PortFile, $ManagedFile, $StartedFile)
        throw "Remote T3 server did not become ready on 127.0.0.1:$recPort. $tail"
      }
      # Keep the lock until another alias's launch can find this server through the runtime record.
      $deadline = [DateTime]::UtcNow.AddSeconds(${psNumber(options.runtimeRecordWaitSeconds)})
      while ([DateTime]::UtcNow -lt $deadline) {
        $published = Get-DefaultRuntime
        if ($published -and $published.Pid -eq $recPid) { break }
        Start-Sleep -Milliseconds 100
      }
    }
    $hostField = ''
    if ($serverHost -eq '::1') { $hostField = '"remoteHost":"::1",' }
    $kind = $recManaged
    if ($kind -eq '') { $kind = 'managed' }
    [Console]::Out.WriteLine('{"remotePort":' + $recPort + ',' + $hostField + '"serverKind":"' + $kind + '"}')
  } finally {
    Exit-Lock $launchLock $LaunchLock
  }`)}`;
}

export function buildWindowsPairingScript(options: {
  readonly runner: WindowsRunnerOptions;
  readonly install: WindowsInstallLimits;
}): string {
  return `${SCRIPT_PRELUDE}${runnerFunctions(options.runner, options.install)}${scriptBody(`  $T3Exe = Resolve-T3Exe
  $lines = @(& $T3Exe 'auth' 'pairing' 'create' '--base-dir' $T3Home '--json')
  if ($LASTEXITCODE -ne 0) { throw "t3 auth pairing create exited with code $LASTEXITCODE." }
  foreach ($line in $lines) { [Console]::Out.WriteLine([string]$line) }`)}`;
}

export function buildWindowsLogTailScript(stateKey: string): string {
  return `${SCRIPT_PRELUDE}${scriptBody(`  $StateDir = Join-Path $T3Home ('ssh-launch\\' + ${psQuote(stateKey)})
  $LogFile = Join-Path $StateDir 'server.log'
  if (Test-Path -LiteralPath $LogFile) {
    foreach ($line in (Get-Content -LiteralPath $LogFile -Tail 80)) {
      [Console]::Out.WriteLine([string]$line)
    }
  }`)}`;
}

export function buildWindowsStopScript(options: {
  readonly stateKey: string;
  readonly launcherId: string | null;
  readonly lockWaitSeconds: number;
}): string {
  return `${SCRIPT_PRELUDE}${SERVER_FUNCTIONS}$StateDir = Join-Path $T3Home ('ssh-launch\\' + ${psQuote(options.stateKey)})
$LauncherId = ${psQuote(options.launcherId ?? "")}
$LaunchLock = Join-Path $T3Home 'ssh-launch\\.launch.lock'
${scriptBody(`  $lock = Enter-Lock $LaunchLock ${psNumber(options.lockWaitSeconds)} 'a T3 launch to finish'
  try {
    $recLauncher = Read-Record (Join-Path $StateDir 'launcher')
    # Another desktop with the same connection details launched this server.
    if ($LauncherId -ne '' -and $recLauncher -ne '' -and $recLauncher -ne $LauncherId) {
      [Console]::Out.WriteLine('{"stopped":false}')
    } else {
      $recPid = Read-Record (Join-Path $StateDir 'pid')
      $recPort = Read-Record (Join-Path $StateDir 'port')
      $recStarted = Read-Record (Join-Path $StateDir 'started')
      if ((Read-Record (Join-Path $StateDir 'managed')) -ne 'external' -and -not (Stop-OwnedServer $recPid $recPort $recStarted)) {
        throw "Remote T3 server with PID $recPid did not stop within 5 seconds. Its ownership files were kept."
      }
      Remove-Records @((Join-Path $StateDir 'pid'), (Join-Path $StateDir 'port'), (Join-Path $StateDir 'managed'), (Join-Path $StateDir 'started'))
      [Console]::Out.WriteLine('{"stopped":true}')
    }
  } finally {
    Exit-Lock $lock $LaunchLock
  }`)}`;
}
