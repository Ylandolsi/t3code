// oxlint-disable effecttsgo/node-builtin-import -- Runs the generated Windows scripts under real PowerShell with a fake t3.exe and a local release.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";

import {
  buildWindowsLaunchScript,
  buildWindowsPairingScript,
  buildWindowsStopScript,
  frameWindowsScript,
  powerShellStdinArgs,
  type WindowsLaunchScriptOptions,
} from "./windowsRemote.ts";

export const onWindows = HostProcess.Platform.defaultValue() === "win32";
export const FAKE_VERSION = "9.9.9";
const STATE_KEY = "0123456789abcdef";

const FAKE_T3_SOURCE = String.raw`
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using System.Threading;

// A stand-in for t3.exe: answers --version, the __ssh-helper commands the scripts call, serve and pairing.
class FakeT3 {
  static string Arg(string[] a, string name) {
    int i = Array.IndexOf(a, name);
    return i >= 0 && i + 1 < a.Length ? a[i + 1] : "";
  }
  static void Log(string dir, string line) {
    Directory.CreateDirectory(dir);
    File.AppendAllText(Path.Combine(dir, "fake-calls.log"), line + "\n");
  }
  static string HomeDir() {
    return Path.Combine(Environment.GetEnvironmentVariable("USERPROFILE") ?? "", ".t3");
  }
  static int Main(string[] a) {
    if (a.Length == 1 && a[0] == "--version") {
      Log(HomeDir(), "version");
      string exeDir = Path.GetDirectoryName(System.Reflection.Assembly.GetExecutingAssembly().Location);
      string versionFile = Path.Combine(exeDir, "version.txt");
      Console.WriteLine("t3 v" + (File.Exists(versionFile) ? File.ReadAllText(versionFile).Trim() : "0.0.0"));
      return 0;
    }
    if (a.Length >= 2 && a[0] == "__ssh-helper") {
      Log(HomeDir(), a[1]);
      if (a[1] == "pick-port") {
        int port = int.Parse(a[3]);
        while (true) {
          try { var l = new TcpListener(IPAddress.Loopback, port); l.Start(); l.Stop(); Console.Write(port); return 0; }
          catch (SocketException) { port++; }
        }
      }
      if (a[1] == "wait-ready") {
        int port = int.Parse(a[2]);
        DateTime deadline = DateTime.UtcNow.AddMilliseconds(int.Parse(a[3]));
        while (DateTime.UtcNow < deadline) {
          try { using (var c = new TcpClient()) { c.Connect(IPAddress.Loopback, port); return 0; } }
          catch (SocketException) { Thread.Sleep(100); }
        }
        return 1;
      }
      if (a[1] == "runtime-port") {
        try {
          string json = File.ReadAllText(a[2]);
          int pid = int.Parse(Regex.Match(json, "\"pid\":(\\d+)").Groups[1].Value);
          int port = int.Parse(Regex.Match(json, "\"port\":(\\d+)").Groups[1].Value);
          Process.GetProcessById(pid);
          Console.Write(pid + " " + port + " 127.0.0.1");
          return 0;
        } catch (Exception) { return 1; }
      }
      return 1;
    }
    if (a.Length >= 1 && a[0] == "serve") {
      string baseDir = Arg(a, "--base-dir");
      int port = int.Parse(Arg(a, "--port"));
      Log(baseDir, "serve " + port);
      string modeFile = Path.Combine(baseDir, "fake-mode");
      string mode = File.Exists(modeFile) ? File.ReadAllText(modeFile).Trim() : "";
      // A child process, so stopping the server has a process tree to end.
      var child = Process.Start(new ProcessStartInfo("ping.exe", "-n 600 127.0.0.1") { CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true });
      File.WriteAllText(Path.Combine(baseDir, "fake-child.pid"), child.Id.ToString());
      if (mode == "never-ready") { Thread.Sleep(Timeout.Infinite); }
      var listener = new TcpListener(IPAddress.Loopback, port);
      listener.Start();
      Directory.CreateDirectory(Path.Combine(baseDir, "userdata"));
      File.WriteAllText(Path.Combine(baseDir, "userdata", "server-runtime.json"),
        "{\"pid\":" + Process.GetCurrentProcess().Id + ",\"port\":" + port + ",\"origin\":\"http://127.0.0.1:" + port + "\"}");
      while (true) { listener.AcceptTcpClient().Close(); }
    }
    if (a.Length >= 3 && a[0] == "auth" && a[1] == "pairing" && a[2] == "create") {
      Log(Arg(a, "--base-dir"), "pairing");
      Console.WriteLine("{\"credential\":\"fake-pairing-credential\"}");
      return 0;
    }
    return 2;
  }
}
`;

