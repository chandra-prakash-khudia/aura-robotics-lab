"""Offline boundary tests: never call real login or read a credential."""
import json
from pathlib import Path
import subprocess
import tempfile
import tomllib
import unittest
from unittest.mock import patch

import oauth_worker as oauth
import worker_bridge as bridge
from test_worker_bridge import example, outcome

WS = "00000000-0000-0000-0000-000000000123"
EMAIL = "worker@example.invalid"


class OAuthTest(unittest.TestCase):
    def test_fixed_identity_inputs(self):
        oauth.validate_identity(WS, EMAIL)
        for workspace, account in (("invalid", EMAIL), (WS, "bad\naddress@example.invalid")):
            with self.assertRaises(ValueError):
                oauth.validate_identity(workspace, account)

    def test_identity_must_match_email_and_type(self):
        self.assertTrue(oauth.account_matches({"result":{"account":{"type":"chatgpt","email":EMAIL}}}, EMAIL))
        for account in (None, {"type":"apiKey","email":EMAIL},
                        {"type":"chatgpt","email":"other@example.invalid"}):
            self.assertFalse(oauth.account_matches({"result":{"account":account}}, EMAIL))
        self.assertFalse(oauth.account_matches({"result":None}, EMAIL))

    def test_permission_profile_has_no_legacy_or_network_access(self):
        args = oauth.cli_args(WS)
        self.assertIn('permissions.aura-oauth.extends=":workspace"', args)
        fs = next(a for a in args if a.startswith("permissions.aura-oauth.filesystem="))
        self.assertEqual(tomllib.loads("rules=" + fs.split("=", 1)[1])["rules"],
                         {"/home/node": "deny", "/proc": "deny"})
        self.assertIn('permissions.aura-oauth.network.enabled=false', args)
        self.assertIn('approval_policy="never"', args)
        self.assertNotIn("--sandbox", args)
        self.assertIn('forced_chatgpt_workspace_id="'+WS+'"', args)

    def test_probe_checks_outside_process_not_self_metadata(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            home, work = root / "auth", root / "work"
            work.mkdir()
            with patch.object(oauth, "AUTH_HOME", home), patch.object(
                oauth.container_worker, "run"
            ) as run:
                oauth.probe("qa", work, WS)
                command = run.call_args.args[0]
                script = command[command.index("-c", command.index("sandbox")) + 1]
                self.assertIn('/proc/$3/environ', script)
                self.assertIn('/proc/$3/root$2', script)
                self.assertIn('/proc/$3/fd/$4', script)
                self.assertNotIn('/proc/self/status', script)
                subprocess.run(["/bin/sh", "-n", "-c", script], check=True)
                self.assertEqual(list(home.iterdir()), [])

    def test_oauth_job_has_no_token_in_payload(self):
        raw = json.dumps({"worker":"qa","stage":"oauth_read_denial_passed"}).encode()+b"\n"
        good = outcome("isolated_smoke_passed","oauth_identity_verified","review_patch_ready",raw=raw)
        with tempfile.TemporaryDirectory() as d, patch.object(
            bridge.subprocess,"run",side_effect=[good,subprocess.CompletedProcess([],0,b"diff review",b"")]
        ) as run:
            result=bridge.run_job(example("task"),None,Path(d),(WS,EMAIL))
            self.assertEqual(result["status"],"completed")
            self.assertEqual(json.loads(run.call_args_list[0].kwargs["input"]),example("task"))
            self.assertEqual(run.call_args_list[0].args[0][-6:],["run-oauth","qa","--workspace-id",WS,"--account",EMAIL])

    def test_fail_closed_without_read_denial(self):
        good=outcome("isolated_smoke_passed","oauth_identity_verified","review_patch_ready")
        with tempfile.TemporaryDirectory() as d, patch.object(bridge.subprocess,"run",return_value=good) as run:
            result=bridge.run_job(example("task"),None,Path(d),(WS,EMAIL))
            self.assertEqual(result["status"],"oauth_preflight_unverified")
            self.assertEqual(run.call_count,1)


if __name__ == "__main__":
    unittest.main()
