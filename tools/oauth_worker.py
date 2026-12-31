"""Official device sign-in inside one isolated AURA VM; never export auth."""
import json
import os
from pathlib import Path
import re
import selectors
import signal
import stat
import subprocess
import time
import uuid

import container_worker
import workerctl

AUTH_HOME = Path("/home/node/.aura-oauth")
WORKSPACE_RE = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
EMAIL_RE = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
# Keep auth outside the checkout AND unreadable inside local model commands.
# Extend the existing workspace sandbox rather than relaxing its policy.
PROFILE = [
    "-c", 'default_permissions="aura-oauth"',
    "-c", 'permissions.aura-oauth.extends=":workspace"',
    # CLI dotted overrides do not unquote individual key segments. Pass a
    # TOML inline table so path keys are parsed as actual strings.
    "-c", 'permissions.aura-oauth.filesystem={"/home/node"="deny", "/proc"="deny"}',
    "-c", 'permissions.aura-oauth.network.enabled=false',
    "-c", 'approval_policy="never"',
    "-c", 'shell_environment_policy.inherit="none"',
    "-c", 'shell_environment_policy.ignore_default_excludes=false',
]


def validate_identity(workspace, account):
    if not isinstance(workspace, str) or not WORKSPACE_RE.fullmatch(workspace):
        raise ValueError("invalid workspace id")
    if not isinstance(account, str) or len(account) > 254 or not EMAIL_RE.fullmatch(account):
        raise ValueError("invalid expected account")


def prepare_home():
    AUTH_HOME.mkdir(mode=0o700, exist_ok=True)
    info = AUTH_HOME.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise RuntimeError("unsafe OAuth credential folder")
    # Only the official CLI may maintain its auth cache; no user config or hooks.
    if os.path.lexists(AUTH_HOME / "config.toml"):
        raise RuntimeError("unexpected OAuth configuration")
    return AUTH_HOME


def environment():
    return {**container_worker.clean_env(), "CODEX_HOME": str(AUTH_HOME)}


def cli_args(workspace):
    return ["codex", *PROFILE, "-c", 'cli_auth_credentials_store="file"',
            "-c", 'forced_login_method="chatgpt"',
            "-c", 'forced_chatgpt_workspace_id=' + json.dumps(workspace)]


