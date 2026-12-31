"""Guest boundary for narrowly scoped AURA bridge jobs; stdin only."""
import argparse
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

import container_worker

ROLES = container_worker.ROLES
MODEL = "gpt-6.3-astra"
MAX_JOB = 65536
MAX_PATCH = 2 * 1024 * 1024


def validate_job(job, role):
    if not isinstance(job, dict) or set(job) != {"id", "worker", "kind", "task", "timeout", "model"}:
        raise ValueError("invalid job fields")
    if job["worker"] != role or role not in ROLES:
        raise ValueError("wrong worker")
    if not isinstance(job["id"], str) or not re.fullmatch(r"[0-9a-f]{32}", job["id"]):
        raise ValueError("invalid job id")
    if job["model"] != MODEL or job["kind"] not in ("smoke", "task"):
        raise ValueError("unsupported model or job kind")
    if type(job["timeout"]) is not int or not 60 <= job["timeout"] <= 3600:
        raise ValueError("invalid timeout")
    if not isinstance(job["task"], str) or len(job["task"]) > 32000 or "\0" in job["task"]:
        raise ValueError("invalid non-secret task")
    if job["kind"] == "task" and not job["task"].strip():
        raise ValueError("empty task")
    if job["kind"] == "smoke" and job["task"]:
        raise ValueError("smoke must not contain a prompt")
    return job


def archive_role(role, root=container_worker.ROOT):
    path = root / role
    if path.is_symlink():
        raise RuntimeError("unsafe worker path")
    if path.exists():
        if not path.is_dir():
            raise RuntimeError("invalid worker directory")
        archive = Path(tempfile.mkdtemp(prefix=role + "-archive-", dir=root))
        path.rename(archive / "checkout")


def export_patch(role):
    folder = container_worker.ROOT / role
    if folder.is_symlink() or not folder.is_dir():
        raise RuntimeError("unsafe review directory")
    path = folder / "review.patch"
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        info = os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_PATCH:
            raise RuntimeError("invalid review patch")
        sys.stdout.buffer.write(f.read(MAX_PATCH + 1))


def main(argv=None):
    p = argparse.ArgumentParser(allow_abbrev=False)
    p.add_argument("mode", choices=("run", "export", "login-oauth", "run-oauth"))
    p.add_argument("worker", choices=ROLES)
    p.add_argument("--workspace-id")
    p.add_argument("--account")
    a = p.parse_args(argv)
    try:
        marker = Path("/opt/aura") / ("smoke-passed-" + a.worker)
        if not marker.is_file() or marker.is_symlink() or marker.stat().st_uid != 0:
            raise RuntimeError("VM has no approved role preflight marker")
        if a.mode == "export":
            export_patch(a.worker)
            return 0
        if a.mode in ("login-oauth", "run-oauth"):
            import oauth_worker
            oauth_worker.validate_identity(a.workspace_id, a.account)
        if a.mode == "login-oauth":
            archive_role(a.worker)
            oauth_worker.login(a.worker, a.workspace_id, a.account)
            archive_role(a.worker)
            return 0
        line = sys.stdin.readline(MAX_JOB + 1)
        if len(line) > MAX_JOB or not line.endswith("\n"):
            raise ValueError("invalid job envelope")
        job = validate_job(json.loads(line), a.worker)
        archive_role(a.worker)
        commit = subprocess.check_output(["git", "-C", str(container_worker.TEMPLATE),
                                          "rev-parse", "HEAD"], text=True).strip()
        if not re.fullmatch(r"[0-9a-f]{40}", commit):
            raise RuntimeError("invalid template commit")
        print(json.dumps({"worker": a.worker, "stage": "base_commit", "commit": commit}), flush=True)
        if job["kind"] == "smoke":
            return container_worker.main(["smoke", a.worker])
        if a.mode == "run-oauth":
            work = container_worker.checkout(a.worker)
            container_worker.smoke(a.worker, work)
            return oauth_worker.dispatch(a.worker, job, work, a.workspace_id, a.account)
        # The next stdin line is the designated token. container_worker reads it
        # only after the actual sandbox and regression smoke checks complete.
        return container_worker.main(["dispatch", a.worker,
                                       "--task", job["task"], "--model", MODEL,
                                       "--timeout", str(job["timeout"])])
    except (ValueError, OSError, RuntimeError, subprocess.SubprocessError):
        # Never relay input contents, args, environment or authenticated errors.
        print(json.dumps({"worker": a.worker, "status": "bridge_guest_failed"}), flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
