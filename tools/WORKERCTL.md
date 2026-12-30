# AURA Worker Control

A local, non-interactive orchestrator for explicitly assigned engineering jobs. It invokes the official Codex CLI with structured event output. It does not automate ChatGPT websites, collect passwords or session cookies, or switch accounts to bypass an authorization or usage limit.

## Live prerequisites (one-time)

- A **trusted, isolated runner** (dedicated VM or separate locked-down execution environment with only the AURA checkout; no personal files, browser profile, personal app integrations or unrelated repositories). The tool's directory checks and Codex sandbox are safeguards, not a substitute for host isolation.
- Install the official Codex CLI in the isolated environment: see https://learn.chatgpt.com/docs/cli. For GPT-6.3 Astra, use CLI version 0.177.1 or later as documented by OpenAI.
- In your Business workspace, verify that Codex Local and scoped access-token creation are enabled for the specific authorized workflow owner. See https://learn.chatgpt.com/docs/enterprise/access-tokens.
- Each approved workflow owner creates a finite-expiry, **Codex-only** personal access token (or an eligible dedicated service identity). Store it in a secret manager. Never paste it into chat, prompts, source files, shell command arguments, GitHub issues, or public CI secrets.
- Only inject the selected worker's credential into the trusted runner for that job. Use the exact variable named in the runner's help, and supply no other account credentials. The runner passes it to Codex via the documented CODEX_ACCESS_TOKEN variable, not as a command argument.
- Clone only the AURA repository into a dedicated job checkout with a clean working tree and a separate branch. The runner does not push or merge changes. Review the diff and run the regression suite before publishing.

Access tokens authenticate approved workspace users for Codex local automation; they do not pool or expand subscriptions. All workspace entitlements, spending controls and usage limits still apply. Treat authorization/limit errors as a stop condition, not a reason to switch accounts automatically.

## Official references

- Scoped access tokens: https://learn.chatgpt.com/docs/enterprise/access-tokens
- Noninteractive Codex: https://learn.chatgpt.com/docs/non-interactive-mode
- CLI options: https://learn.chatgpt.com/docs/cli/reference
- Environment variables: https://learn.chatgpt.com/docs/config-file/environment-variables
- Environment filtering: https://learn.chatgpt.com/docs/config-file/config-advanced
- Workspace Agents API (alternative for saved workflows, not direct retrieval of output): https://learn.chatgpt.com/workspace-agents/trigger-runs

## Dispatch a task

On a dedicated runner, clone the public AURA repo under the selected role's directory (the examples assume `/srv/aura-workers` is provisioned and writable on that runner):

```sh
mkdir -p /srv/aura-workers/qa
git clone https://github.com/chandra-prakash-khudia/aura-robotics-lab.git /srv/aura-workers/qa/AURA
```

Use `qa`, `drivetrain`, or `mapping` as the named role. The corresponding credential variable is `AURA_QA_CODEX_ACCESS_TOKEN`, `AURA_DRIVETRAIN_CODEX_ACCESS_TOKEN`, or `AURA_MAPPING_CODEX_ACCESS_TOKEN`. Provision each worker on its own isolated runner; do not mount another worker's checkout or home. The executable `codex` must be on the trusted system path (`/usr/local/bin:/usr/bin:/bin`).

Dry-run (no authentication, model request, or log creation):

```sh
python3 tools/workerctl.py --worker qa \
  --workspace /srv/aura-workers/qa/AURA \
  --task "Extend the LiDAR regression coverage and run tests" \
  --output /srv/aura-workers/qa/job-001.jsonl
```

Once the designated worker's token has been securely injected by the runner's secret manager, use the same command with `--live --confirm-isolated`. The confirmation flag is an operator attestation; the tool cannot verify VM-level isolation. A different trusted runner root can be supplied with `--root /absolute/canonical/path`. Use a new status filename per job. Use `--task -` for a task provided on stdin, `--timeout` to set a time limit (seconds), and `--model` to select an explicitly available model. The default is GPT-6.3 Astra; if unavailable, the job fails rather than silently changing accounts or models.

## Results and review

The worker runs actual coding and testing operations locally, not through a ChatGPT conversation. The dispatcher deliberately discards raw Codex event output (including errors) to avoid exposing token-bearing output. The private JSONL file records only selected role, start/completion status and exit code. The actual deliverable is the modified checkout. Inspect `git status --short`, `git diff` and any new files after completion; a successful process exit does not prove task correctness. Never automatically push changes. A human or separately authorized orchestrator reviews them before publishing to the shared repository.

The runner is synchronous; an orchestrator can launch explicitly assigned jobs independently on separate isolated runners. No remote control service, task queue daemon or GitHub Actions token integration is included in this initial version. No real workspace authentication has been tested yet.

| Exit code | Meaning |
| --- | --- |
| 0 | Dry-run validated or CLI completed successfully |
| 1 | Codex failed; no automatic retry or identity change |
| 2 | Invalid task, checkout or arguments |
| 3 | Missing or invalid credential |
| 4 | Runner or output file error |
| 124 | Timeout |
| 130 | Interrupted |

## Offline tests

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tools -p 'test_workerctl.py' -v
```

The suite uses a temporary Git checkout and mock Codex executable. It never requests a model or uses a real secret.

For a disposable, AURA-only Docker runner with a credential-free isolation smoke check, see [Docker runner provisioning](DOCKER-RUNNER.md).
