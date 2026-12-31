"""Local, role-bound AURA job queue and user-started VM broker."""
import argparse
import base64
import getpass
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
import uuid
import warnings

from vm_job import ROLES, MODEL, MAX_JOB, MAX_PATCH, validate_job
from oauth_worker import validate_identity

HERE = Path(__file__).resolve().parent
QUEUE = HERE.parent.parent / "aura-worker-bridge"
POLL_SECONDS = 2
# Only known preflight statuses make it into host results (no raw CLI logs).
STATUSES = {"dry_run", "started", "cli_ok", "cli_failed", "timeout", "interrupted",
            "runner_error", "runner_failed", "isolated_smoke_passed",
            "review_patch_ready", "bridge_guest_failed", "oauth_identity_verified"}
STAGES = {"base_commit", "checkout_start", "checkout_ready",
          "codex_home_ready", "sandbox_probe_passed", "checkout", "smoke", "dispatch",
          "oauth_read_denial_passed", "oauth_probe_failed"}


def private_dir(path):
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise RuntimeError("unsafe bridge directory")
    return path


def lanes(role):
    if role not in ROLES:
        raise ValueError("invalid role")
    root = private_dir(QUEUE)
    lane = private_dir(root / role)
    return lane, private_dir(lane / "inbox"), private_dir(lane / "running"), private_dir(lane / "results")


