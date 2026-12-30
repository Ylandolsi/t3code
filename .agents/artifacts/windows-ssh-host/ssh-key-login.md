# Key-based SSH login, so T3 stops asking for the password

Written 2026-12-30. Placeholders: `<vm-host>`, `<vm-user>`. Sources: a search of `apps/desktop/src/ssh/DesktopSshPasswordPrompts.ts` for password persistence (none found), and the earlier live trace. Not every code path was traced.

## Why the prompt comes back

- T3 first tries SSH non-interactively (`BatchMode=yes`). If that fails it asks for the password and uses it for that connection only.
- The password is held in memory. It is not saved anywhere, so every restart or rebuild of the app asks again. This is expected, not a bug.
- If the VM accepts your key, the non-interactive attempt succeeds and T3 never prompts.

## Steps

1. **On your PC, make a key** (skip if you already have one):

   ```powershell
   ssh-keygen -t ed25519 -f $env:USERPROFILE\.ssh\id_ed25519_vm
   ```

2. **Copy the public key to the VM.** If `<vm-user>` is an administrator, Windows OpenSSH reads `C:\ProgramData\ssh\administrators_authorized_keys` and ignores `~\.ssh\authorized_keys`. On the VM, in an administrator PowerShell:

   ```powershell
   Add-Content C:\ProgramData\ssh\administrators_authorized_keys "<contents of id_ed25519_vm.pub>"
   icacls C:\ProgramData\ssh\administrators_authorized_keys /inheritance:r /grant "Administrators:F" /grant "SYSTEM:F"
   ```

   The permissions step matters: sshd ignores the file if other users can write to it. For a non-administrator user, append the key to `%USERPROFILE%\.ssh\authorized_keys` instead.

3. **Tell ssh which key to use.** Add this to `~/.ssh/config` on your PC, then use `vm-squad76` as the host in Add Environment:

   ```
   Host vm-squad76
     HostName <vm-host>
     User <vm-user>
     IdentityFile ~/.ssh/id_ed25519_vm
   ```

4. **Test it before using it in T3.** This should print `ok` with no password prompt:

   ```powershell
   ssh -o BatchMode=yes vm-squad76 "echo ok"
   ```

## Notes

- Check the Medius policy before adding a key to a work VM.
- A passphrase on the key moves the prompt to the passphrase. Use `ssh-agent` if you set one.
- The hosts file, firewall and telemetry settings are separate; see [telemetry-off.md](telemetry-off.md).
