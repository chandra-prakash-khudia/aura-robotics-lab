# Local AURA worker bridge

The orchestrator can submit bounded project jobs as private JSON files. A
user-started local broker runs them in a dedicated AURA VM, not in the
orchestrator's shell or through browser chats. It accepts only the fixed roles
`qa`, `drivetrain`, and `mapping`. It cannot accept host shell commands,
arbitrary executable paths, mounts, additional accounts, or model overrides.
Do not use it to bypass account limits, sandbox boundaries or administrator
controls. Only assign work expressly authorized for the selected role.

## Credential-free connection test

From the AURA repository directory:

```sh
python3 tools/worker_bridge.py submit --worker qa --kind smoke
python3 tools/worker_bridge.py serve --worker qa --once
```

Run only the second line if an orchestrator has already queued the smoke job.
The broker checks the dedicated VM using the [VM runner](VM-RUNNER.md). It
processes the job through the fixed guest wrapper and writes a sanitized
result. It then stops the dedicated VM. No account or credential is involved.

Queue location: the sibling directory `aura-worker-bridge/<role>/`
outside the repository. Each lane has `inbox/`, `running/`, and `results/`.
Directories are private (0700) and job/result files private (0600). Queue
contents must never be committed or published. Jobs are validated and claimed
once; an interrupted job is not automatically retried. The broker and the
orchestrator share this authorized local project queue, not host access.

## Live jobs (separate explicit authorization)

Only after a credential-free connection test succeeds and the selected
Business worker has an authorized, unexpired Codex-scoped access token, the
user may start the broker:

```sh
python3 tools/worker_bridge.py serve --worker qa --live
```

Enter the selected role's credential at the hidden terminal prompt. Never
paste it into a chat, command argument or GitHub. The broker keeps the token
in process memory and passes it through local VM stdin only; the guest
dispatcher uses it for the official Codex CLI. The CLI's sandboxed task
environment is stripped. No credentials are intentionally written to disk,
and no host authentication directories are mounted. This is not a guarantee
against all possible leakage: only approved non-secret project tasks belong
in the queue. Stop with Ctrl+C. Restarting live mode requires the user to
enter the token again. The user can revoke the scoped token independently.

Submit a project task from the orchestrator's project shell:

```sh
python3 tools/worker_bridge.py submit --worker qa --kind task \
  --task 'Add regression coverage for the warehouse mission.' --timeout 900
```

Each task has a fixed model (`gpt-6.3-astra`) and a bounded timeout. No
automatic model fallback, account switching, retry, delegation, commit or
push. A failed live job stops the broker; review the failure before resuming.
Each job starts from a clean copy of the public AURA snapshot fetched at
broker startup; the result includes that base commit. Review the private
`.patch` before applying any change; inspect for secrets and scope, run
tests, and only then publish authorized original code. Patch results are
bounded and checked for literal and common encodings of the supplied token;
these checks do not guarantee that arbitrary generated content is safe.

On an 8 GiB Mac start with one VM (2 GiB RAM) and only provision other
role-specific VMs after measuring resource use. The broker is not a
background service unless the user explicitly starts it. It runs only while
the terminal process is running. No credentialed live job has been verified
by the offline test suite; complete the credential-free end-to-end bridge
test before enabling live dispatch.

## Official device-code sign-in (alternative pilot)

If personal access token creation cannot complete, the workspace owner may
enable official device-code authentication. This is not a bypass of
verification. The workspace permission can also affect other products; obtain
owner approval. Use the official sign-in URL printed by Codex, never share the
device code or copy a host authentication cache.

```sh
python3 tools/worker_bridge.py serve --worker qa --device-auth \
  --workspace-id YOUR_BUSINESS_WORKSPACE_UUID --account YOUR_QA_EMAIL
```

The user supplies the expected workspace and account locally, never in the
public repo or queue. Select the corresponding account during the official
approval. Codex maintains its sign-in only in `/home/node/.aura-oauth` inside
that dedicated VM; no host auth profile is copied. A local app-server stdio
account read verifies the email, and the CLI's forced workspace configuration
restricts the login. An unauthenticated probe tests the actual custom
permission profile: the project is writable, the credential directory and
external process credential paths are unreadable, out-of-project writes are denied, and the
engine still works. Each OAuth job must pass the probe and account check.
If either fails, stop, and do not fall back to weaker permissions or another
account. The regular access-token mode is unchanged.

The OAuth path has offline tests but still requires a real credential-free
profile probe and manual device authorization in the dedicated VM to verify
version compatibility. The user must authorize the persistent VM-local CLI
cache. Keep it private; revoke/logout the dedicated CLI session when retiring
the worker. No auth file is intentionally read or exported by the bridge.