def write_private(path, data):
    temp = path.parent / (".tmp-" + uuid.uuid4().hex)
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        # Atomic publication; do not overwrite an existing job/result.
        os.link(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def submit(role, kind, task="", timeout=900):
    _, inbox, _, _ = lanes(role)
    job = validate_job({"id": uuid.uuid4().hex, "worker": role,
                        "kind": kind, "task": task, "timeout": timeout, "model": MODEL}, role)
    data = (json.dumps(job, ensure_ascii=False) + "\n").encode()
    if len(data) > MAX_JOB:
        raise ValueError("job envelope exceeds limit")
    write_private(inbox / (job["id"] + ".json"), data)
    return job["id"]


def read_job(path, role):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        info = os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or info.st_size > MAX_JOB:
            raise ValueError("unsafe job file")
        job = validate_job(json.loads(f.read(MAX_JOB + 1)), role)
    if path.name != job["id"] + ".json":
        raise ValueError("job id mismatch")
    return job


def guest_args(role, mode, oauth=None):
    # No model task, secret, path or arbitrary shell command from the queue
    # can become a host argument. The only invoked executable inside the VM
    # is the fixed guest wrapper, as the dedicated unprivileged worker.
    args = ["limactl", "shell", "--tty=false", "--preserve-env=false",
            "--workdir=/tmp", "aura-" + role, "sudo", "-n", "-u", "node",
            "env", "-i", "HOME=/home/node", "CODEX_HOME=/home/node/.codex",
            "PATH=/usr/local/bin:/usr/bin:/bin", "python3", "/opt/aura/vm_job.py", mode, role]
    if mode in ("login-oauth", "run-oauth"):
        if not oauth:
            raise ValueError("missing role identity")
        validate_identity(*oauth)
        args += ["--workspace-id", oauth[0], "--account", oauth[1]]
    return args


def host_env():
    return {"PATH": os.environ.get("PATH", "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"),
            "HOME": str(Path.home()), "LIMA_HOME": str(Path.home() / ".lima-aura")}


def safe_events(output, role):
    events = []
    for line in output.splitlines():
        try:
            x = json.loads(line)
        except (ValueError, UnicodeError):
            continue
        if not isinstance(x, dict) or x.get("worker") != role:
            continue
        event = {}
        if isinstance(x.get("status"), str) and x["status"] in STATUSES:
            event["status"] = x["status"]
        if isinstance(x.get("stage"), str) and x["stage"] in STAGES:
            event["stage"] = x["stage"]
        commit = x.get("commit")
        if event.get("stage") == "base_commit" and isinstance(commit, str) and re.fullmatch(r"[0-9a-f]{40}", commit):
            event["commit"] = commit
        for key in ("exit_code", "errno"):
            if type(x.get(key)) is int:
                event[key] = x[key]
        if event:
            events.append(event)
    return events[-30:]


def run_job(job, token, results, oauth=None):
    role = job["worker"]
    if job["kind"] == "task" and not token and not oauth:
        return {"status": "live_not_enabled", "exit_code": 3}
    if token and token in job["task"]:
        return {"status": "credential_in_task", "exit_code": 3}
    payload = json.dumps(job, ensure_ascii=False).encode() + b"\n"
    if job["kind"] == "task" and not oauth:
        payload += token.encode() + b"\n"
    try:
        proc = subprocess.run(guest_args(role, "run-oauth" if oauth else "run", oauth), input=payload, capture_output=True,
                              env=host_env(), timeout=job["timeout"] + 180)
    except subprocess.TimeoutExpired:
        # Guest state is uncertain. Caller must stop the broker/VM.
        return {"status": "host_timeout", "exit_code": 124}
    events = safe_events(proc.stdout, role)
    result = {"status": "completed" if proc.returncode == 0 else "failed",
              "exit_code": proc.returncode, "events": events}
    if proc.returncode == 0 and not any(e.get("status") == "isolated_smoke_passed" for e in events):
        return {"status": "preflight_unverified", "exit_code": 4, "events": events}
    if job["kind"] == "task" and proc.returncode == 0:
        if oauth and (not any(e.get("stage") == "oauth_read_denial_passed" for e in events)
                      or not any(e.get("status") == "oauth_identity_verified" for e in events)):
            return {"status": "oauth_preflight_unverified", "exit_code": 4, "events": events}
        if not any(e.get("status") == "review_patch_ready" for e in events):
            return {"status": "missing_patch", "exit_code": 4, "events": events}
        export = subprocess.run(guest_args(role, "export"), capture_output=True,
                                env=host_env(), timeout=30)
        patch = export.stdout
        secret = token.encode() if token else None
        if export.returncode or len(patch) > MAX_PATCH or (secret and any(
                value in patch for value in (secret, base64.b64encode(secret), secret.hex().encode()))):
            return {"status": "patch_rejected", "exit_code": 4, "events": events}
        filename = job["id"] + ".patch"
        write_private(results / filename, patch)
        result["review_patch"] = filename
    return result


def serve(role, live=False, once=False, oauth=None):
    lane, inbox, running, results = lanes(role)
    lock = lane / "broker.lock"
    fd = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.close(fd)
    token = None
    ready = False
    try:
        # Uses only existing role-specific VM or provisions a new approved lane.
        subprocess.run([sys.executable, str(HERE / "vm_worker.py"), "--worker", role,
                        "--keep-running"], check=True, env=host_env())
        ready = True
        if oauth:
            if not sys.stdin.isatty():
                raise ValueError("device sign-in requires interactive terminal")
            subprocess.run(guest_args(role, "login-oauth", oauth), check=True, env=host_env(), timeout=1100)
        elif live:
            if not sys.stdin.isatty():
                raise ValueError("live approval requires an interactive terminal")
            with warnings.catch_warnings():
                warnings.simplefilter("error", getpass.GetPassWarning)
                token = getpass.getpass(f"Paste {role} Codex-scoped access token (hidden; memory only): ")
            if not token or len(token) > 4096 or any(c.isspace() for c in token):
                raise ValueError("invalid scoped credential")
        print(f"AURA bridge ready: {role} ({'OAuth + smoke' if oauth else 'live + smoke' if live else 'smoke only'})", flush=True)
        while True:
            for path in sorted(inbox.glob("*.json")):
                try:
                    job = read_job(path, role)
                except (ValueError, OSError):
                    # Do not execute or expose invalid job content.
                    print("Rejected invalid job file", flush=True)
                    continue
                if job["kind"] == "task" and not live and not oauth:
                    continue
                active = running / path.name
                result_path = results / path.name
                if active.exists() or result_path.exists():
                    continue
                path.rename(active)
                try:
                    result = run_job(job, token, results, oauth)
                except (OSError, RuntimeError, subprocess.SubprocessError):
                    result = {"status": "bridge_failed", "exit_code": 4}
                result.update({"id": job["id"], "worker": role})
                write_private(result_path, (json.dumps(result) + "\n").encode())
                print(json.dumps({"id": job["id"], "worker": role, "status": result["status"]}), flush=True)
                if result["status"] == "host_timeout" or (job["kind"] == "task" and result["exit_code"] != 0):
                    return 1
                if once:
                    return result["exit_code"]
            time.sleep(POLL_SECONDS)
    finally:
        token = None
        # Stop only the runner's dedicated VM; no other processes or accounts.
        try:
            if ready:
                subprocess.run(["limactl", "stop", "aura-" + role], env=host_env(),
                               check=False, timeout=60)
        except (OSError, subprocess.SubprocessError):
            pass
        lock.unlink(missing_ok=True)


def main(argv=None):
    p = argparse.ArgumentParser(allow_abbrev=False, description=__doc__)
    p.add_argument("action", choices=("submit", "serve"))
    p.add_argument("--worker", choices=ROLES, required=True)
    p.add_argument("--kind", choices=("smoke", "task"), default="smoke")
    p.add_argument("--task", default="")
    p.add_argument("--timeout", type=int, default=900)
    auth = p.add_mutually_exclusive_group()
    auth.add_argument("--live", action="store_true")
    auth.add_argument("--device-auth", action="store_true")
    p.add_argument("--workspace-id")
    p.add_argument("--account")
    p.add_argument("--once", action="store_true")
    a = p.parse_args(argv)
    try:
        if a.action == "submit":
            print(json.dumps({"job_id": submit(a.worker, a.kind, a.task, a.timeout)}))
            return 0
        oauth = None
        if a.device_auth:
            validate_identity(a.workspace_id, a.account)
            oauth = (a.workspace_id, a.account)
        elif a.workspace_id or a.account:
            raise ValueError("identity flags require device auth")
        return serve(a.worker, a.live, a.once, oauth)
    except KeyboardInterrupt:
        return 130
    except (OSError, ValueError, RuntimeError, getpass.GetPassWarning, subprocess.SubprocessError):
        print("Bridge stopped; no credential or raw subprocess output returned.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
