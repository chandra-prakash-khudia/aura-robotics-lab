"""Offline tests; no VM process, account token, or network required."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import worker_bridge as bridge
import vm_job


def example(kind="smoke", role="qa"):
    return {"id": "a" * 32, "worker": role, "model": vm_job.MODEL,
            "kind": kind, "task": "Test AURA" if kind == "task" else "", "timeout": 60}


def outcome(*statuses, code=0, raw=b""):
    return subprocess.CompletedProcess([], code, b"".join(
        json.dumps({"worker": "qa", "status": s}).encode() + b"\n" for s in statuses
    ) + raw, b"")


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.queue = self.root / "queue"

    def test_lane_and_private_result(self):
        with patch.object(bridge, "QUEUE", self.queue):
            ident = bridge.submit("qa", "smoke")
            path = self.queue / "qa" / "inbox" / (ident + ".json")
            self.assertEqual(bridge.read_job(path, "qa")["id"], ident)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(path.parent.stat().st_mode & 0o777, 0o700)
            path.chmod(0o644)
            with self.assertRaises(ValueError):
                bridge.read_job(path, "qa")

    def test_bad_jobs(self):
        for fields in ({"id": "../x"}, {"worker": "mapping"}, {"timeout": True},
                       {"model": "other"}, {"kind": "task"}, {"command": "ls"},
                       {"task": "not smoke"}):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                vm_job.validate_job({**example(), **fields}, "qa")

    def test_symlink_job(self):
        target = self.root / "target"
        target.write_text(json.dumps(example()))
        link = self.root / ("a" * 32 + ".json")
        link.symlink_to(target)
        with self.assertRaises(OSError):
            bridge.read_job(link, "qa")

    def test_event_allowlist(self):
        raw = b'{"worker":"qa","status":{"secret":"abc"}}\n'
        raw += b'{"worker":"qa","stage":["bad"]}\n'
        raw += b'{"worker":"other","status":"isolated_smoke_passed"}\n'
        raw += b'{"worker":"qa","status":"isolated_smoke_passed","token":"abc"}\n'
        self.assertEqual(bridge.safe_events(raw, "qa"), [{"status": "isolated_smoke_passed"}])

    def test_smoke_no_auth(self):
        with patch.object(bridge.subprocess, "run", return_value=outcome("isolated_smoke_passed")) as run:
            result = bridge.run_job(example(), "dummy-secret-unused", self.root)
            self.assertEqual(result["status"], "completed")
            self.assertNotIn(b"dummy-secret", run.call_args.kwargs["input"])
            self.assertNotIn("dummy-secret", str(run.call_args))
            self.assertEqual(run.call_args.args[0][-2:], ["run", "qa"])

    def test_missing_smoke_confirmation(self):
        with patch.object(bridge.subprocess, "run", return_value=outcome()):
            self.assertEqual(bridge.run_job(example(), None, self.root)["status"], "preflight_unverified")

    def test_live_task_requires_explicit_token_not_in_task(self):
        with patch.object(bridge.subprocess, "run") as run:
            self.assertEqual(bridge.run_job(example("task"), None, self.root)["status"], "live_not_enabled")
            self.assertEqual(bridge.run_job(example("task"), "Test AURA", self.root)["status"], "credential_in_task")
            run.assert_not_called()

    def test_live_exports_review_only(self):
        good = outcome("isolated_smoke_passed", "review_patch_ready")
        exported = subprocess.CompletedProcess([], 0, b"diff --git a/test b/test\n", b"")
        with patch.object(bridge.subprocess, "run", side_effect=[good, exported]) as run:
            result = bridge.run_job(example("task"), "dummy-secret", self.root)
            self.assertEqual(result["status"], "completed")
            self.assertEqual(run.call_args_list[0].kwargs["input"].splitlines()[-1], b"dummy-secret")
            self.assertNotIn("dummy-secret", str(run.call_args_list[0].args))
            self.assertNotIn("dummy-secret", str(run.call_args_list[0].kwargs["env"]))
            path = self.root / result["review_patch"]
            self.assertEqual(path.read_bytes(), exported.stdout)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)

    def test_reject_encoded_credential(self):
        import base64
        good = outcome("isolated_smoke_passed", "review_patch_ready")
        for secret in (b"dummy-secret", base64.b64encode(b"dummy-secret"), b"dummy-secret".hex().encode()):
            with patch.object(bridge.subprocess, "run", side_effect=[
                good, subprocess.CompletedProcess([], 0, secret, b"")
            ]):
                self.assertEqual(bridge.run_job(example("task"), "dummy-secret", self.root)["status"], "patch_rejected")
        self.assertEqual(list(self.root.iterdir()), [])

    def test_host_timeout(self):
        with patch.object(bridge.subprocess, "run", side_effect=subprocess.TimeoutExpired("test", 60)):
            self.assertEqual(bridge.run_job(example(), None, self.root)["status"], "host_timeout")

    def test_failed_provision_does_not_stop_vm(self):
        with patch.object(bridge, "QUEUE", self.queue), patch.object(
            bridge.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "setup")
        ) as run:
            with self.assertRaises(subprocess.CalledProcessError):
                bridge.serve("qa", once=True)
            self.assertEqual(run.call_count, 1)
            self.assertFalse((self.queue / "qa" / "broker.lock").exists())

    def test_once_consumes_smoke(self):
        with patch.object(bridge, "QUEUE", self.queue):
            ident = bridge.submit("qa", "smoke")
            with patch.object(bridge.subprocess, "run", return_value=outcome("isolated_smoke_passed")) as run:
                self.assertEqual(bridge.serve("qa", once=True), 0)
            result = self.queue / "qa" / "results" / (ident + ".json")
            self.assertEqual(json.loads(result.read_text())["status"], "completed")
            self.assertEqual(run.call_args.args[0][-2:], ["stop", "aura-qa"])


if __name__ == "__main__":
    unittest.main()