const windowsRoot = process.env["SystemRoot"] ?? "C:\\Windows";

let cachedFakeExe: string | undefined;
const compileFakeT3 = () => {
  if (cachedFakeExe !== undefined && NodeFS.existsSync(cachedFakeExe)) return cachedFakeExe;
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fake-exe-"));
  const source = NodePath.join(dir, "fake.cs");
  const exe = NodePath.join(dir, "t3.exe");
  NodeFS.writeFileSync(source, FAKE_T3_SOURCE);
  const csc = NodePath.join(windowsRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  const built = NodeChildProcess.spawnSync(csc, ["/nologo", "/target:exe", `/out:${exe}`, source], {
    encoding: "utf8",
  });
  if (built.status !== 0) throw new Error(`csc failed: ${built.stdout}${built.stderr}`);
  cachedFakeExe = exe;
  return exe;
};

export interface FakeHost {
  readonly root: string;
  /** The USERPROFILE the scripts run with. */
  readonly home: string;
  readonly t3Home: string;
  /** file:// release base holding v<FAKE_VERSION>/ with the zip and SHA256SUMS. */
  readonly releaseBaseUrl: string;
  readonly releaseDir: string;
  readonly versionsDir: string;
  readonly stateDir: string;
  readonly callsLog: () => ReadonlyArray<string>;
  readonly cleanup: () => void;
}

/** A temp USERPROFILE and a local release whose t3.exe is the fake. */
export function makeFakeHost(): FakeHost {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-win-host-"));
  const home = NodePath.join(root, "home dir");
  const t3Home = NodePath.join(home, ".t3");
  NodeFS.mkdirSync(t3Home, { recursive: true });
  const releaseDir = NodePath.join(root, "release");
  const versionDir = NodePath.join(releaseDir, `v${FAKE_VERSION}`);
  NodeFS.mkdirSync(versionDir, { recursive: true });
  const fakeExe = compileFakeT3();
  const sums: string[] = [];
  for (const key of ["win32-x64", "win32-arm64"]) {
    const stem = `t3-${FAKE_VERSION}-${key}`;
    const stage = NodePath.join(root, "stage", stem);
    NodeFS.mkdirSync(stage, { recursive: true });
    NodeFS.copyFileSync(fakeExe, NodePath.join(stage, "t3.exe"));
    NodeFS.writeFileSync(NodePath.join(stage, "version.txt"), FAKE_VERSION);
    const zip = NodePath.join(versionDir, `${stem}.zip`);
    const packed = NodeChildProcess.spawnSync(
      NodePath.join(windowsRoot, "System32", "tar.exe"),
      ["-a", "-cf", zip, "-C", NodePath.join(root, "stage"), stem],
      { encoding: "utf8" },
    );
    if (packed.status !== 0) throw new Error(`tar failed: ${packed.stderr}`);
    const hash = NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(zip)).digest("hex");
    sums.push(`${hash}  ${stem}.zip`);
  }
  NodeFS.writeFileSync(NodePath.join(versionDir, "SHA256SUMS"), `${sums.join("\n")}\n`);
  const callsPath = NodePath.join(t3Home, "fake-calls.log");
  return {
    root,
    home,
    t3Home,
    releaseBaseUrl: `file:///${releaseDir.replaceAll("\\", "/")}`,
    releaseDir,
    versionsDir: NodePath.join(t3Home, "runtime", "versions"),
    stateDir: NodePath.join(t3Home, "ssh-launch", STATE_KEY),
    callsLog: () =>
      NodeFS.existsSync(callsPath)
        ? NodeFS.readFileSync(callsPath, "utf8").split("\n").filter(Boolean)
        : [],
    cleanup: () => NodeFS.rmSync(root, { recursive: true, force: true, maxRetries: 5 }),
  };
}

/** A folder with a fake t3.exe that prints `t3 v<FAKE_VERSION>`; put it on PATH through `runScript({ extraPath })`. */
export function installFakeOnPath(host: FakeHost): string {
  const dir = NodePath.join(host.root, "path-bin");
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.copyFileSync(compileFakeT3(), NodePath.join(dir, "t3.exe"));
  NodeFS.writeFileSync(NodePath.join(dir, "version.txt"), FAKE_VERSION);
  return dir;
}

