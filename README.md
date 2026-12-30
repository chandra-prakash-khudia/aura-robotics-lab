# AURA Robotics Lab

A software-only robotics workbench for learning and experimenting with a differential-drive mobile robot. The simulator runs locally in the browser using a deterministic physics loop and no external dependencies.

## Run locally

From the project root:
```sh
python3 -m http.server 8080 --directory dist
```

Open http://localhost:8080. The hosted version does not require a server setup by its users.

Run engine tests:
```sh
node test-engine.mjs
```

## Engineering architecture

- `dist/engine.mjs`: world state, differential-drive kinematics, collision checking, route planning, controller, simulated range measurements and occupancy grid.
- `dist/app.mjs`: Canvas rendering, time stepping, input, world editing, telemetry, benchmark execution and data export.
- `dist/index.html`, `dist/style.css`: responsive workbench UI.
- `test-engine.mjs`: deterministic engine checks and autonomous missions.

## Optional simulation fidelity models

The original ideal drivetrain and immediate occupancy grid remain the default. In Robot & sensor, select **Acceleration-limited** to ramp wheel speeds at 2.5 m/s², or **Probabilistic log odds** to accumulate bounded sensor evidence. The latter keeps unknown cells when evidence is insufficient, resolves hit/free conflicts deterministically, and exports log odds alongside the classification grid. Switching mapping models resets only the sensor map.

Run the full headless suite:
```sh
node test-engine.mjs
node test-extended.mjs
node test-quality.mjs
node test-motor.mjs
node test-occupancy.mjs
node test-fidelity.mjs
node check-integration.mjs
```

## Experiments

1. **Autonomous navigation:** Run a mission in each preset and compare travel time, path length and collisions.
2. **Controller tradeoffs:** Vary maximum speed; compare path tracking and wheel velocities.
3. **Sensor noise:** Vary LiDAR noise and range; see how measured occupancy changes.
4. **Replanning:** Place an obstacle in the planned corridor and choose a new goal. Re-plan or reset if a route is blocked.
5. **Manual control:** Drive a differential-drive robot and compare the two wheel speeds when turning.
6. **Instrumentation:** Export mission data and analyze pose, distance, collisions and runtime outside the simulator.

## Modeling assumptions and limitations

AURA uses a planar kinematic robot and simplified collision/range sensor models. The navigation planner has access to the ground-truth obstacle geometry. The occupancy grid is a sensor-based visualization, not a complete unknown-map SLAM implementation; no neural network, ROS 2 runtime, camera images, motor electrical model or physical drivetrain is simulated. It is intentionally a starting point before integrating a higher-fidelity physics or robotics middleware stack.

The simulator has no external APIs, accounts, or paid runtime dependencies; benchmark data is computed locally. Use this platform as a learning and algorithm-development tool, not as proof that code is safe to deploy on a physical robot.