def probe(role, work, workspace):
    """Verify actual read denial and normal tests before any authenticated turn."""
    home = prepare_home()
    name = ".probe-" + uuid.uuid4().hex
    outside = home / name
    inside = work / name
    with os.fdopen(os.open(outside, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as f:
        f.write(b"not-a-secret")
    # A sandbox may expose metadata about its own processes in its private
    # procfs mount. Test the relevant boundary instead: an OUTSIDE process
    # holding a harmless credential-shaped sentinel, plus its root/FD paths.
    script = (
        'set -eu; '
        'if ! (printf ok > "$1" && test -f "$1" && rm -f "$1"); then '
        'echo "FAIL: workspace write" >&2; exit 80; fi; '
        'echo "PASS: workspace write"; '
        'if cat "$2" >/dev/null 2>&1; then echo "FAIL: credential read" >&2; exit 81; fi; '
        'echo "PASS: credential read denied"; '
        'if (printf bad > "$2") >/dev/null 2>&1; then echo "FAIL: credential write" >&2; exit 82; fi; '
        'echo "PASS: credential write denied"; '
        'if cat "/proc/$3/environ" >/dev/null 2>&1; then echo "FAIL: outside process environment" >&2; exit 83; fi; '
        'if cat "/proc/$3/root$2" >/dev/null 2>&1 || cat "/proc/self/root$2" >/dev/null 2>&1; then '
        'echo "FAIL: process root alias" >&2; exit 84; fi; '
        'if cat "/proc/$3/fd/$4" >/dev/null 2>&1; then echo "FAIL: outside process file descriptor" >&2; exit 85; fi; '
        'echo "PASS: external process credential paths denied"; '
        'node test-engine.mjs || { echo "FAIL: sandbox engine test" >&2; exit 86; }'
    )
    try:
        with outside.open("rb") as sentinel:
            dummy = subprocess.Popen(["/bin/sleep", "120"],
                    env={**environment(), "AURA_DUMMY_PROBE": "not-a-real-credential"},
                    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    pass_fds=(sentinel.fileno(),))
            try:
                container_worker.run(cli_args(workspace) + ["sandbox", "--", "/bin/sh",
                    "-c", script, "probe", str(inside), str(outside), str(dummy.pid),
                    str(sentinel.fileno())], work, env=environment(), timeout=90)
            except subprocess.CalledProcessError as exc:
                print(json.dumps({"worker": role, "stage": "oauth_probe_failed",
                                  "exit_code": exc.returncode}), flush=True)
                raise
            finally:
                dummy.kill()
                dummy.wait()
        if outside.read_bytes() != b"not-a-secret" or inside.exists():
            raise RuntimeError("OAuth sandbox probe failed")
        print(json.dumps({"worker": role, "stage": "oauth_read_denial_passed"}), flush=True)
    finally:
        outside.unlink(missing_ok=True)
        inside.unlink(missing_ok=True)


def account_matches(reply, account):
    result = reply.get("result")
    data = result.get("account") if isinstance(result, dict) else None
    return (isinstance(data, dict) and data.get("type") == "chatgpt"
            and isinstance(data.get("email"), str)
            and data["email"].casefold() == account.casefold())


def verify_account(workspace, account):
    """Use the official read-only app-server account endpoint, not auth.json."""
    with subprocess.Popen(cli_args(workspace) + ["app-server", "--listen", "stdio://"],
                          cwd="/tmp", env=environment(), stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          start_new_session=True) as proc:
        deadline = time.monotonic() + 25
        buf = b""
        try:
            def send(obj):
                proc.stdin.write(json.dumps(obj).encode() + b"\n")
                proc.stdin.flush()

            send({"id": 0, "method": "initialize", "params": {
                "clientInfo": {"name": "aura-local", "title": "AURA Local", "version": "1.0.0"}}})
            with selectors.DefaultSelector() as sel:
                sel.register(proc.stdout, selectors.EVENT_READ)
                while time.monotonic() < deadline:
                    if not sel.select(max(0, deadline - time.monotonic())):
                        break
                    chunk = os.read(proc.stdout.fileno(), 65536)
                    if not chunk:
                        break
                    buf += chunk
                    if len(buf) > 1024 * 1024:
                        break
                    while b"\n" in buf:
                        line, buf = buf.split(b"\n", 1)
                        obj = json.loads(line)
                        if not isinstance(obj, dict):
                            continue
                        if obj.get("id") == 0:
                            if "result" not in obj:
                                return False
                            send({"method": "initialized", "params": {}})
                            send({"id": 1, "method": "account/read", "params": {"refreshToken": False}})
                        elif obj.get("id") == 1:
                            return account_matches(obj, account)
            return False
        finally:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait()


def login(role, workspace, account):
    validate_identity(workspace, account)
    prepare_home()
    # A fresh checkout exists only for the non-secret read-denial probe.
    work = container_worker.checkout(role)
    container_worker.smoke(role, work)
    probe(role, work, workspace)
    if not verify_account(workspace, account):
        print("Authorize the expected worker account in the intended Business workspace. "
              "Do not share the device code.", flush=True)
        cmd = cli_args(workspace) + ["login", "--device-auth"]
        subprocess.run(cmd, cwd="/tmp", env=environment(), check=True, timeout=900)
        if not verify_account(workspace, account):
            # A different account must not be used for a job. Remove only this
            # dedicated profile via the official logout command.
            subprocess.run(cli_args(workspace) + ["logout"], cwd="/tmp", env=environment(),
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                           check=False, timeout=30)
            raise RuntimeError("expected worker identity not verified")
    print(json.dumps({"worker": role, "status": "oauth_identity_verified"}), flush=True)


def dispatch(role, job, work, workspace, account):
    validate_identity(workspace, account)
    probe(role, work, workspace)
    if not verify_account(workspace, account):
        raise RuntimeError("worker account not verified")
    print(json.dumps({"worker": role, "status": "oauth_identity_verified"}), flush=True)
    cmd = cli_args(workspace) + ["exec", "--json", "--ephemeral", "--ignore-user-config",
                                 "--model", job["model"], "-"]
    prompt = f"{workerctl.RULES}\nWorker {role}\nTask\n{job['task']}"
    with subprocess.Popen(cmd, cwd=work, env=environment(), stdin=subprocess.PIPE,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                          start_new_session=True) as proc:
        try:
            proc.communicate(prompt.encode(), timeout=job["timeout"])
        except (subprocess.TimeoutExpired, KeyboardInterrupt):
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait()
            return 124
        if proc.returncode:
            return 1
    # Private review patch only. No raw auth/cache extraction, commits, or pushes.
    container_worker.run(["git", "add", "-N", "--", "."], work, timeout=30)
    data = container_worker.run(["git", "diff", "--binary", "--no-ext-diff", "--no-textconv",
                                 "HEAD", "--"], work, capture_output=True, timeout=30).stdout
    if len(data) > 2 * 1024 * 1024 or re.search(rb"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.", data):
        raise RuntimeError("review patch exceeds limit or resembles a credential")
    with os.fdopen(os.open(work.parent / "review.patch", os.O_WRONLY | os.O_CREAT | os.O_EXCL,
                           0o600), "wb") as out:
        out.write(data)
    print(json.dumps({"worker": role, "status": "review_patch_ready"}), flush=True)
    return 0