const launchOptions = (
  host: FakeHost,
  overrides: Partial<WindowsLaunchScriptOptions> = {},
): WindowsLaunchScriptOptions => ({
  stateKey: STATE_KEY,
  launcherId: "a".repeat(32),
  runner: {
    archiveVersion: FAKE_VERSION,
    releaseBaseUrl: host.releaseBaseUrl,
    releaseBaseUrlShown: host.releaseBaseUrl,
  },
  install: { checksumsSeconds: 20, downloadSeconds: 60, lockWaitSeconds: 20 },
  defaultRemotePort: NodeCrypto.randomInt(41000, 43000),
  remotePortScanWindow: 200,
  readyTimeoutMs: 8_000,
  reuseReadyTimeoutMs: 2_000,
  readyProbeTimeoutMs: 1_000,
  launchLockWaitSeconds: 30,
  runtimeRecordWaitSeconds: 5,
  ...overrides,
});

export const launchScript = (host: FakeHost, overrides?: Partial<WindowsLaunchScriptOptions>) =>
  buildWindowsLaunchScript(launchOptions(host, overrides));

export const pairingScript = (host: FakeHost) =>
  buildWindowsPairingScript({
    runner: launchOptions(host).runner,
    install: launchOptions(host).install,
  });

export const stopScript = (launcherId: string | null = "a".repeat(32)) =>
  buildWindowsStopScript({ stateKey: STATE_KEY, launcherId, lockWaitSeconds: 20 });

export interface ScriptResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs a generated script exactly as ssh would: the encoded stdin reader as argv, the script on stdin. */
export function runScript(input: {
  readonly shell: string;
  readonly host: FakeHost;
  readonly script: string;
  readonly extraPath?: string;
  readonly timeoutMs?: number;
}): Promise<ScriptResult> {
  const [, ...shellArgs] = powerShellStdinArgs();
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn(input.shell, shellArgs, {
      env: {
        ...process.env,
        USERPROFILE: input.host.home,
        ...(input.extraPath === undefined
          ? {}
          : { PATH: `${input.extraPath};${process.env["PATH"] ?? ""}` }),
      },
      // PowerShell writes its module cache relative to the working directory when USERPROFILE moves.
      cwd: input.host.root,
      windowsHide: true,
      timeout: input.timeoutMs ?? 120_000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += String(chunk)));
    child.stderr.on("data", (chunk) => (stderr += String(chunk)));
    child.on("close", (status) => {
      resolve({ status, stdout, stderr });
    });
    child.stdin.end(frameWindowsScript(input.script), "utf8");
  });
}

export const shellsOnThisPc = onWindows
  ? ["powershell.exe", "pwsh.exe"].filter(
      (shell) =>
        NodeChildProcess.spawnSync(shell, ["-NoProfile", "-Command", "exit 0"]).status === 0,
    )
  : [];

export const readState = (host: FakeHost, name: string) => {
  const file = NodePath.join(host.stateDir, name);
  return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").trim() : null;
};

export const processAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Ends the fake servers a test left running: only the pids it recorded, with their trees. */
export function killRecorded(host: FakeHost) {
  const pids = [
    readState(host, "pid"),
    NodeFS.existsSync(NodePath.join(host.t3Home, "fake-child.pid"))
      ? NodeFS.readFileSync(NodePath.join(host.t3Home, "fake-child.pid"), "utf8").trim()
      : null,
  ];
  for (const pid of pids) {
    if (pid === null || !/^\d+$/u.test(pid)) continue;
    NodeChildProcess.spawnSync(NodePath.join(windowsRoot, "System32", "taskkill.exe"), [
      "/PID",
      pid,
      "/T",
      "/F",
    ]);
  }
}

/** Starts the fake server directly, as another T3 install on the host would. Returns its pid. */
export function startUnrecordedServer(host: FakeHost, port: number): number {
  const server = NodeChildProcess.spawn(
    compileFakeT3(),
    ["serve", "--host", "127.0.0.1", "--port", String(port), "--base-dir", host.t3Home],
    {
      env: { ...process.env, USERPROFILE: host.home },
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    },
  );
  server.unref();
  return server.pid ?? 0;
}
