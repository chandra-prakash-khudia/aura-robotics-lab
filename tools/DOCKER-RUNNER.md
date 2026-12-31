# Isolated AURA worker runner

This is an opt-in, disposable Docker runner for AURA. It uses the official Node Linux image and pins the official Codex CLI to 0.177.4 (GPT-6.3 Astra support). No personal files, account profiles, host directory, Docker socket, or GitHub credentials are mounted in a worker. The image checks out only the public AURA repository. Each container runs one named role as an unprivileged user. No secrets are required for build and smoke testing.

## One-time provisioning

Prerequisites: a trusted Docker Desktop or Docker Engine installation, a terminal authorized to access that daemon, and Python 3.9+. From the AURA checkout:

```sh
python3 tools/docker_worker.py --worker qa
```

The provisioner copies only the three reviewed infrastructure files into a temporary build context. It builds a local `aura-worker:local` image, downloads the public AURA source at `main`, then runs a credential-free smoke check in a disposable container with networking disabled. Choose an exact reviewed commit using `--ref <40-character-sha>` if desired. `--build-only` and `--smoke-only` separate the stages.

The smoke check confirms the installed Codex CLI starts, actually invokes its Linux sandbox, verifies a write inside the checkout works and a write outside it is denied, validates Worker Control's dry-run, and runs AURA's deterministic engine regression tests. Expected final output:

```json
{"worker":"qa","status":"isolated_smoke_passed"}
```

Repeat with the explicit roles `drivetrain` and `mapping` when needed. Each invocation starts a new container with no shared worker filesystem. Resource limits are 2 GB RAM, two CPUs and 256 processes per worker; adjust only after checking available resources.

**Fail closed:** Docker on some hosts cannot run the nested Linux sandbox. Do not remove security options, add privileged capabilities, mount the Docker socket, or disable Codex's sandbox to get past this error. If the smoke test fails, use a trusted dedicated VM with working Codex sandbox support. If the Docker socket is denied by a surrounding execution environment, use a separate authorized Docker terminal rather than weakening the surrounding sandbox. No credential is needed for these checks.

## Live commands (only after a successful smoke test)

Use the owner's approved, time-limited Codex-scoped token for the selected workflow role, securely injected by a secret manager. Do not use browser sessions, put tokens into commands, GitHub, build args, container environment configuration, shell traces, or public CI. Do not use another identity when a role has a usage or authorization failure. See [Worker Control](WORKERCTL.md).

For a QA task, create a disposable container with no host mounts and no host networking:

```sh
job_id=$(docker create -i --network bridge --cap-drop ALL \
  --security-opt no-new-privileges=true --pids-limit 256 --memory 2g --cpus 2 \
  aura-worker:local dispatch qa --task "Extend LiDAR regression coverage and run tests")
```

In a trusted terminal with shell tracing disabled, securely inject **only the QA worker credential** and send it over the container's standard input (not Docker's environment metadata):

```sh
set +x
printf '%s\n' "$AURA_QA_CODEX_ACCESS_TOKEN" | docker start --attach --interactive "$job_id"
```

The container reruns all smoke checks **before** consuming the token, passes it only to Worker Control for the selected job, and never automatically commits or pushes. A successful job writes a private review patch and status record inside the container. A credential appearing verbatim in the patch causes export to fail.

```sh
# Retrieve only the review artifacts into a dedicated private job directory.
mkdir -p aura-job-review
docker cp "$job_id:/srv/aura-workers/qa/review.patch" aura-job-review/review.patch
docker cp "$job_id:/srv/aura-workers/qa/job.jsonl" aura-job-review/job.jsonl
docker rm "$job_id"
```

Review the patch as **untrusted, private** output before applying it or publishing anything. The literal credential check is defense in depth, not proof that every representation of a secret is absent. Do not publish logs or artifacts automatically. No credentials are written to the host by the runner. Authentication/usage failures stop the job.

## Verification and limitations

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tools -p 'test_*.py' -v
```

The offline suite uses dummy credentials, mock Docker commands and mock Codex execution. The image build, nested Linux sandbox, and authenticated model execution still require verification on an authorized Docker host. No real token was created, collected, or used by this implementation. This tool is not a remotely reachable dispatcher until an orchestrator has an authorized execution channel to the runner.

Official sources: [Codex CLI releases](https://learn.chatgpt.com/docs/changelog), [Codex approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security), [Codex access tokens](https://learn.chatgpt.com/docs/enterprise/access-tokens).

If Docker Desktop blocks Bubblewrap's user namespaces, use the credential-free [plain VM runner](VM-RUNNER.md) instead of weakening Docker or Codex security.
