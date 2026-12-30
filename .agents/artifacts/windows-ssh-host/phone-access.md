# Reaching the Windows SSH host from a phone

Written 2026-12-30. Source: `docs/user/remote-access.md` only. Nothing below was tried on the devbox.

## Why it does not work today

- **The SSH environment lives on the desktop.** Desktop-managed SSH holds the tunnel from the PC to the VM.
- **The VM's server listens only on `127.0.0.1:3773`.** The phone has no route to it.
- **Unconfirmed:** whether the mobile app can open SSH routes by itself. The docs list SSH among route kinds but describe desktop-managed SSH only for Linux and macOS hosts.

## Options

| Option                              | How                                                                                                                                                                  | Trade-off                                                                                                                                                                                    |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tailscale (recommended)             | Put the VM and the phone on one tailnet. On the VM run `t3 serve --tailscale-serve`, or turn on **Settings → Sharing & access → Tailscale HTTPS** on a desktop host. | No T3 relay in the path. Not checked: whether the Windows VM and this server support it, or whether Tailscale is allowed on a work machine.                                                  |
| T3 Connect                          | On the VM run `t3 up` and complete the sign-in link, then sign in to the same account on the phone.                                                                  | Works through T3's relay without opening ports. It is the T3-operated service that sends relay traces, so it conflicts with the telemetry-off setup in [telemetry-off.md](telemetry-off.md). |
| Remote link (host and pairing code) | Make the server reachable from the phone over a public or VPN address.                                                                                               | The launcher binds `127.0.0.1` today, so this needs a launcher change. Not advised.                                                                                                          |

## Open items

- Find what `t3 serve --tailscale-serve` needs on a Windows host and whether the SSH launcher would have to change. This would be new work on this branch, so it needs a decision first.
- Check the Medius security policy before exposing the VM beyond SSH.
- A phase 3 docs item already exists: `remote-access.md` should name Windows hosts. See [run.md](run.md).
