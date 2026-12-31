"""No Docker daemon, model calls or real credentials needed for these tests."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

import container_worker
import docker_worker


class RunnerTests(unittest.TestCase):
    def test_codex_home_created_and_owner_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            expected = home / ".codex"
            self.assertFalse(expected.exists())
            self.assertEqual(container_worker.prepare_codex_home(home), expected)
            self.assertTrue(expected.is_dir())
            self.assertEqual(expected.stat().st_mode & 0o777, 0o700)
            self.assertEqual(container_worker.clean_env(home)["CODEX_HOME"], str(expected))
            self.assertEqual(container_worker.prepare_codex_home(home), expected)

    def test_codex_home_symlink_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            target = home / "other"
            target.mkdir()
            (home / ".codex").symlink_to(target, target_is_directory=True)
            with self.assertRaises(RuntimeError):
                container_worker.prepare_codex_home(home)

    def test_native_sandbox_cli_command_keeps_workspace_policy(self):
        args = container_worker.sandbox_probe_args(
            "check", Path("/srv/aura-workers/qa/AURA/probe"), Path("/home/node/probe"))
        self.assertEqual(args[args.index("sandbox") + 1:args.index("sandbox") + 4],
                         ["--", "/bin/sh", "-c"])
        self.assertIn('sandbox_mode="workspace-write"', args)
        self.assertIn('sandbox_workspace_write.network_access=false', args)
        self.assertNotIn("danger-full-access", args)

    def test_smoke_run_has_no_mounts_or_credentials(self):
        args = docker_worker.run_args("aura-worker:local", "qa")
        self.assertEqual(args[:3], ["docker", "run", "--rm"])
        self.assertIn("none", args)
        self.assertIn("no-new-privileges=true", args)
        self.assertIn("ALL", args)
        for unsafe in ("--volume", "-v", "--mount", "--env", "-e", "--privileged",
                       "--env-file", "--security-opt=seccomp=unconfined"):
            self.assertNotIn(unsafe, args)

    def test_daemon_denied_stops_before_build(self):
        with patch.object(docker_worker.subprocess, "run",
                          side_effect=subprocess.CalledProcessError(1, ["docker"])) as run, \
                contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(docker_worker.main(["--worker", "qa"]), 1)
            run.assert_called_once()
            self.assertEqual(run.call_args.args[0][:2], ["docker", "version"])

    def test_build_only_uses_minimal_context(self):
        commands = []
        def run(args, **kwargs):
            commands.append(args)
            if args[1] == "build":
                self.assertEqual({p.name for p in Path(args[-1]).iterdir()}, set(docker_worker.FILES))
        with patch.object(docker_worker.subprocess, "run", side_effect=run):
            self.assertEqual(docker_worker.main(["--worker", "mapping", "--build-only"]), 0)
        self.assertEqual([x[1] for x in commands], ["version", "build"])

    def test_invalid_ref_rejected_before_docker(self):
        with patch.object(docker_worker.subprocess, "run") as run, \
                contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            docker_worker.main(["--worker", "qa", "--ref", "unapproved"])
        run.assert_not_called()

    def test_checkout_failure_has_preflight_stage_without_dispatch(self):
        import errno
        with patch.object(container_worker, "checkout",
                          side_effect=FileExistsError(errno.EEXIST, "File exists")), \
                patch.object(container_worker, "dispatch") as dispatch, \
                contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(container_worker.main(["dispatch", "qa", "--task", "test"]), 1)
        dispatch.assert_not_called()
        result = json.loads(out.getvalue().splitlines()[-1])
        self.assertEqual(result["stage"], "checkout")
        self.assertEqual(result["error_type"], "FileExistsError")
        self.assertEqual(result["errno"], errno.EEXIST)

    def test_smoke_failure_prevents_authentication(self):
        with patch.object(container_worker, "checkout", return_value=Path("/dummy/AURA")), \
                patch.object(container_worker, "smoke", side_effect=RuntimeError("failed")), \
                patch.object(container_worker, "dispatch") as dispatch, \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(container_worker.main(["dispatch", "qa", "--task", "test"]), 1)
        dispatch.assert_not_called()

    def test_dispatch_rejects_credential_bearing_patch(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp) / "AURA"
            work.mkdir()
            a = SimpleNamespace(worker="qa", task="test", timeout=30, model="gpt-6.3-astra")
            seen = {}
            def invoke(*args, **kwargs):
                seen.update(kwargs["env"])
                return SimpleNamespace(returncode=0)
            with patch.object(container_worker.sys, "stdin", io.StringIO("dummy-token\n")), \
                    patch.object(container_worker.subprocess, "run", side_effect=invoke), \
                    patch.object(container_worker, "run", return_value=SimpleNamespace(stdout=b"dummy-token")), \
                    self.assertRaises(RuntimeError):
                container_worker.dispatch(a, work)
            self.assertEqual(seen.get("AURA_QA_CODEX_ACCESS_TOKEN"), "dummy-token")
            self.assertNotIn("AURA_MAPPING_CODEX_ACCESS_TOKEN", seen)
            self.assertFalse((work.parent / "review.patch").exists())

    def test_subprocess_does_not_inherit_secret_stdin(self):
        with patch.object(container_worker.subprocess, "run") as run:
            container_worker.run(["codex", "--version"], Path("/dummy/AURA"))
        self.assertEqual(run.call_args.kwargs["stdin"], subprocess.DEVNULL)
        self.assertNotIn("CODEX_ACCESS_TOKEN", run.call_args.kwargs["env"])


if __name__ == "__main__":
    unittest.main()
