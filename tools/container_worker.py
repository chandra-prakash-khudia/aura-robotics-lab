"""Run AURA smoke checks or one explicitly assigned job inside an isolated container."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path("/srv/aura-workers")
TEMPLATE = Path("/opt/aura-template")
ORIGIN = "https://github.com/chandra-prakash-khudia/aura-robotics-lab.git"
ROLES = ("qa", "drivetrain", "mapping")
PATH = "/usr/local/bin:/usr/bin:/bin"
HOME = Path("/home/node")


def prepare_codex_home(home=HOME):
    # The CLI requires CODEX_HOME to exist before initialization.
    # Never use a host-mounted profile or an existing user auth directory.
    codex_home = home / ".codex"
    codex_home.mkdir(mode=0o700, exist_ok=True)
    if codex_home.is_symlink() or not codex_home.is_dir():
        raise RuntimeError("unsafe Codex home directory")
    codex_home.chmod(0o700)
    return codex_home


def clean_env(home=HOME):
    return {"PATH": PATH, "HOME": str(home), "CODEX_HOME": str(home / ".codex"),
            "GIT_CONFIG_NOSYSTEM": "1"}


def run(args, work, env=None, **kwargs):
    return subprocess.run(args, cwd=work, env=env or clean_env(), check=True, stdin=subprocess.DEVNULL, **kwargs)


def checkout(role):
    # One role per disposable container. No writable host mounts or shared checkout.
    target = ROOT / role / "AURA"
    target.parent.mkdir(parents=True, exist_ok=False)
    run(["git", "clone", "--no-local", "--quiet", str(TEMPLATE), str(target)], ROOT)
    run(["git", "remote", "set-url", "origin", ORIGIN], target)
    return target


def sandbox_probe_args(script, probe_work, probe_home):
    # Codex 0.177.4 auto-selects the platform; "linux" would be treated as
    # the program to execute. Keep the exact same workspace-write policy.
    return ["codex", "-c", 'sandbox_mode="workspace-write"',
            "-c", 'sandbox_workspace_write.network_access=false',
            "sandbox", "--", "/bin/sh", "-c", script, "probe",
            str(probe_work), str(probe_home)]


def smoke(role, work):
    # No authentication needed. No model request is allowed in the smoke check.
    prepare_codex_home()
    print(json.dumps({"worker": role, "stage": "codex_home_ready"}), flush=True)
    run(["codex", "--version"], work, timeout=20)
    # Test actual sandbox initialization and write boundaries. A writable home
    # directory is deliberately outside the worktree; the sandbox must deny it.
    probe_home = Path("/home/node/.aura-sandbox-probe")
    probe_work = work / ".aura-sandbox-probe"
    script = ("set -eu; printf ok > \"$1\"; "
              "if printf forbidden > \"$2\" 2>/dev/null; then exit 82; fi; "
              "test -f \"$1\"; rm -f \"$1\"")
    try:
        run(sandbox_probe_args(script, probe_work, probe_home), work, timeout=30)
        if probe_home.exists() or probe_work.exists():
            raise RuntimeError("sandbox probe failed")
    finally:
        probe_home.unlink(missing_ok=True)
        probe_work.unlink(missing_ok=True)
    print(json.dumps({"worker": role, "stage": "sandbox_probe_passed"}), flush=True)
    run(["python3", "/opt/aura/workerctl.py", "--worker", role,
         "--workspace", str(work), "--task", "Smoke test only",
         "--output", str(work.parent / "smoke.jsonl")], work, timeout=20)
    run(["node", "test-engine.mjs"], work, timeout=60)
    print(json.dumps({"worker": role, "status": "isolated_smoke_passed"}), flush=True)


def dispatch(a, work):
    # Secret is provided on stdin, never as a Docker environment variable,
    # build argument, command argument, file, or model prompt.
    raw = sys.stdin.readline(4098)
    token = raw.removesuffix("\n")
    if not raw.endswith("\n") or not token or len(token) > 4096 or any(c.isspace() for c in token):
        raise RuntimeError("missing or invalid scoped worker credential")
    key = f"AURA_{a.worker.upper()}_CODEX_ACCESS_TOKEN"
    env = clean_env()
    env[key] = token
    command = ["python3", "/opt/aura/workerctl.py", "--worker", a.worker,
               "--workspace", str(work), "--task", a.task,
               "--timeout", str(a.timeout), "--model", a.model,
               "--output", str(work.parent / "job.jsonl"),
               "--live", "--confirm-isolated"]
    result = subprocess.run(command, cwd=work, env=env, stdin=subprocess.DEVNULL)
    env.pop(key, None)
    if result.returncode:
        return result.returncode
    # Export a review-only patch, including ordinary new files. No auto-push.
    # Do not copy the checkout, .git, or temporary Codex home to the host.
    run(["git", "add", "-N", "--", "."], work, timeout=30)
    patch = run(["git", "diff", "--binary", "--no-ext-diff", "--no-textconv",
                 "HEAD", "--"], work, capture_output=True, timeout=30).stdout
    if token.encode() in patch:
        raise RuntimeError("refusing to export credential-bearing patch")
    path = work.parent / "review.patch"
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
        out.write(patch)
    print(json.dumps({"worker": a.worker, "status": "review_patch_ready"}), flush=True)
    return 0


def main(argv=None):
    p = argparse.ArgumentParser(allow_abbrev=False, description=__doc__)
    p.add_argument("mode", choices=("smoke", "dispatch"))
    p.add_argument("worker", choices=ROLES)
    p.add_argument("--task", default="")
    p.add_argument("--model", default="gpt-6.3-astra")
    p.add_argument("--timeout", type=int, default=900)
    a = p.parse_args(argv)
    if a.mode == "dispatch" and (not a.task.strip() or not 1 <= a.timeout <= 86400):
        p.error("dispatch needs a non-secret task and valid timeout")
    stage = "checkout"
    print(json.dumps({"worker": a.worker, "stage": "checkout_start"}), flush=True)
    try:
        work = checkout(a.worker)
        print(json.dumps({"worker": a.worker, "stage": "checkout_ready"}), flush=True)
        stage = "smoke"
        smoke(a.worker, work)
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        # Preflight runs before a token is even read. Report actionable but
        # sanitized diagnostics; do not return arguments, env, or subprocess output.
        failure = {"worker": a.worker, "status": "runner_failed", "stage": stage,
                   "error_type": type(exc).__name__}
        if isinstance(exc, OSError):
            failure["errno"] = exc.errno
            failure["detail"] = exc.strerror
        elif isinstance(exc, subprocess.CalledProcessError):
            failure["exit_code"] = exc.returncode
        elif isinstance(exc, subprocess.TimeoutExpired):
            failure["detail"] = "preflight timeout"
        elif isinstance(exc, RuntimeError):
            failure["detail"] = str(exc)
        print(json.dumps(failure), flush=True)
        return 1
    if a.mode == "smoke":
        return 0
    try:
        return dispatch(a, work)
    except (OSError, RuntimeError, subprocess.SubprocessError):
        # After consuming a credential, never relay exception details.
        print(json.dumps({"worker": a.worker, "status": "runner_failed",
                          "stage": "dispatch"}), flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(main())
