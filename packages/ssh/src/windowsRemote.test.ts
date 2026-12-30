// oxlint-disable effecttsgo/node-builtin-import -- Runs the generated PowerShell reader in a real shell.
import * as NodeChildProcess from "node:child_process";

import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";

import {
  frameWindowsScript,
  parseHostKindProbe,
  powerShellStdinArgs,
  psQuote,
  WINDOWS_PROBE_COMMAND,
} from "./windowsRemote.ts";

const runStdinScript = ({ shellExe, script }: { shellExe: string; script: string }) =>
  NodeChildProcess.spawnSync(shellExe, powerShellStdinArgs().slice(1), {
    input: frameWindowsScript(script),
  });

const runUnderDefaultShell = ({
  shell,
  script,
}: {
  shell: "cmd" | "powershell";
  script: string;
}) => {
  const commandString = powerShellStdinArgs().join(" ");
  if (shell === "cmd") {
    return NodeChildProcess.spawnSync("cmd.exe", ["/d", "/c", commandString], {
      input: frameWindowsScript(script),
      windowsVerbatimArguments: true,
    });
  }
  return NodeChildProcess.spawnSync(
    "powershell.exe",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", commandString],
    { input: frameWindowsScript(script) },
  );
};

describe("psQuote", () => {
  const quoteRows = [
    {
      name: "single quote inside the value doubles",
      input: "it's",
      expected: "'it''s'",
    },
    {
      name: "curly single quotes U+2018 and U+2019 double",
      input: "\u2018x\u2019",
      expected: "'\u2018\u2018x\u2019\u2019'",
    },
    {
      name: "low single quotes U+201A and U+201B double",
      input: "\u201Ax\u201B",
      expected: "'\u201A\u201Ax\u201B\u201B'",
    },
    {
      name: "path with a space is wrapped in single quotes unchanged",
      input: "C:\\Users\\Jane Doe",
      expected: "'C:\\Users\\Jane Doe'",
    },
    {
      name: "empty value becomes an empty quoted string",
      input: "",
      expected: "''",
    },
  ];

  it.each(quoteRows)("$name", ({ input, expected }) => {
    assert.strictEqual(psQuote(input), expected);
  });
});

describe("powerShellStdinArgs", () => {
  it("starts with powershell.exe and ends with an encoded command", () => {
    const args = powerShellStdinArgs();
    const encodedCommand = args.at(-1) ?? "";

    assert.strictEqual(args[0], "powershell.exe");
    assert.include(args, "-NoProfile");
    assert.include(args, "-NonInteractive");
    assert.includeMembers([...args], ["-ExecutionPolicy", "Bypass"]);
    assert.strictEqual(args.at(-2), "-EncodedCommand");
    assert.match(encodedCommand, /^[A-Za-z0-9+/=]+$/);
  });
});

describe("parseHostKindProbe", () => {
  const probeRows = [
    {
      name: "cmd expansion Windows_NT with env variable name is windows",
      input: "Windows_NT $env:OS\r\n",
      expected: "windows" as const,
    },
    {
      name: "PowerShell expansion with Windows_NT on its own line is windows",
      input: "%OS%\r\nWindows_NT\r\n",
      expected: "windows" as const,
    },
    {
      name: "POSIX sh expansion with literal colon OS is posix",
      input: "%OS% :OS\n",
      expected: "posix" as const,
    },
    {
      name: "empty output is posix",
      input: "",
      expected: "posix" as const,
    },
    {
      name: "Windows_NT with no surrounding whitespace is not matched",
      input: "NotWindows_NTx",
      expected: "posix" as const,
    },
  ];

  it.each(probeRows)("$name", ({ input, expected }) => {
    assert.strictEqual(parseHostKindProbe(input), expected);
  });
});

describe("WINDOWS_PROBE_COMMAND", () => {
  it("is the single echo command expanded by cmd, PowerShell and sh", () => {
    const expectedCommand = ["echo %OS% $env:OS"];

    assert.deepStrictEqual(WINDOWS_PROBE_COMMAND, expectedCommand);
  });
});

describe.each(["powershell.exe", "pwsh.exe"] as const)("under %s", (shellExe) => {
  const shellAvailable =
    NodeChildProcess.spawnSync(shellExe, ["-NoProfile", "-Command", "exit 0"]).status === 0;
  const skipOnNonWindows = HostProcess.Platform.defaultValue() !== "win32" || !shellAvailable;

  const roundTripRows = [
    {
      name: "single quote round-trips",
      value: "it's",
    },
    {
      name: "curly and low single quotes round-trip",
      value: "\u2018a\u2019 \u201Ab\u201B",
    },
    {
      name: "Windows path with a space round-trips",
      value: "C:\\Users\\Jane Doe\\.t3",
    },
    {
      name: "double spaces round-trip",
      value: "a  b",
    },
    {
      name: "shell metacharacters round-trip",
      value: "x;y|z&w",
    },
  ];

  describe.skipIf(skipOnNonWindows)("stdin reader", () => {
    it.each(roundTripRows)("$name through the stdin reader", ({ value }) => {
      const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Out.Write(${psQuote(value)})`;
      const result = runStdinScript({ shellExe, script });
      const stdout = result.stdout.toString("utf8");

      assert.strictEqual(result.status, 0);
      assert.strictEqual(stdout, value);
    });

    it("runs the script without waiting for stdin EOF", async () => {
      const child = NodeChildProcess.spawn(shellExe, powerShellStdinArgs().slice(1), {
        timeout: 60_000,
      });
      let stdout = "";
      child.stdout.on("data", (chunk) => (stdout += String(chunk)));
      const exited = new Promise<number | null>((resolve) => child.on("close", resolve));
      // stdin is never ended, as when Win32-OpenSSH does not forward EOF.
      child.stdin.write(frameWindowsScript("[Console]::Out.Write('ok'); exit 0"), "utf8");
      const status = await exited;

      assert.strictEqual(stdout, "ok");
      assert.strictEqual(status, 0);
    });

    it("fails fast when stdin ends before the framed script is complete", () => {
      const result = NodeChildProcess.spawnSync(shellExe, powerShellStdinArgs().slice(1), {
        input: "999\nexit 0",
      });

      assert.strictEqual(result.status, 1);
      assert.include(result.stderr.toString("utf8"), "ended at");
    });

    it("keeps stdout and exit code 7 under default shell cmd", () => {
      const script = "[Console]::Out.Write('ok'); exit 7";
      const result = runUnderDefaultShell({ shell: "cmd", script });

      assert.strictEqual(result.stdout?.toString("utf8"), "ok");
      assert.strictEqual(result.status, 7);
    });

    // A PowerShell default shell reports every failing native command as exit 1, so only
    // failure (not the code) survives; the scripts exit 0 or 1 for that reason.
    it("keeps stdout and a failing exit status under default shell powershell", () => {
      const script = "[Console]::Out.Write('ok'); exit 7";
      const result = runUnderDefaultShell({ shell: "powershell", script });
      const exitStatusPowerShellGivesAnyFailingNativeCommand = 1;

      assert.strictEqual(result.stdout?.toString("utf8"), "ok");
      assert.strictEqual(result.status, exitStatusPowerShellGivesAnyFailingNativeCommand);
    });
  });
});
