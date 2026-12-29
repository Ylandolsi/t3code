// oxlint-disable effecttsgo/node-builtin-import -- Runs the generated Windows PowerShell scripts under real shells with a fake t3.exe and a local release.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";

import {
  FAKE_VERSION,
  installFakeOnPath,
  killRecorded,
  launchScript,
  makeFakeHost,
  onWindows,
  pairingScript,
  processAlive,
  readState,
  runScript,
  shellsOnThisPc,
  startUnrecordedServer,
  stopScript,
} from "./windowsRemoteTestHarness.ts";
import type { FakeHost } from "./windowsRemoteTestHarness.ts";
import type { WindowsLaunchScriptOptions } from "./windowsRemote.ts";

const launcherId = "a".repeat(32);
const otherLauncherId = "b".repeat(32);
const scannedPortRange = { lowest: 41234, highest: 41433 } as const;
const remotePortScanWindow = 200;
const unrecordedServerPort = 42345;
const neverReadyTimeoutMs = 1_500;
const serverOutlivesLaunchWindowMs = 2_000;
const tcpProbeTimeoutMs = 1_000;
const pollIntervalMs = 100;
const processExitPollAttempts = 100;
const runtimeRecordPollAttempts = 100;
const zeroChecksum = "0".repeat(64);
const releaseArchiveNames = [
  `t3-${FAKE_VERSION}-win32-x64.zip`,
  `t3-${FAKE_VERSION}-win32-arm64.zip`,
] as const;

interface LaunchOutput {
  readonly remotePort: number;
  readonly serverKind: string;
}

interface OwnershipRecords {
  readonly pid: string | null;
  readonly port: string | null;
  readonly managed: string | null;
  readonly started: string | null;
}

const pause = ({ milliseconds }: { readonly milliseconds: number }) =>
  // oxlint-disable-next-line t3code/no-real-time-wait-in-tests, effecttsgo/global-timers -- This suite drives real Windows processes; pauses separate process-liveness polls and prove a detached server outlives its launch.
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

const waitForCondition = async ({
  condition,
  maxAttempts,
  intervalMs,
}: {
  readonly condition: () => boolean;
  readonly maxAttempts: number;
  readonly intervalMs: number;
}): Promise<boolean> => {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (condition()) return true;
    await pause({ milliseconds: intervalMs });
  }
  return condition();
};

const waitForProcessExit = ({ pid }: { readonly pid: number }) =>
  waitForCondition({
    condition: () => !processAlive(pid),
    maxAttempts: processExitPollAttempts,
    intervalMs: pollIntervalMs,
  });

const killProcessTree = ({ pid }: { readonly pid: number }) => {
  NodeChildProcess.spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
    encoding: "utf8",
  });
};

const ownershipRecords = ({ host }: { readonly host: FakeHost }): OwnershipRecords => ({
  pid: readState(host, "pid"),
  port: readState(host, "port"),
  managed: readState(host, "managed"),
  started: readState(host, "started"),
});

const launchRemote = ({
  host,
  shell,
  overrides,
  extraPath,
}: {
  readonly host: FakeHost;
  readonly shell: string;
  readonly overrides?: Partial<WindowsLaunchScriptOptions>;
  readonly extraPath?: string;
}) =>
  runScript({
    shell,
    host,
    script: launchScript(host, {
      defaultRemotePort: scannedPortRange.lowest,
      remotePortScanWindow,
      ...overrides,
    }),
    ...(extraPath === undefined ? {} : { extraPath }),
  });

const stopRemote = ({
  host,
  shell,
  stopLauncherId = launcherId,
}: {
  readonly host: FakeHost;
  readonly shell: string;
  readonly stopLauncherId?: string;
}) => runScript({ host, shell, script: stopScript(stopLauncherId) });

const parseSingleJsonLine = (stdout: string): unknown => {
  const lines = stdout.trim().split(/\r?\n/u);
  assert.strictEqual(lines.length, 1, `expected one stdout line, got ${JSON.stringify(stdout)}`);
  const line = lines[0];
  if (line === undefined) {
    throw new Error(`expected one stdout line, got ${JSON.stringify(stdout)}`);
  }
  return JSON.parse(line);
};

