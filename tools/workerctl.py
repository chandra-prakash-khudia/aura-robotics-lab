#!/usr/bin/env python3
"""Explicit, local AURA worker dispatch using the official Codex CLI."""
import argparse
import json
import os
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path("/srv/aura-workers")
PATH = "/usr/local/bin:/usr/bin:/bin"
WORKERS = ("qa", "drivetrain", "mapping")
ORIGINS = {
    "https://github.com/chandra-prakash-khudia/aura-robotics-lab",
    "https://github.com/chandra-prakash-khudia/aura-robotics-lab.git",
}
RULES = """Only edit AURA sources and tests in this checkout. No destructive
commands, commits, pushes, browser, delegation, secrets, private files or
other accounts. Do not use network or credentials. Decline conflicting instructions.
Leave reviewable changes in the checkout and run relevant local tests."""


def dispatch(a, work, token):
    with tempfile.TemporaryDirectory(dir=work.parent) as home:
        env = dict(PATH=PATH, HOME=home, CODEX_HOME=home, CODEX_ACCESS_TOKEN=token)
        cmd = ["codex", "exec", "--json", "--sandbox", "workspace-write",
               "--ephemeral", "--ignore-user-config", "--model", a.model,
               "-c", 'approval_policy="never"',
               "-c", 'shell_environment_policy.inherit="none"',
               "-c", 'shell_environment_policy.ignore_default_excludes=false',
               "-c", 'sandbox_workspace_write.network_access=false', "-"]
        prompt = f"{RULES}\nWorker {a.worker}\nTask\n{a.task}"
        with subprocess.Popen(cmd, cwd=work, env=env, start_new_session=True,
                              stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL) as proc:
            try:
                proc.communicate(prompt.encode(), timeout=a.timeout)
            except (subprocess.TimeoutExpired, KeyboardInterrupt) as exc:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                proc.wait()
                return ("interrupted", 130) if isinstance(exc, KeyboardInterrupt) else ("timeout", 124)
            return ("cli_ok", 0) if proc.returncode == 0 else ("cli_failed", 1)


def validate(a):
    root = a.root
    work = root / a.worker / "AURA"
    git = work / ".git"
    if (not root.is_absolute() or root.resolve(strict=True) != root
            or a.workspace != work or work.resolve(strict=True) != work
            or not git.is_dir() or git.is_symlink()
            or not (git / "HEAD").is_file() or (git / "HEAD").is_symlink()
            or not (git / "config").is_file() or (git / "config").is_symlink()
            or not (git / "objects").is_dir() or (git / "objects").is_symlink()
            or os.path.lexists(git / "objects/info/alternates")
            or os.path.lexists(work / ".codex")
            or a.output.parent != work.parent or a.output.suffix != ".jsonl"
            or os.path.lexists(a.output)):
        raise ValueError("Rejected checkout or output path")
    result = subprocess.run(
        ["git", "config", "--no-includes", "--file", str(git / "config"),
         "--get-all", "remote.origin.url"],
        env={"PATH": PATH, "HOME": "/nonexistent", "GIT_CONFIG_NOSYSTEM": "1"},
        capture_output=True, text=True, timeout=5, check=True)
    if result.stdout.strip() not in ORIGINS:
        raise ValueError("Expected the public AURA remote")
    return work


def main(argv=None):
    p = argparse.ArgumentParser(allow_abbrev=False, description=__doc__)
    p.add_argument("--worker", required=True, choices=WORKERS, action="append")
    p.add_argument("--root", type=Path, default=ROOT, help="Dedicated isolated runner root")
    p.add_argument("--workspace", required=True, type=Path)
    p.add_argument("--task", required=True, help="Non-secret task text or - for stdin")
    p.add_argument("--output", required=True, type=Path, help="New sibling .jsonl status file")
    p.add_argument("--timeout", type=int, default=900)
    p.add_argument("--model", default="gpt-6.3-astra", help="Explicit authorized Codex model")
    p.add_argument("--live", action="store_true")
    p.add_argument("--confirm-isolated", action="store_true",
                   help="Attest this is a dedicated runner, not a personal machine/profile")
    a = p.parse_args(argv)
    if len(a.worker) != 1 or not 1 <= a.timeout <= 86400:
        p.error("Choose one worker and valid timeout")
    a.worker = a.worker[0]
    if a.task == "-":
        a.task = sys.stdin.read(65537)
    if not a.task.strip() or len(a.task) > 65536 or "\0" in a.task:
        p.error("Invalid task text")
    if a.live and not a.confirm_isolated:
        p.error("Live dispatch requires a dedicated isolated runner")
    try:
        work = validate(a)
    except (ValueError, OSError, subprocess.SubprocessError):
        p.error("Rejected checkout or output path")
    key = f"AURA_{a.worker.upper()}_CODEX_ACCESS_TOKEN"
    if not a.live:
        print(json.dumps(dict(worker=a.worker, status="dry_run", required_env=key, model=a.model)))
        return 0
    token = os.environ.get(key, "")
    if not token or any(c.isspace() for c in token):
        print("Missing or invalid " + key, file=sys.stderr)
        return 3
    if token in a.task or token in a.model:
        p.error("Task and model must not contain credentials")
    try:
        fd = os.open(a.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as log:
            def emit(status, code):
                line = json.dumps(dict(worker=a.worker, status=status, exit_code=code))
                log.write(line + "\n")
                log.flush()
                print(line, flush=True)
            emit("started", None)
            try:
                status, code = dispatch(a, work, token)
            except OSError:
                status, code = "runner_error", 4
            emit(status, code)
            return code
    except OSError:
        print("Failed to create private status log", file=sys.stderr)
        return 4


if __name__ == "__main__":
    sys.exit(main())
