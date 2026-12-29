# Worker 1: pure + quoting tests for `packages/ssh/src/windowsRemote.ts`

You own ONE file: `packages/ssh/src/windowsRemote.test.ts` (create it). Edit nothing else. Do not commit. Sub-agents are not allowed.

Read first (in full): `packages/ssh/src/windowsRemote.ts` (the code under test; the first ~50 lines are what you test), `packages/ssh/src/tunnel.test.ts` lines 1-45 (imports, style) and `C:/Users/USER/.claude/skills/work-mode/references/implementer-rules.md` "Testing Guidelines" (named literals, keyed rows, every test must be able to fail).

Style: `import { assert, describe, it } from "@effect/vitest";` and use `it("...", () => {...})` (plain sync tests are fine; no Effect needed). Table tests use keyed rows (`{ name, input, expected }`), never tuples.

## Cases (each needs a name that states setup and outcome)

All platforms:

1. `psQuote` table: `it's` -> `'it''s'`; typographic `‘x’` (U+2018/U+2019) -> each doubled: `'‘‘x’’'`; also U+201A and U+201B doubled; value with spaces `C:\Users\Jane Doe` unchanged inside quotes; empty string -> `''`.
2. `powerShellStdinArgs()`: first element `powershell.exe`; contains `-NoProfile`, `-NonInteractive`, `-ExecutionPolicy Bypass`; last element is `-EncodedCommand`'s value and matches `/^[A-Za-z0-9+/=]+$/` (nothing cmd.exe or PowerShell would treat specially); the base64 decoded as UTF-16LE contains `OpenStandardInput` and `ScriptBlock]::Create` (the stdin reader) and does not contain a newline-free script from a caller (it takes no script argument).
3. `parseHostKindProbe` table of real outputs: cmd `"Windows_NT $env:OS\r\n"` -> `windows`; PowerShell `"%OS%\r\nWindows_NT\r\n"` -> `windows`; POSIX sh `"%OS% :OS\n"` -> `posix`; empty -> `posix`; `"NotWindows_NTx"` -> `posix`.
4. `WINDOWS_PROBE_COMMAND` is exactly `["echo %OS% $env:OS"]`.

Windows only (`it.skipIf(process.platform !== "win32")`; in `describe.each` over shells `["powershell.exe", "pwsh.exe"]`, skip a shell when `spawnSync(shell, ["-NoProfile", "-Command", "exit 0"])` cannot start): 5. Round trip through the real shell: for each value in `["it's", "‘a’ ‚b‛", "C:\\Users\\Jane Doe\\.t3", "a  b", "x;y|z&w"]`, run the script `[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Out.Write(<psQuote(value)>)` through the stdin reader (see helper below) and assert stdout (decoded UTF-8) equals the value exactly. Expected value is the literal, never computed with `psQuote`. 6. The encoded command works under both OpenSSH default shells. Helper `runUnderDefaultShell({ shell: "cmd" | "powershell", script })`: build the remote command string `powerShellStdinArgs().join(" ")`. For `cmd`: `spawnSync("cmd.exe", ["/d","/c", commandString], { input: script, windowsVerbatimArguments: true })`. For `powershell`: `spawnSync("powershell.exe", ["-NoLogo","-NoProfile","-NonInteractive","-Command", commandString], { input: script })`. Script: `[Console]::Out.Write('ok'); exit 7`. Assert stdout `ok` and exit status 7 under BOTH shells (the exit code must survive). 7. A script error prints plain text, not CLIXML: script `throw 'boom'` is NOT covered here (the scripts' own try/catch does that); skip it.

Helper for 5: `runStdinScript(shellExe, script)` = `spawnSync(shellExe, [...powerShellStdinArgs().slice(1)], { input: script, encoding: "buffer" })` (replace element 0 with `shellExe`). Use `node:child_process` (add `// oxlint-disable effecttsgo/node-builtin-import -- <reason>` at the top like `packages/ssh/src/launcherTestHarness.ts` does).

## Checks you run

`vp test run packages/ssh/src/windowsRemote.test.ts` and `vp run check packages/ssh/src/windowsRemote.test.ts`. Both must pass. Run nothing else. Never kill processes by name.

## Report (short)

Cases written, the command outputs (passed/failed/skipped counts), and anything in `windowsRemote.ts` you think is wrong (report, do not edit it).