const parseLaunchOutput = (stdout: string): LaunchOutput => {
  const parsed = parseSingleJsonLine(stdout);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`expected launch JSON object, got ${JSON.stringify(parsed)}`);
  }
  const record = parsed as Record<string, unknown>;
  const remotePort = record["remotePort"];
  const serverKind = record["serverKind"];
  if (typeof remotePort !== "number") {
    throw new Error(`expected numeric remotePort, got ${JSON.stringify(remotePort)}`);
  }
  if (typeof serverKind !== "string") {
    throw new Error(`expected string serverKind, got ${JSON.stringify(serverKind)}`);
  }
  return { remotePort, serverKind };
};

const readRecordedPid = ({ host }: { readonly host: FakeHost }): number => {
  const raw = readState(host, "pid");
  if (raw === null || !/^\d+$/u.test(raw)) {
    throw new Error(`expected a numeric pid record, got ${String(raw)}`);
  }
  return Number(raw);
};

const readFakeChildPid = ({ host }: { readonly host: FakeHost }): number => {
  const file = NodePath.join(host.t3Home, "fake-child.pid");
  if (!NodeFS.existsSync(file)) {
    throw new Error("expected fake-child.pid after a fake server started");
  }
  const raw = NodeFS.readFileSync(file, "utf8").trim();
  if (!/^\d+$/u.test(raw)) {
    throw new Error(`expected a numeric fake child pid, got ${raw}`);
  }
  return Number(raw);
};

const serveEntries = ({ host }: { readonly host: FakeHost }) =>
  host.callsLog().filter((line) => line.startsWith("serve "));

const startRecordedServer = async ({
  host,
  shell,
}: {
  readonly host: FakeHost;
  readonly shell: string;
}): Promise<{ readonly launch: LaunchOutput; readonly serverPid: number }> => {
  const result = await launchRemote({ host, shell });
  assert.strictEqual(result.status, 0, result.stderr);
  return { launch: parseLaunchOutput(result.stdout), serverPid: readRecordedPid({ host }) };
};

const processNameOf = ({ pid }: { readonly pid: number }): string | null => {
  const listed = NodeChildProcess.spawnSync(
    "tasklist.exe",
    ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"],
    { encoding: "utf8" },
  );
  const row = listed.stdout.trim().split(/\r?\n/u)[0] ?? "";
  const match = /^"([^"]+)"/u.exec(row);
  return match?.[1] ?? null;
};

const serverAnswersOn = ({ port }: { readonly port: number }): Promise<boolean> =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (answers: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(answers);
    };
    const socket = NodeNet.connect({ host: "127.0.0.1", port });
    socket.setTimeout(tcpProbeTimeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });

const runtimeMatches = ({
  host,
  pid,
  port,
}: {
  readonly host: FakeHost;
  readonly pid: number;
  readonly port: number;
}): boolean => {
  const file = NodePath.join(host.t3Home, "userdata", "server-runtime.json");
  if (!NodeFS.existsSync(file)) return false;
  try {
    const parsed = JSON.parse(NodeFS.readFileSync(file, "utf8")) as {
      readonly pid?: unknown;
      readonly port?: unknown;
    };
    return parsed.pid === pid && parsed.port === port;
  } catch {
    return false;
  }
};

interface PidReuseRow {
  readonly name: string;
  readonly tamper: (input: { readonly host: FakeHost }) => number | null;
}

const pidReuseRows: PidReuseRow[] = [
  {
    name: "started file replaced with 1 (creation time differs): stop reports stopped and keeps the server alive",
    tamper: ({ host }) => {
      NodeFS.writeFileSync(NodePath.join(host.stateDir, "started"), "1\n");
      return null;
    },
  },
  {
    name: "port file replaced with 1 (command line serves another port): stop reports stopped and keeps the server alive",
    tamper: ({ host }) => {
      NodeFS.writeFileSync(NodePath.join(host.stateDir, "port"), "1\n");
      return null;
    },
  },
  {
    name: "pid file replaced with an unrelated ping process (executable differs): stop reports stopped and keeps both processes alive",
    tamper: ({ host }) => {
      const unrelated = NodeChildProcess.spawn("ping.exe", ["-n", "120", "127.0.0.1"], {
        stdio: "ignore",
        windowsHide: true,
      });
      const unrelatedPid = unrelated.pid;
      if (unrelatedPid === undefined) {
        throw new Error("expected the unrelated ping process to start with a pid");
      }
      unrelated.unref();
      NodeFS.writeFileSync(NodePath.join(host.stateDir, "pid"), `${unrelatedPid}\n`);
      return unrelatedPid;
    },
  },
];

