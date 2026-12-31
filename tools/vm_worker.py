"""Provision one AURA-only Debian VM on macOS using Lima's plain mode."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys

ROLES = ("qa", "drivetrain", "mapping")
ROOT = "https://github.com/chandra-prakash-khudia/aura-robotics-lab.git"
CODEX_VERSION = "0.177.4"

# Executed only in the dedicated guest, never on the Mac.
GUEST_SETUP = r'''
set -eu
role="$1"
ref="$2"
origin="$3"
version="$4"
case "$role" in qa|drivetrain|mapping) ;; *) exit 2;; esac

# Refuse shared host mounts or forwarded credentials before installing anything.
if findmnt -rn -o FSTYPE | grep -Eq '^(virtiofs|9p|fuse\.sshfs|fuse\.lima)$'; then
  echo "Refusing VM with host filesystem mounts" >&2; exit 3
fi
if [ -n "${SSH_AUTH_SOCK:-}" ]; then
  echo "Refusing forwarded SSH agent" >&2; exit 3
fi
echo "AURA VM: no host filesystem mounts or forwarded SSH agent detected"
# A failed smoke test need not download already installed dependencies again.
missing=0
for tool in git python3 node npm bwrap unshare; do
  command -v "$tool" >/dev/null 2>&1 || missing=1
done
if [ "$missing" = 1 ]; then
  sudo -n apt-get update
  sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates git python3 nodejs npm bubblewrap util-linux
fi

# The Lima SSH management user is not the agent. Create a separate non-sudo
# worker user matching the existing runner's paths.
if ! id node >/dev/null 2>&1; then
  sudo -n useradd --create-home --home-dir /home/node --shell /bin/bash node
fi
test "$(getent passwd node | cut -d: -f6)" = /home/node
test "$(id -u node)" -ne 0
if sudo -n -u node sudo -n true >/dev/null 2>&1; then
  echo "Refusing privileged worker user" >&2; exit 3
fi
sudo -n install -d -o node -g node -m 0700 /home/node/.codex /srv/aura-workers
sudo -n install -d -o root -g root -m 0755 /opt/aura
sudo -n install -d -o node -g node -m 0755 /opt/aura-template

# No host config, SSH keys, or API credentials enter the worker's environment.
worker() {
  sudo -n -u node env -i HOME=/home/node CODEX_HOME=/home/node/.codex PATH=/usr/local/bin:/usr/bin:/bin "$@"
}
if ! worker codex --version 2>/dev/null | grep -Fxq "codex-cli $version"; then
  sudo -n npm install --global --no-audit --no-fund "@openai/codex@$version"
fi
if [ ! -d /opt/aura-template/.git ]; then
  worker git init -q /opt/aura-template
  worker git -C /opt/aura-template remote add origin "$origin"
fi
test "$(worker git -C /opt/aura-template remote get-url origin)" = "$origin"
test -z "$(worker git -C /opt/aura-template status --porcelain)"
worker git -C /opt/aura-template fetch --depth 1 origin "$ref"
worker git -C /opt/aura-template checkout -q --detach FETCH_HEAD
if [ "$ref" != main ]; then
  test "$(worker git -C /opt/aura-template rev-parse HEAD)" = "$ref"
fi
sudo -n install -o root -g root -m 0555 /opt/aura-template/tools/workerctl.py /opt/aura/workerctl.py
sudo -n install -o root -g root -m 0555 /opt/aura-template/tools/container_worker.py /opt/aura/container_worker.py
sudo -n install -o root -g root -m 0555 /opt/aura-template/tools/vm_job.py /opt/aura/vm_job.py
sudo -n install -o root -g root -m 0555 /opt/aura-template/tools/oauth_worker.py /opt/aura/oauth_worker.py

# Preserve any prior role output rather than deleting it.
archive_role() {
  role_path="/srv/aura-workers/$role"
  # /srv/aura-workers is 0700 and owned by node. The Lima management user
  # cannot even test -e inside it; all existence checks must run as node.
  if worker test -e "$role_path" || worker test -L "$role_path"; then
    worker test -d "$role_path"
    if worker test -L "$role_path"; then
      echo "Refusing symlink in worker checkout path" >&2; exit 3
    fi
    archive="$(worker mktemp -d "$role_path-archive-XXXXXXXX")"
    worker mv -- "$role_path" "$archive/checkout"
    echo "Preserved previous $role checkout"
  fi
}
archive_role
# Native Linux user namespaces must work. Do not change kernel security settings.
worker unshare --user --map-root-user /bin/true
# Existing smoke test checks Codex itself, outside-write denial, dry-run, and engine.
worker python3 /opt/aura/container_worker.py smoke "$role"
archive_role
sudo -n touch "/opt/aura/smoke-passed-$role"
echo "AURA VM ready: $role (no credential used)"
'''


def start_args(worker):
    return ["limactl", "start", "--tty=false", "--name=aura-" + worker,
            "--vm-type=vz", "--plain", "--mount-none", "--containerd=none",
            "--cpus=2", "--memory=2", "--disk=15",
            "--set=.ssh.forwardAgent = false | .ssh.loadDotSSHPubKeys = false",
            "template:debian-13"]


def shell_args(worker, ref):
    return ["limactl", "shell", "--tty=false", "--preserve-env=false",
            "--workdir=/tmp", "aura-" + worker, "/bin/bash", "-s", "--",
            worker, ref, ROOT, CODEX_VERSION]


def check_lima_home(path):
    path.mkdir(mode=0o700, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise RuntimeError("unsafe dedicated Lima directory")


def main(argv=None):
    p = argparse.ArgumentParser(allow_abbrev=False, description=__doc__)
    p.add_argument("--worker", choices=ROLES, required=True)
    p.add_argument("--ref", default="main")
    p.add_argument("--plan", action="store_true", help="Show command without creating anything")
    p.add_argument("--keep-running", action="store_true", help="Keep provisioned VM running")
    a = p.parse_args(argv)
    if a.ref != "main" and not re.fullmatch(r"[0-9a-f]{40}", a.ref):
        p.error("Use main or exact AURA commit SHA")
    if a.plan:
        print(json.dumps({"start": start_args(a.worker), "guest": shell_args(a.worker, a.ref)}))
        return 0
    if sys.platform != "darwin" or not shutil.which("limactl"):
        print("Install Lima using: brew install lima (macOS)", file=sys.stderr)
        return 1
    # Completely separate from existing Lima VMs and SSH configuration.
    home = Path.home() / ".lima-aura"
    name = "aura-" + a.worker
    marker = home / (name + ".managed")
    env = {"PATH": os.environ.get("PATH", "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"),
           "HOME": str(Path.home()), "LIMA_HOME": str(home)}
    try:
        check_lima_home(home)
        if (home / name).exists():
            if not marker.is_file() or marker.is_symlink():
                raise RuntimeError("refusing an instance not created by AURA")
            subprocess.run(["limactl", "start", "--tty=false", name], env=env, check=True)
        else:
            if marker.exists():
                raise RuntimeError("unexpected AURA instance marker")
            subprocess.run(start_args(a.worker), env=env, check=True)
            fd = os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            os.close(fd)
        subprocess.run(shell_args(a.worker, a.ref), input=GUEST_SETUP, text=True, env=env, check=True)
        if not a.keep_running:
            subprocess.run(["limactl", "stop", name], env=env, check=True)
        print(json.dumps({"worker": a.worker, "status": "isolated_vm_ready",
                          "running": a.keep_running}))
        return 0
    except (RuntimeError, OSError, subprocess.CalledProcessError) as exc:
        print("VM provisioning failed; no credential was used. Do not relax isolation.",
              file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
