# Slice D: SSH error surfaces, host validation, docs, i18n, client parity

Repo root: `C:/Users/USER/.t3/worktrees/t3code/t3-25fae022-f16490aa5c2050d3`. All paths below are relative to it. Line numbers were checked against the live files. Items marked **unverified** were not confirmed by reading code or running anything.

## 1. Tagged errors in `packages/ssh/src/errors.ts`

Every class is a `Schema.TaggedError` defined in `packages/ssh/src/errors.ts`.

| Tagged error                     | Fields (errors.ts)                                              | Raised at                                                                                                                                    | Message text that reaches the user                                                                                                                                                                                                                                                          |
| -------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SshHostDiscoveryError` (3-9)    | `message`, `cause`                                              | `packages/ssh/src/config.ts:453-456`                                                                                                         | `"Failed to discover SSH hosts."`                                                                                                                                                                                                                                                           |
| `SshInvalidTargetError` (11-16)  | `message`                                                       | `packages/ssh/src/command.ts:104-110` (`message` is the `buildSshHostSpec` error message, else `"SSH target is invalid."`); `command.ts:428` | `"SSH host alias is required."` at 428                                                                                                                                                                                                                                                      |
| `SshCommandError` (18-25)        | `message`, `command`, `exitCode`, `stderr`, `stdout?`, `cause?` | `command.ts:259, 306, 329, 350, 406`; `tunnel.ts:1823, 1926, 1976, 1989`                                                                     | message text not read (**unverified**)                                                                                                                                                                                                                                                      |
| `SshLaunchError` (27-31)         | `message`, `stdout`, `cause?`                                   | `tunnel.ts:1546, 1554, 1562`                                                                                                                 | `"SSH launch did not return a remote port."` (1546)                                                                                                                                                                                                                                         |
| `SshPairingError` (33-37)        | `message`, `stdout`, `cause?`                                   | `tunnel.ts:1606, 1614, 1622`                                                                                                                 | `"SSH pairing did not return a credential."` (1606)                                                                                                                                                                                                                                         |
| `SshHttpBridgeError` (39-46)     | `message`, `status?`, `cause?`                                  | `tunnel.ts:1745`                                                                                                                             | `cause.message` or `"Invalid SSH forwarded http base URL."`                                                                                                                                                                                                                                 |
| `SshReadinessError` (48-54)      | `message`, `cause?`                                             | `tunnel.ts:1699, 1710, 1716, 1781, 2458`                                                                                                     | `"Backend readiness probe exceeded ${probeTimeoutMs}ms at ${requestUrl}."` (1699); `"Backend readiness probe failed at ${requestUrl}."` (1716); `"SSH connection to ${alias} did not come up within ${SSH_TUNNEL_CONNECT_TIMEOUT_MS}ms."` (1781); `"The SSH tunnel process exited."` (2458) |
| `SshPasswordPromptError` (56-62) | `message`, `cause?`                                             | `tunnel.ts:2181, 2201`                                                                                                                       | `"SSH authentication failed for ${hostSpec}."` (2181); `"SSH authentication cancelled for ${hostSpec}."` (2201)                                                                                                                                                                             |

Two more tagged errors are used in `packages/ssh` but are **not** in `errors.ts`:

- `SshInvalidArchiveVersionError` is defined at `packages/ssh/src/tunnel.ts:1388` and `SshMissingRunnerError` at `tunnel.ts:1403`. They are thrown synchronously from `buildRemoteT3RunnerScript` at `tunnel.ts:1415-1419`.

**Desktop layer (`apps/desktop/src/ssh/DesktopSshEnvironment.ts`)**

- Imports the errors at lines 12-20. The operation error union is at lines 49-56 (`SshCommandError | SshInvalidTargetError | SshLaunchError | SshPairingError | SshReadinessError | SshPasswordPromptError | NetError`). The discover error type is at line 58 (`SshHostDiscoveryError`).
- `resolveHost` calls `resolveSshTarget(alias.trim())` (lines 198-200). The `SshInvalidTargetError` path can surface there.
- `toSshPasswordPromptError` (lines 144-171) maps prompt-service errors to `SshPasswordPromptError` with these messages:
  - `"Secure randomness is unavailable."`
  - `"T3 Code window is not available for SSH authentication."` (window unavailable and presentation errors)
  - `"SSH authentication timed out for ${destination}."`
  - `"SSH authentication cancelled for ${destination}."`
  - `"SSH authentication was cancelled because the app window closed."`
  - `"SSH password prompt service stopped."`
- `isDesktopSshPasswordPromptCancellation` (lines 131-138) is used by the IPC layer.

**IPC layer (`apps/desktop/src/ipc/methods/sshEnvironment.ts`)**

- `ensureSshEnvironment` (lines 134-165) runs `ensureEnvironment`. A password-prompt cancellation is converted into a success value rather than an error: `{ type: DesktopSshPasswordPromptCancelledType, message: error.message }` (lines 157-162). Every other error propagates to the caller.
- `DesktopSshEnvironmentRequestError` (lines 81-94) is the error for the loopback HTTP calls (`fetch-environment-descriptor`, `bootstrap-bearer-session`, `fetch-session-state`). Its message is `"[ssh_http:<status>] SSH remote API request failed during <operation>."`, or the same text without the prefix when there is no status. The status comes from `readSshHttpStatus` (lines 59-79): 400, 401, 403, and 500 map from contract errors, and `SshHttpBridgeError` and `RemoteEnvironmentAuthUndeclaredStatusError` carry their own `status`.
- Other messages in the file: `"[ssh_http:500]"` is the marker the web client matches, see question 2.

**Web formatting of the error (`apps/web/src/components/settings/ConnectionsSettings.logic.ts:242-255`)**

```ts
const withoutIpcPrefix = rawMessage.replace(
  /^Error invoking remote method 'desktop:ensure-ssh-environment':\s*/u,
  "",
);
const withoutTaggedErrorPrefix = withoutIpcPrefix.replace(/^Ssh[A-Za-z]+Error:\s*/u, "");
return withoutTaggedErrorPrefix.trim() || fallback;
```

The regexes strip an Electron IPC prefix and a `SshXxxError:` tag if present. Whether the IPC prefix actually appears at runtime is **unverified** (not run).

## 2. Web error cleaning and host validation; mobile and mobile-nitro entry points

**Validation of user input (web)**

- `parseManualDesktopSshTarget` (`apps/web/src/components/settings/ConnectionsSettings.logic.ts:124-`) throws on empty host (`"SSH host or alias is required."`, line 134) and on a port that is not an integer in 1-65535 (`"SSH port must be between 1 and 65535."`, line 176). There is a second empty-host check at line 172.
- `parseRemotePairingFields` (lines 218-240) is the non-SSH backend-host path. It throws `"Enter a backend host."` (line 234) and `"Enter a pairing code."` (line 237).
- Both functions throw plain `Error`s. The dialog calls `formatDesktopSshConnectionError` on errors at `apps/web/src/components/settings/AddEnvironmentDialog.tsx:185, 219, 322`. Errors and discovery errors are shown in an `AlertDescription` at lines 648-650 (`error ?? discoveredSshHostsError`).

**Provisioning and error wrapping (web, `apps/web/src/connection/platform.ts`)**

- `sshPreparationError` (lines 201-215): if the message contains `"cancel"`, it becomes a `ConnectionBlockedError` with `reason: "authentication"` and the raw message. Otherwise it becomes a `ConnectionTransientError` with `reason: "remote-unavailable"` and the translated detail `"Could not prepare the SSH environment: ${message}"`.
- `ensureDesktopSshEnvironment` (lines 231-264) calls `bridge.ensureSshEnvironment(target, { issuePairingToken: true, claimTunnel? })`. It deduplicates in-flight setups in `pendingSshSetups` (lines 217-220).
- `provisionDesktopSshEnvironment` (lines 266-295) wraps that call.
- `authenticateDesktopSshEnvironment` (around lines 297-352): missing pairing credential gives `"The SSH environment did not issue a pairing credential."` (line 309). At lines 331-345, a `[ssh_http:500]` error is rewritten to a `ConnectionBlockedError` with `reason: "configuration"` when `descriptor.serverVersion !== appVersion`. The text says the remote server runs a different version and must be restarted. A reused remote server on another build can fail to decode the grant and answer 500, per the comment at lines 334-336.
- `prepareDesktopSshEnvironment` (lines 355-) rejects a descriptor whose `environmentId` differs from the expected one: `"That host reaches ${label}, a different machine. Add it as its own environment instead."` (lines 376-383).
- The gateway for web is `ClientCapabilities.SshEnvironmentGateway.of(...)` at lines 495-544. It returns `"SSH environments are only available in the desktop app."` when there is no desktop bridge (lines 503 and 515).
- `disconnect` (lines 520-535) reports `"Could not disconnect the SSH environment: ${cause}"`.

**Discovery (web)**: `apps/web/src/state/desktopSshHosts.ts:35-73` defines `DesktopSshDiscoveryUnavailableError` (no bridge) and `DesktopSshDiscoveryError` (wraps the bridge call).

**Mobile (`apps/mobile`)**

- `apps/mobile/src/connection/platform.ts:144-170` provides an `SshEnvironmentGateway` stub. `provision` and `prepare` fail with `ConnectionBlockedError({ reason: "unsupported" })` and detail `"${feature} environments are only available in the desktop app."` with `feature = "SSH"`. `disconnect` is a no-op.
- No SSH host entry form or host validation was found in `apps/mobile/src`. Grep also showed `apps/mobile/src/features/settings/EnvironmentRoutesSection.tsx:57` mapping `ssh: "terminal"`. Its use was **unverified**.

**Mobile-nitro (`apps/mobile-nitro`)**

- `apps/mobile-nitro/src/connection/platform.ts:195-205` provides the same gateway stub, using a local `unsupported("SSH")` helper (lines 34-38). That helper's detail is a hardcoded English string: `` `${feature} environments are only available in the desktop app.` ``, not a translated `msg`.
- The only SSH-related source match in `apps/mobile-nitro/src` outside that file is in the `Modules/` native code and a font file. Those were not inspected (**unverified**, and they are not expected to be entry points).

No SSH environment entry point (host field, alias picker, or validation) exists on mobile or mobile-nitro.

## 3. What the docs say about supported hosts and requirements

**`docs/user/remote-access.md:73-80`** (section "Desktop-managed SSH"):

> "In the desktop app, open **Settings → Environments → Add environment → SSH** and enter a host or SSH alias (e.g. `user@example.com`). T3 Code downloads its runtime to `~/.t3/runtime` on the Linux or Apple Silicon macOS host, starts or reuses a server, and manages port forwarding automatically."

> "Provider CLIs must be on a non-interactive login shell's `PATH` (check with `ssh user@example.com 'sh -lc "command -v claude codex"'`)."

> "For 2FA/Duo hosts on macOS/Linux, enable SSH `ControlMaster` in `~/.ssh/config` and open a terminal SSH session first."

> "Revoke unused SSH sessions in **Settings → Sharing & access** or `t3 auth session revoke <id>`."

Line 80 covers the case where the app is opened on the host while an SSH-started server uses the default T3 home.

The only stated host support in this section is "Linux or Apple Silicon macOS host" (line 75). The doc does not mention Windows hosts or Windows clients.

**`docs/user/devices.md:36-42`** (section "SSH device hosts", a different feature, device simulators):

> "Use simulators/emulators on another macOS or Linux machine (e.g., a Mac build host from Linux/Windows):"

> "1. Open **Settings → Devices → Add source → Machine over SSH** and enter an SSH alias or `user@host` (uses the environment server's SSH config/keys; no password prompts)."

> "2. Run **Test connection** to verify SSH, Node.js 22.12+, npm, and SDK tools ..."

This file lists "macOS or Linux" as the target host type for device simulators. It is a separate feature from desktop-managed SSH environments.

**`docs/internals/05_remote.md`**: the only SSH mentions are line 4 ("Direct access, Tailscale, SSH, and T3 Connect change how the client reaches the server") and line 74 ("[SSH cleanup](../../packages/ssh/src/tunnel.ts) stops a remote server only if the launcher started it; a server discovered already running must survive client disconnect."). Lines 66-68 describe loopback listener ownership checks and say that "On Windows the listeners do not check the owner." Those lines do not name SSH. The file contains no host OS requirement list.

## 4. SSH-related strings in the i18n translation files

**Web (`apps/web/src/i18n/translations/en.json`)**, keys and lines:

- Errors and preparation:
  - `5bbacca51fb6de81` (3494): `"Could not prepare the SSH environment: {message}"`
  - `7961921fa0027283` (3495): `"The SSH environment did not issue a pairing credential."`
  - `a35015b99f6767d7` (3501): `"SSH environments are only available in the desktop app."`
  - `56bf3393b6277ba5` (3502): `"Could not disconnect the SSH environment: {cause}"`
- Discovery:
  - `b55661ec711116fa` (3744): `"Desktop SSH host discovery is unavailable."`
  - `ce1c7cc8780d4a14` (3745): `"Failed to discover SSH hosts."`
- Host input validation and host requirements (form):
  - `9cbd84a5ede57a8d` (7836): `"SSH host or alias is required."`
  - `f3e39020b6a86231` (7837): `"SSH port must be between 1 and 65535."`
  - `55db22de95835682` (7838): `"Enter a backend host."`
  - `c6acf88eaa6bb6a3` (7839): `"Enter a pairing code."`
  - `52d8d9d6e2c07f51` (7840): `"Failed to connect SSH host."`
  - `6376c778fad07067` (7389): `"Enter a backend host and pairing code."`
  - `b9ef8b708adba03c` (7390): `"Use local SSH config, agent, and tunnels for the backend."`
  - `5cb52026e1ff75f1` (7395): `"SSH host or alias"` (field label or placeholder; usage not checked)
  - `3b10ff2dab001152` (7376) and `21dd63edce4ce9e5` (7377): success messages, "can now be reached over SSH" and "is ready over an SSH-managed tunnel."
- Other SSH strings:
  - `6d4c94c88b159c3f` (7993): `"user@host or SSH alias"`
  - `132e8b3bf51eaaf2` (7994): `"SSH config default"`
  - `28dc849a7db65cd8` (7999): `"SSH target"`
  - `3b4e21681f58e79f` (8000): `"SSH options"`
  - `3b20ef0670ae4b0b` (8042): `"Machine over SSH"`
  - `5f56e603cfa1d39e` (10976): `"Multiple hosts match this SSH destination. Select the environment to edit its hosts."`
  - `e305f798ec528d2f` (4393), `9ca43e8bca70373f` (4394), `3b6694c08c9f2258` (4397), `b0f02ddec2025ee5` (4398): OpenInPicker SSH route strings
  - `be40f211fbbc30c2` (5490), `525b4957642458df` (5491), `f76ea65218a25f9f` (5492), `cfbb06329c48922a` (5493), `1c26f62937f27d39` (5494): SSH verification and password prompt copy
  - `da5aa1c1c5cb3638` (702): `"Connection profile {connectionId} is not an SSH connection."`
  - `6f99299bcc321604` (878): device tool version text, which mentions "its SSH hosts"

Note: `ConnectionsSettings.logic.ts` contains the validation keys above (134, 172, 176), but the exact key-to-caller map for each key was not traced.

**Mobile (`apps/mobile/src/i18n/translations/en.json`)**

- `4a7775ae5fe46d1b` (5263): `[["feature"], " environments are only available in the desktop app."]`. This is the key used by the mobile gateway stub.
- `da5aa1c1c5cb3638` (3783) and `6f99299bcc321604` (3957): the same two strings as in web.
- No mobile key covers SSH errors, host requirements, or host validation.

**Mobile-nitro**: has `apps/mobile-nitro/src/i18n/messages.ts`, which was not checked for SSH keys. Its SSH unsupported message is hardcoded English (see question 2).

## 5. Client parity doc and the desktop ensure-ssh-environment flow

**`docs/internals/18_client-parity.md`**

- Clients listed at lines 7-9: web (wrapped by desktop), `apps/mobile`, and `apps/mobile-nitro`.
- Lines 13-19 list the only allowed reasons to skip a client:
  > "Desktop and web: Electron windows and pop-outs, desktop install and update flows, hover."
  > "Mobile (may skip web and desktop, never one of the two mobile clients): haptics, widgets, Live Activities, camera, swipe gestures, native navigation."
  > "Any client: it does not have the changed feature at all ..."
- Line 21: "A reason excuses only the omission it explains, and only the platform-bound piece."
- Line 23: "Only shortcuts for desktop-only features stay on web."
- Line 39: Surfaces section must have a line for web/desktop, `apps/mobile`, `apps/mobile-nitro`, `client-runtime`, and agents; "N/A", "deferred" and follow-up links are not reasons.
- The doc does not mention SSH, and it does not list SSH as desktop-only. Its only desktop-only examples are Electron windows and pop-outs, install and update flows, and hover.

**Flow touched by `ensure-ssh-environment`**

1. Renderer (web): `apps/web/src/connection/platform.ts` calls `bridge.ensureSshEnvironment` (lines 245, 368). The bridge is the desktop preload object (preload source not inspected, **unverified**).
2. IPC channel: `apps/desktop/src/ipc/channels.ts:76` defines `ENSURE_SSH_ENVIRONMENT_CHANNEL = "desktop:ensure-ssh-environment"`.
3. IPC handler: `apps/desktop/src/ipc/methods/sshEnvironment.ts:134-165`. It optionally uses `SshOnboardingClaims` (lines 36, 143-156) to track tunnel claims, and it converts a password-prompt cancellation into a result value.
4. Desktop service: `apps/desktop/src/ssh/DesktopSshEnvironment.ts:201-207` calls `manager.ensureEnvironment`, which is `SshTunnel.SshEnvironmentManager` in `packages/ssh`. It provides `SshPasswordPrompt` (lines 174-180, 205) and `DesktopSshPasswordPrompts` (`apps/desktop/src/ssh/DesktopSshPasswordPrompts.ts`).
5. After ensure, the renderer runs `fetchSshEnvironmentDescriptor`, `bootstrapSshBearerSession`, and `fetchSshSessionState` (`sshEnvironment.ts:187-230`) over a loopback HTTP base URL. These go through `withLoopbackSshApi` (lines 96-112), which calls `resolveLoopbackSshHttpBaseUrl`.
6. Client capability: `ClientCapabilities.SshEnvironmentGateway` is defined in client-runtime and referenced by `packages/client-runtime/src/connection/onboarding.ts`, `registry.ts`, and `resolver.ts`. Its definition file was not read (**unverified**). Web implements it at `apps/web/src/connection/platform.ts:495-544`. Mobile implements it as an unsupported stub at `apps/mobile/src/connection/platform.ts:144-170`, and mobile-nitro at `apps/mobile-nitro/src/connection/platform.ts:195-205`.
7. Also touched: the desktop `disconnectSshEnvironment` IPC (`sshEnvironment.ts:177-185`), `releaseSshTunnelClaim` (167-175), and `resolveSshPasswordPrompt` (232-243).

Client surfaces the desktop ensure flow touches at runtime: web/desktop renderer (through the bridge), the desktop main process (IPC, SSH manager, password prompts), and the remote server reached over the tunnel. Mobile and mobile-nitro only receive the unsupported stub.

## Unverified or not checked

- Runtime text of `SshCommandError`, the `SshLaunchError`/`SshPairingError` alternates at `tunnel.ts:1554, 1562, 1614, 1622`, and `SshReadinessError` at `tunnel.ts:1710`.
- Whether the Electron IPC prefix appears in real error text (the regex at `ConnectionsSettings.logic.ts:249-250` implies it).
- The preload bridge that exposes `ensureSshEnvironment` to the renderer.
- Where the `SshEnvironmentGateway` capability is defined in client-runtime.
- The `ssh: "terminal"` mapping in `apps/mobile/src/features/settings/EnvironmentRoutesSection.tsx:57`.
- Mobile-nitro i18n `messages.ts` for SSH keys.
- No repo-wide grep for Windows host support was run. This slice only read the specified sources.
