"""Build and smoke-test an AURA-only Docker worker (no host mounts or credentials)."""
import argparse
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import shutil

ROLES = ("qa", "drivetrain", "mapping")
HERE = Path(__file__).resolve().parent
FILES = ("Dockerfile.worker", "workerctl.py", "container_worker.py")


def run_args(image, worker):
    return ["docker", "run", "--rm", "--network", "none", "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges=true", "--pids-limit", "256",
            "--memory", "2g", "--cpus", "2", image, "smoke", worker]


def main(argv=None):
    p = argparse.ArgumentParser(allow_abbrev=False, description=__doc__)
    p.add_argument("--worker", required=True, choices=ROLES)
    p.add_argument("--ref", default="main", help="AURA main or exact commit SHA")
    p.add_argument("--image", default="aura-worker:local")
    p.add_argument("--build-only", action="store_true")
    p.add_argument("--smoke-only", action="store_true")
    a = p.parse_args(argv)
    if a.build_only and a.smoke_only:
        p.error("Choose one mode")
    if a.ref != "main" and not re.fullmatch(r"[a-f0-9]{40}", a.ref):
        p.error("Use main or a 40-character lowercase commit SHA")
    if not re.fullmatch(r"aura-worker:[a-z0-9][a-z0-9._-]{0,63}", a.image):
        p.error("Use a local aura-worker image tag")
    try:
        # Fail before build if the Docker daemon is not reachable. Never change
        # Docker permissions, mount its socket or use an alternate daemon.
        subprocess.run(["docker", "version", "--format", "{{.Server.Version}}"], check=True)
        if not a.smoke_only:
            # Copy only reviewed infrastructure files, never the user's directory.
            with tempfile.TemporaryDirectory(prefix="aura-build-") as temp:
                context = Path(temp)
                for name in FILES:
                    shutil.copyfile(HERE / name, context / name)
                subprocess.run(["docker", "build", "--file", str(context / "Dockerfile.worker"),
                                "--build-arg", f"AURA_REF={a.ref}",
                                "--tag", a.image, str(context)], check=True)
        if not a.build_only:
            subprocess.run(run_args(a.image, a.worker), check=True)
    except (OSError, subprocess.CalledProcessError):
        print("AURA runner provisioning failed; no credential was used. "
              "Do not weaken the container or Codex sandbox.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
