# Local and remote version drift

Written 2026-12-30. Sources: `packages/client-runtime/src/connection/compatibility.ts`, `packages/ssh/src/tunnel.ts` and `windowsRemote.ts`, `apps/desktop/src/ssh/DesktopSshEnvironment.ts`, `docs/internals/05_remote.md`. Not tested on the devbox.

## They are not the same install

- **Your PC runs the source of this checkout.** The dev app and its local server are built from the branch.
- **The VM runs the published release.** The launcher downloaded the `0.1.18` archive, so the VM's `t3.exe` is a release binary and not this branch's code. The local server also reports `0.1.18`, because that is the version in `apps/server/package.json`, which dev mode uses for the archive version. The two can differ in content while sharing a number.
- **Merging main locally changes only your PC.** The VM keeps its server until the launcher asks for a different archive version.
  - Main keeps `0.1.18`: the launcher finds the install and reuses it.
  - Main bumps the version: the next connect downloads that release, replaces the server (the runner embeds the version) and restarts the connection. If that release does not exist, the download fails with a clear error and there is no fallback.
- **Checked on 2026-12-30:** this branch and the fork's `origin/main` are both `0.1.18`, and the branch is 0 commits behind. `origin` is the fork `Ylandolsi/t3code`. No upstream remote for `pingdotgg/t3code` is configured, so "latest main" here means the fork's main, which may lag upstream.

## Does drift stop a connection?

Not by itself. The client has a compatibility check; the SSH launcher does not.

- **The SSH launcher** only waits for an HTTP 2xx on `/` from the new server. It compares no versions.
- **The client compares the orchestration protocol version** (`compatibility.ts`). It reads the server's `orchestrationProtocolVersion` (servers from before negotiation count as 1) and compares it with its own `ORCHESTRATION_PROTOCOL_VERSION`.

| Case                         | Result                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Same protocol version        | Connects                                                                                                                                       |
| Server newer than the client | Blocked: "This client is not supported by this server. Update your app…"                                                                       |
| Server older than the client | Blocked: "This client requires a newer server. Update T3 Code on `<host>` to connect." A self-update may be offered if the server supports it. |

- A different version number with the same protocol version connects. Features are negotiated separately: the client sends its capabilities when it connects, and the docs say features follow advertised capabilities, not version parity.
- **Remaining risk:** a change without a protocol bump, such as a new RPC or schema field, could misbehave against the older server, because the check does not cover it. Not checked: whether main has such changes, or how often `ORCHESTRATION_PROTOCOL_VERSION` has moved between releases.

## Correction to an earlier note

Earlier in the run the SSH package was reported as having no compatibility check, and this was repeated as "the dev client may not match the server". That was true of `packages/ssh` only. The protocol check above lives in the client and applies to SSH environments too.

## Before merging a newer main

1. Add an upstream remote for `pingdotgg/t3code` and compare, so "latest main" is the real latest.
2. Read `apps/server/package.json` and `ORCHESTRATION_PROTOCOL_VERSION` on the merged tree.
3. If the version changed, check the release exists on GitHub before connecting, or the launch fails at the download. If the protocol version changed, expect the "requires a newer server" block until the VM is updated.
