# Phase 1 try on the devbox

About 10 minutes. Proves the three live rows of [phase.md](phase.md).

1. In PowerShell, in this worktree: `Remove-Item Env:T3CODE_DEV_REMOTE_T3_SERVER_ENTRY_PATH -ErrorAction SilentlyContinue; vp run dev:desktop`
2. Settings → Connections → add the devbox as usual. Expected: it connects; the first connect installs the runtime (can take a few minutes).
3. Wait one minute. Expected: still connected.
4. Start a thread on it; ask it to run `whoami` and `Get-Location`. Expected: both answer from the devbox.
5. Disconnect. On the devbox run `Get-Process t3 -ErrorAction SilentlyContinue`. Expected: nothing.
6. If connect fails with `Win32_Process.Create returned N`, CIM is blocked (O2): send me N. Any other error: paste its text.
