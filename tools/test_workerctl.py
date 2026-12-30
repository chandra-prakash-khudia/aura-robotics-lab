"""Offline tests: no live Codex authentication or network."""
import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import workerctl


class WorkerControlTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.work = self.root / "qa" / "AURA"
        self.work.mkdir(parents=True)
        subprocess.run(["git", "init", "-q", str(self.work)], check=True)
        subprocess.run(["git", "-C", str(self.work), "remote", "add", "origin",
                        "https://github.com/chandra-prakash-khudia/aura-robotics-lab.git"], check=True)
        self.output = self.work.parent / "job.jsonl"
        self.args = ["--worker", "qa", "--root", str(self.root), "--workspace", str(self.work),
                     "--task", "Test the engine", "--output", str(self.output)]
        self.key = "AURA_QA_CODEX_ACCESS_TOKEN"

    def run_cli(self, extra=()):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return workerctl.main(self.args + list(extra))

    def test_dry_run_no_dispatch_or_log(self):
        with patch.object(workerctl, "dispatch") as call:
            self.assertEqual(self.run_cli(), 0)
            call.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_live_requires_isolation(self):
        with self.assertRaises(SystemExit) as exc:
            self.run_cli(["--live"])
        self.assertEqual(exc.exception.code, 2)

    def test_missing_token_no_dispatch(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(workerctl, "dispatch") as call:
            self.assertEqual(self.run_cli(["--live", "--confirm-isolated"]), 3)
            call.assert_not_called()
        self.assertFalse(self.output.exists())

    def test_wrong_remote_rejected(self):
        subprocess.run(["git", "-C", str(self.work), "remote", "set-url", "origin",
                        "https://example.invalid/other.git"], check=True)
        with self.assertRaises(SystemExit):
            self.run_cli()

    def test_existing_output_rejected(self):
        self.output.write_text("preserve")
        with self.assertRaises(SystemExit):
            self.run_cli()
        self.assertEqual(self.output.read_text(), "preserve")

    def test_mock_codex_dispatch(self):
        # Executable is a local stub; only dummy credentials are injected.
        bin_dir = self.root / "bin"
        bin_dir.mkdir()
        stub = bin_dir / "codex"
        stub.write_text("#!/bin/sh\n"
                        "test \"$CODEX_ACCESS_TOKEN\" = dummy-token || exit 81\n"
                        "test -z \"$AURA_MAPPING_CODEX_ACCESS_TOKEN\" || exit 82\n"
                        "test -z \"$OPENAI_API_KEY\" || exit 83\n"
                        "cat >/dev/null\n"
                        "printf 'reviewable change' > result.txt\n"
                        "printf '%s' \"$CODEX_ACCESS_TOKEN\"\n")
        stub.chmod(0o700)
        with patch.object(workerctl, "PATH", str(bin_dir) + ":" + workerctl.PATH), \
                patch.dict(os.environ, {self.key: "dummy-token",
                                         "AURA_MAPPING_CODEX_ACCESS_TOKEN": "other-dummy",
                                         "OPENAI_API_KEY": "unrelated-dummy"}), \
                contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(workerctl.main(self.args + ["--live", "--confirm-isolated"]), 0)
        self.assertEqual((self.work / "result.txt").read_text(), "reviewable change")
        self.assertNotIn("dummy-token", self.output.read_text() + out.getvalue())
        self.assertEqual([json.loads(x)["status"] for x in self.output.read_text().splitlines()],
                         ["started", "cli_ok"])
        self.assertEqual(self.output.stat().st_mode & 0o777, 0o600)

    def test_timeout_stops_process(self):
        bin_dir = self.root / "bin"
        bin_dir.mkdir()
        stub = bin_dir / "codex"
        stub.write_text("#!/bin/sh\nsleep 10\n")
        stub.chmod(0o700)
        with patch.object(workerctl, "PATH", str(bin_dir) + ":" + workerctl.PATH), \
                patch.dict(os.environ, {self.key: "dummy-token"}):
            self.assertEqual(self.run_cli(["--live", "--confirm-isolated", "--timeout", "1"]), 124)
        self.assertIn("timeout", self.output.read_text())

    def test_multiple_worker_selection_rejected(self):
        with self.assertRaises(SystemExit):
            self.run_cli(["--worker", "mapping"])

    def test_failure_does_not_fallback(self):
        with patch.dict(os.environ, {self.key: "dummy-token"}), \
                patch.object(workerctl, "dispatch", return_value=("cli_failed", 1)) as call:
            self.assertEqual(self.run_cli(["--live", "--confirm-isolated"]), 1)
            call.assert_called_once()
        self.assertIn("cli_failed", self.output.read_text())


if __name__ == "__main__":
    unittest.main()
