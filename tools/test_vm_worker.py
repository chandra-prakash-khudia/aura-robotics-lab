"""Offline tests for dedicated VM provisioning; never create a VM."""
import contextlib
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import vm_worker


class VMWorkerTests(unittest.TestCase):
    def test_plain_mode_has_no_host_mounts_or_agent_forwarding(self):
        args = vm_worker.start_args("qa")
        for flag in ("--plain", "--mount-none", "--containerd=none", "--vm-type=vz"):
            self.assertIn(flag, args)
        self.assertIn("template:debian-13", args)
        self.assertIn("--name=aura-qa", args)
        self.assertTrue(any("ssh.forwardAgent = false" in x for x in args))

    def test_guest_command_does_not_forward_host_env(self):
        args = vm_worker.shell_args("mapping", "main")
        self.assertIn("--preserve-env=false", args)
        self.assertEqual(args[-4:], ["mapping", "main", vm_worker.ROOT, vm_worker.CODEX_VERSION])
        self.assertNotIn("--sync", args)

    def test_dry_plan_is_side_effect_free(self):
        with patch.object(vm_worker.subprocess, "run") as run, \
                contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(vm_worker.main(["--worker", "qa", "--plan"]), 0)
            run.assert_not_called()
        self.assertIn("--mount-none", json.loads(out.getvalue())["start"])

    def test_invalid_ref_rejected(self):
        with patch.object(vm_worker.subprocess, "run") as run, \
                contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            vm_worker.main(["--worker", "qa", "--ref", "elsewhere"])
        run.assert_not_called()

    def test_retry_archives_existing_role_using_worker_identity(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            role_dir = root / "qa"
            role_dir.mkdir()
            (role_dir / "previous.txt").write_text("preserve")
            log = root / "calls"
            fragment = vm_worker.GUEST_SETUP.split("archive_role() {", 1)[1]
            fragment = "archive_role() {" + fragment.split("# Native Linux", 1)[0]
            fragment = fragment.replace("/srv/aura-workers", str(root))
            script = 'set -eu\nrole=qa\nworker() { printf "%s\\n" "$*" >> "$LOG"; "$@"; }\n' + fragment
            import os
            subprocess.run(["/bin/bash"], input=script, text=True, check=True,
                           env={"PATH": os.environ["PATH"], "LOG": str(log)})
            self.assertFalse(role_dir.exists())
            archives = list(root.glob("qa-archive-*"))
            self.assertEqual(len(archives), 1)
            self.assertEqual((archives[0] / "checkout" / "previous.txt").read_text(), "preserve")
            self.assertEqual(log.read_text().splitlines()[0], f"test -e {role_dir}")
            self.assertTrue(any(x.startswith("mv -- ") for x in log.read_text().splitlines()))

    def test_guest_script_syntax(self):
        subprocess.run(["/bin/bash", "-n"], input=vm_worker.GUEST_SETUP, text=True, check=True)

    def test_private_vm_home_and_symlink_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            private = root / "private"
            vm_worker.check_lima_home(private)
            self.assertEqual(private.stat().st_mode & 0o777, 0o700)
            alias = root / "alias"
            alias.symlink_to(private, target_is_directory=True)
            with self.assertRaises(RuntimeError):
                vm_worker.check_lima_home(alias)

    def test_existing_unmanaged_vm_is_not_started(self):
        with tempfile.TemporaryDirectory() as d:
            h = Path(d)
            lima = h / ".lima-aura"
            lima.mkdir(mode=0o700)
            (lima / "aura-qa").mkdir()
            with patch.object(vm_worker.sys, "platform", "darwin"), \
                    patch.object(vm_worker.shutil, "which", return_value="/bin/limactl"), \
                    patch.object(vm_worker.Path, "home", return_value=h), \
                    patch.object(vm_worker.subprocess, "run") as run, \
                    contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(vm_worker.main(["--worker", "qa"]), 1)
                run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
