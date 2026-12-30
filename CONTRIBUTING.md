# Engineering workflow

The web workbench is modular. The simulation engine is independent of the browser, so collaborators can extend it without touching the frontend.

## Workstreams

| Workstream | Scope | Files |
| --- | --- | --- |
| Simulation | Physics, robot state, control, sensors, planning | `dist/engine.mjs`, `test-engine.mjs` |
| Interface | Interaction design, accessibility, responsive controls | `dist/index.html`, `dist/style.css` |
| Application | Canvas views, sensor visualization, mission benchmarking, export and telemetry | `dist/app.mjs` |
| Integration | Test contract, engineering guide, review, packaging and deployment | `check-integration.mjs`, `dist/guide.html`, documentation |

## Shared source workflow for independent sessions

A shared source repository must first be authorized for every collaborator. Use separate branches from the same tested main commit. Each agent or human should read this file and the README, take a bounded workstream, add tests, and submit changes for review. Do not share account passwords, API credentials, or access tokens.

Before integrating changes:
```sh
node --check dist/engine.mjs
node --check dist/app.mjs
node test-engine.mjs
node check-integration.mjs
```

Report:
- What changed and why.
- Tests and their outcomes.
- Remaining limitations, regressions, and assumptions.
- Exact files changed.

Integrate one reviewed branch at a time and rerun the tests after each merge. Avoid merging conflicting edits to the same file until an integrator has resolved them.

## Follow-on engineering tasks

- Add an acceleration-limited motor controller and compare it with ideal kinematics.
- Add probabilistic occupancy updates; then add a separate localization/SLAM implementation.
- Build scenario import/export and reproducible seeded experiments.
- Create a ROS 2 node adapter in a separate package, maintaining the same state and velocity-command contract.
- Design hardware-facing drivers in a separate layer, with bench tests before physical deployment.

Separate ChatGPT accounts do not share conversation state or initiate each other's tasks automatically. A shared repository provides the technical coordination medium, but an authorized session must actually run each work assignment.
