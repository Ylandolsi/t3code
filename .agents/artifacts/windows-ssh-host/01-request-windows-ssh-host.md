---
type: request
repos:
  - identifier: pingdotgg/t3code (fork: Ylandolsi/t3code)
    sha: 85a41121fd0c3b5b970e7aae2846a20ec96409e6
---

# Original Request: Windows hosts for SSH environments

Check discussion 63380, the closed issue 44018 it links, that issue's PR 44019 and the reviews that PR got. Then (user, after the findings) build full Windows host support, even if the maintainers do not approve, for the user's day-to-day parallel work on a work devbox. The user confirmed it fails today on the devbox.

## Agreed

- **Who does what with it, and why:** the user connects T3 Code desktop (Windows client) to a Windows 11 devbox over OpenSSH, to run several agent threads there in parallel.
- **Real tasks that prove it:** (a) add the devbox as an SSH environment with PowerShell as default shell (and `cmd.exe`); (b) start a thread on it and run a command; (c) disconnect, reconnect, stop cleanly.
- **Out:** changes to Linux/macOS behaviour; Git Bash/MSYS/Cygwin as default shell (clear error only); Windows service install; old Windows.
- **Could sink it, so tested first:** PowerShell bootstrap over OpenSSH (quoting, stdin, cmd vs pwsh) and Windows server lifecycle (locks, PID reuse, stop). Failures already described in the discussion body, so no discovery spike.
- **Milestone:** the only one: a Windows host works end to end.

## Source Pointers

- Discussion: https://github.com/pingdotgg/t3code/discussions/63380
- Closed issue (not planned, "feature, go to Discussions"): https://github.com/pingdotgg/t3code/issues/44018
- PR (closed unmerged by its author, 15 CodeRabbit inline comments, no human review): https://github.com/pingdotgg/t3code/pull/44019
- Code: `packages/ssh/src/tunnel.ts` (hardcoded `sh` at ~1504, 1651, 1672; platform case at ~715-719), `packages/ssh/src/auth.ts`
- Docs to update: `docs/user/remote-access.md:75`
- Release zips `win32-x64` / `win32-arm64` already exist (`packages/shared/src/cliRelease.ts`)
