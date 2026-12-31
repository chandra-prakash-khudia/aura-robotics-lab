# Dedicated VM worker runner

Docker Desktop successfully built the worker image but blocked Bubblewrap's nested user namespaces. The runner must not disable Codex's Linux sandbox, grant `SYS_ADMIN`, use privileged containers, change Docker security settings, or alter kernel restrictions.

For Apple Silicon macOS, use **Lima's plain Debian 13 virtual machine** instead. Lima's plain mode disables host filesystem mounts, dynamic port forwarding, the built-in container engine, and SSH agent forwarding. AURA creates its own private Lima directory (`~/.lima-aura`), independent of other VMs. All provisioning is performed inside the guest; only the public AURA repository and its original code enter the VM. A separate non-sudo user runs Codex.

## One-time setup

Install Lima from the official Homebrew formula and run, from the AURA checkout:

```sh
brew install lima
python3 tools/vm_worker.py --worker qa
```

No model account, token, private file mount, or Docker daemon is needed for this test. The first run downloads Debian and the official Codex CLI; it may take several minutes. The VM uses two CPUs, 2 GiB RAM and a 15 GiB virtual disk. Its memory is released when the tool stops the VM after a passed smoke test. Add `--keep-running` only when needed. Separate role-specific VMs may be provisioned for `drivetrain` and `mapping`; on an 8 GiB laptop avoid running all three concurrently until memory usage is measured.

The VM provisioning script:

1. Verifies no shared host filesystem mounts or forwarded SSH agent are present.
2. Installs Git, Python, Node, Bubblewrap and the pinned official Codex CLI.
3. Creates a separate unprivileged worker account in the guest.
4. Clones only public AURA and installs the runner at fixed guest paths.
5. Tests unprivileged Linux namespaces and executes the existing Codex sandbox smoke check. This includes validating writes inside AURA, denying writes outside AURA, dry-run dispatcher validation and engine regression.
6. Preserves any earlier role job directory via an archive, records readiness, and stops the named VM unless requested otherwise.

Expected final output:

```json
{"worker": "qa", "status": "isolated_vm_ready", "running": false}
```

Use `--plan` for an offline preview. If Lima, namespaces or the sandbox fails, stop; do not relax the security boundary. This implementation was tested offline with mock host commands and guest shell syntax, but a real VM build and Linux sandbox smoke test remain to be verified on the Mac. No token is created or consumed.

After the credential-free VM smoke test passes, use the existing [Worker Control](WORKERCTL.md) within the dedicated guest. A remote execution channel and selected identity's secure secret injection are still needed for live dispatch. Never paste a token into ChatGPT or GitHub.

Official references: [Lima installation](https://lima-vm.io/docs/installation/), [plain mode](https://lima-vm.io/docs/config/plain/), [macOS VZ](https://lima-vm.io/docs/config/vmtype/vz/), [Codex approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security).