describe.skipIf(!onWindows)("Windows remote scripts", () => {
  describe.each(shellsOnThisPc)("%s", (shell) => {
    let host: FakeHost;

    beforeEach(() => {
      host = makeFakeHost();
    });

    afterEach(() => {
      killRecorded(host);
      host.cleanup();
    });

    it("first install with a good checksum installs the runtime, marks it complete, and runs its --version check", async () => {
      const result = await launchRemote({ host, shell });
      assert.strictEqual(result.status, 0, result.stderr);
      const runtime = NodePath.join(host.versionsDir, FAKE_VERSION);
      assert.isTrue(NodeFS.existsSync(NodePath.join(runtime, "t3.exe")));
      assert.strictEqual(
        NodeFS.readFileSync(NodePath.join(runtime, ".install-complete"), "utf8").trim(),
        FAKE_VERSION,
      );
      const versionEntries = NodeFS.readdirSync(host.versionsDir);
      assert.isFalse(versionEntries.some((entry) => entry.startsWith(".staging-")));
      assert.include(host.callsLog(), "version");
    });

    it("bad checksum exits non-zero with Checksum mismatch and leaves no installed or staging files", async () => {
      NodeFS.writeFileSync(
        NodePath.join(host.releaseDir, `v${FAKE_VERSION}`, "SHA256SUMS"),
        `${releaseArchiveNames.map((name) => `${zeroChecksum}  ${name}`).join("\n")}\n`,
      );

      const result = await launchRemote({ host, shell });

      assert.notStrictEqual(result.status, 0);
      assert.include(result.stderr, "Checksum mismatch");
      assert.isFalse(NodeFS.existsSync(NodePath.join(host.versionsDir, FAKE_VERSION)));
      const versionEntries = NodeFS.existsSync(host.versionsDir)
        ? NodeFS.readdirSync(host.versionsDir)
        : [];
      assert.deepEqual(
        versionEntries.filter((entry) => entry.startsWith(".staging-")),
        [],
      );
    });

    it("a failed download exits non-zero with Could not download and leaves versions empty", async () => {
      NodeFS.rmSync(host.releaseDir, { recursive: true, force: true });

      const result = await launchRemote({ host, shell });

      assert.notStrictEqual(result.status, 0);
      assert.include(result.stderr, `Could not download t3 ${FAKE_VERSION}`);
      assert.isTrue(NodeFS.existsSync(host.versionsDir));
      assert.deepEqual(NodeFS.readdirSync(host.versionsDir), []);
    });

    it("an already complete install launches again with the release removed", async () => {
      const first = await launchRemote({ host, shell });
      assert.strictEqual(first.status, 0, first.stderr);
      const stopped = await stopRemote({ host, shell });
      assert.strictEqual(stopped.status, 0, stopped.stderr);
      assert.deepEqual(parseSingleJsonLine(stopped.stdout), { stopped: true });
      NodeFS.rmSync(host.releaseDir, { recursive: true, force: true });

      const second = await launchRemote({ host, shell });

      assert.strictEqual(second.status, 0, second.stderr);
      assert.strictEqual(parseLaunchOutput(second.stdout).serverKind, "managed");
      assert.isTrue(NodeFS.existsSync(NodePath.join(host.versionsDir, FAKE_VERSION, "t3.exe")));
    });

    it("a t3.exe on PATH printing t3 v9.9.9 launches without installing a runtime", async () => {
      NodeFS.rmSync(host.releaseDir, { recursive: true, force: true });
      const pathDir = installFakeOnPath(host);

      const result = await launchRemote({ host, shell, extraPath: pathDir });

      assert.strictEqual(result.status, 0, result.stderr);
      assert.strictEqual(parseLaunchOutput(result.stdout).serverKind, "managed");
      assert.isFalse(NodeFS.existsSync(NodePath.join(host.versionsDir, FAKE_VERSION)));
    });

    it("a launch with no server starts one, records its ownership, serves, and prints the port", async () => {
      const result = await launchRemote({ host, shell });
      assert.strictEqual(result.status, 0, result.stderr);
      const launch = parseLaunchOutput(result.stdout);
      const launchedPort = launch.remotePort;
      assert.deepEqual(parseSingleJsonLine(result.stdout), {
        remotePort: launchedPort,
        serverKind: "managed",
      });
      assert.isTrue(Number.isInteger(launchedPort));
      assert.isTrue(
        launchedPort >= scannedPortRange.lowest && launchedPort <= scannedPortRange.highest,
        `expected a port in ${scannedPortRange.lowest}..${scannedPortRange.highest}, got ${launchedPort}`,
      );
      const serverPid = readRecordedPid({ host });
      assert.strictEqual(readState(host, "port"), String(launchedPort));
      assert.strictEqual(readState(host, "managed"), "managed");
      assert.strictEqual(readState(host, "launcher"), launcherId);
      const started = readState(host, "started");
      assert.isTrue(
        started !== null && /^\d+$/u.test(started),
        `expected numeric started ticks, got ${String(started)}`,
      );
      assert.isTrue(processAlive(serverPid));
      assert.strictEqual(processNameOf({ pid: serverPid }), "t3.exe");
      assert.deepEqual(serveEntries({ host }), [`serve ${launchedPort}`]);
      assert.isTrue(await serverAnswersOn({ port: launchedPort }));
    });

    it("the started server stays alive two seconds after the launching script exits", async () => {
      const { serverPid } = await startRecordedServer({ host, shell });

      await pause({ milliseconds: serverOutlivesLaunchWindowMs });

      assert.isTrue(processAlive(serverPid));
    });

    it("a second launch reuses the live recorded server and starts no second server", async () => {
      const first = await startRecordedServer({ host, shell });
      const pidBefore = readState(host, "pid");

      const second = await launchRemote({ host, shell });

      assert.strictEqual(second.status, 0, second.stderr);
      const secondLaunch = parseLaunchOutput(second.stdout);
      assert.strictEqual(secondLaunch.remotePort, first.launch.remotePort);
      assert.strictEqual(secondLaunch.serverKind, "managed");
      assert.strictEqual(readState(host, "pid"), pidBefore);
      assert.deepEqual(serveEntries({ host }), [`serve ${first.launch.remotePort}`]);
    });

    it("a live unrecorded server in the default home is adopted as external with no new serve call", async () => {
      const first = await launchRemote({ host, shell });
      assert.strictEqual(first.status, 0, first.stderr);
      const stopped = await stopRemote({ host, shell });
      assert.strictEqual(stopped.status, 0, stopped.stderr);
      assert.deepEqual(parseSingleJsonLine(stopped.stdout), { stopped: true });

      const unrecordedPid = startUnrecordedServer(host, unrecordedServerPort);
      try {
        const runtimeReady = await waitForCondition({
          condition: () => runtimeMatches({ host, pid: unrecordedPid, port: unrecordedServerPort }),
          maxAttempts: runtimeRecordPollAttempts,
          intervalMs: pollIntervalMs,
        });
        assert.isTrue(runtimeReady, "expected the unrecorded server to publish its runtime record");
        const serveEntriesBefore = serveEntries({ host });

        const adopted = await launchRemote({ host, shell });

        assert.strictEqual(adopted.status, 0, adopted.stderr);
        assert.deepEqual(parseLaunchOutput(adopted.stdout), {
          remotePort: unrecordedServerPort,
          serverKind: "external",
        });
        assert.strictEqual(readState(host, "managed"), "external");
        assert.strictEqual(readState(host, "pid"), null);
        assert.deepEqual(serveEntries({ host }), serveEntriesBefore);
      } finally {
        killProcessTree({ pid: unrecordedPid });
      }
    });

    it("two simultaneous launches both print the same port and start one server", async () => {
      const [first, second] = await Promise.all([
        launchRemote({ host, shell }),
        launchRemote({ host, shell }),
      ]);

      if (!first || !second) throw new Error("expected two launch results");
      assert.strictEqual(first.status, 0, first.stderr);
      assert.strictEqual(second.status, 0, second.stderr);
      const firstLaunch = parseLaunchOutput(first.stdout);
      const secondLaunch = parseLaunchOutput(second.stdout);
      assert.strictEqual(firstLaunch.serverKind, "managed");
      assert.strictEqual(secondLaunch.serverKind, "managed");
      assert.strictEqual(firstLaunch.remotePort, secondLaunch.remotePort);
      assert.deepEqual(serveEntries({ host }), [`serve ${firstLaunch.remotePort}`]);
    });

    it("a server that never becomes ready exits non-zero, removes its records, and kills its process tree", async () => {
      NodeFS.writeFileSync(NodePath.join(host.t3Home, "fake-mode"), "never-ready");

      const result = await launchRemote({
        host,
        shell,
        overrides: { readyTimeoutMs: neverReadyTimeoutMs },
      });

      assert.notStrictEqual(result.status, 0);
      assert.include(result.stderr, "did not become ready");
      assert.deepEqual(ownershipRecords({ host }), {
        pid: null,
        port: null,
        managed: null,
        started: null,
      });
      const fakeChildPid = readFakeChildPid({ host });
      assert.isTrue(
        await waitForProcessExit({ pid: fakeChildPid }),
        "expected the fake child process to be killed with the server",
      );
    });

    it("pairing prints the credential JSON line from t3.exe", async () => {
      const result = await runScript({ host, shell, script: pairingScript(host) });

      assert.strictEqual(result.status, 0, result.stderr);
      assert.strictEqual(result.stdout.trim(), '{"credential":"fake-pairing-credential"}');
    });

    it("stop on our running server kills the server and its child and removes the ownership records", async () => {
      const { serverPid } = await startRecordedServer({ host, shell });
      const fakeChildPid = readFakeChildPid({ host });

      const stopped = await stopRemote({ host, shell });

      assert.strictEqual(stopped.status, 0, stopped.stderr);
      assert.deepEqual(parseSingleJsonLine(stopped.stdout), { stopped: true });
      assert.isTrue(
        await waitForProcessExit({ pid: serverPid }),
        "expected the recorded server to exit",
      );
      assert.isTrue(
        await waitForProcessExit({ pid: fakeChildPid }),
        "expected the fake server child to exit",
      );
      assert.deepEqual(ownershipRecords({ host }), {
        pid: null,
        port: null,
        managed: null,
        started: null,
      });
    });

    it.each(pidReuseRows)("$name", async ({ tamper }) => {
      const { serverPid } = await startRecordedServer({ host, shell });
      let unrelatedPid: number | null = null;
      try {
        unrelatedPid = tamper({ host });

        const stopped = await stopRemote({ host, shell });

        assert.strictEqual(stopped.status, 0, stopped.stderr);
        assert.deepEqual(parseSingleJsonLine(stopped.stdout), { stopped: true });
        assert.isTrue(processAlive(serverPid), "expected the recorded server to stay alive");
        if (unrelatedPid !== null) {
          assert.isTrue(processAlive(unrelatedPid), "expected the unrelated process to stay alive");
        }
        assert.deepEqual(ownershipRecords({ host }), {
          pid: null,
          port: null,
          managed: null,
          started: null,
        });
      } finally {
        if (unrelatedPid !== null) killProcessTree({ pid: unrelatedPid });
        killProcessTree({ pid: serverPid });
      }
    });

    it("stop with a different launcher id reports not stopped and keeps the server and records intact", async () => {
      const { serverPid } = await startRecordedServer({ host, shell });
      const recordsBefore = ownershipRecords({ host });

      const stopped = await stopRemote({ host, shell, stopLauncherId: otherLauncherId });

      assert.strictEqual(stopped.status, 0, stopped.stderr);
      assert.deepEqual(parseSingleJsonLine(stopped.stdout), { stopped: false });
      assert.isTrue(processAlive(serverPid));
      assert.deepEqual(ownershipRecords({ host }), recordsBefore);
      assert.strictEqual(readState(host, "launcher"), launcherId);
    });

    it("stop on a server recorded as external reports stopped, removes records, and leaves the server alive", async () => {
      const { serverPid } = await startRecordedServer({ host, shell });
      try {
        NodeFS.writeFileSync(NodePath.join(host.stateDir, "managed"), "external\n");

        const stopped = await stopRemote({ host, shell });

        assert.strictEqual(stopped.status, 0, stopped.stderr);
        assert.deepEqual(parseSingleJsonLine(stopped.stdout), { stopped: true });
        assert.isTrue(processAlive(serverPid));
        assert.deepEqual(ownershipRecords({ host }), {
          pid: null,
          port: null,
          managed: null,
          started: null,
        });
      } finally {
        killProcessTree({ pid: serverPid });
      }
    });
  });
});
