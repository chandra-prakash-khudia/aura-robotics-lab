# AURA Robotics Lab

A software-only robotics and virtual hardware workbench. Explore a differential-drive rover and a configurable 3D quadrotor in deterministic physics experiments with no external runtime dependencies. See the [simulator architecture and roadmap](docs/SIMULATOR-ARCHITECTURE.md).

## Run locally

From the project root:
```sh
python3 -m http.server 8080 --directory dist
```

Open http://localhost:8080 for the rover http://localhost:8080/builder.html for the aircraft assembly bench, or http://localhost:8080/quad.html for the quadrotor.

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
node test-quad.mjs
node test-quad-ui.mjs
node test-hardware.mjs
node test-builder-ui.mjs
node test-builder-integration.mjs
node test-world3d.mjs
node test-world3d-ui.mjs
node test-power.mjs
node test-power-ui.mjs
node test-assembly.mjs
node test-workbench-ui.mjs
node test-workbench-integration.mjs
node test-mechanism3d-integration.mjs
node test-mechanism3d-ui.mjs
node test-mechanism3d.mjs
node test-mechanism3d-articulation.mjs
node test-hinge-ui.mjs
node test-hinge-integration.mjs
node test-hinge-render.mjs
node test-arm-engine.mjs
node test-arm-independent.mjs
node test-arm-rate.mjs
node test-arm-ui.mjs
node test-arm-integration.mjs
node test-articulation-project.mjs
node test-articulation-ui.mjs
node test-articulation-integration.mjs
node test-robot-sensors.mjs
node test-articulation-sensors.mjs
node test-robot-controller.mjs
node test-controller-integration.mjs
node test-controller-mission.mjs
node test-controller-ui.mjs
node test-controller-handoff.mjs
node test-controller-mission-integration.mjs
node test-electrical-drive.mjs
node test-mechanism3d-power.mjs
node test-powered-world.mjs
node test-powered-world-integration.mjs
node test-powered-mission.mjs
node test-powered-controller-ui.mjs
node test-robot-journey.mjs
node test-robot-workflow-ui.mjs
```

## Experiments

1. **Autonomous navigation:** Run a mission in each preset and compare travel time, path length and collisions.
2. **Controller tradeoffs:** Vary maximum speed; compare path tracking and wheel velocities.
3. **Sensor noise:** Vary LiDAR noise and range; see how measured occupancy changes.
4. **Replanning:** Place an obstacle in the planned corridor and choose a new goal. Re-plan or reset if a route is blocked.
5. **Manual control:** Drive a differential-drive robot and compare the two wheel speeds when turning.
6. **Instrumentation:** Export mission data and analyze pose, distance, collisions and runtime outside the simulator.

## Modular Hardware Workbench

Open [the workbench](dist/workbench.html) to drag and drop original component models onto a top-down virtual assembly grid. Place, move, rotate and wire boards, cameras, sensors, electrical parts, batteries, motor drivers, motors, wheels, structural links, joints and grippers. Check logical port compatibility, component mass and center of mass, save/open versioned JSON, and launch compatible battery–driver–brushed-motor chains into the Power Lab.

The catalog has illustrative dimensions, mass, and interface ratings, not certified device-specific behavior. General assemblies do not yet run full mechanical or electrical physics; ports are logical, mechanical links are not physics constraints, and camera/MCU/sensor behavior is not simulated. The brushed-motor chain has an analytical stall estimate and a dynamic power experiment.

## Articulation Workspace

1. Drag and drop components in the [Hardware Workbench](dist/workbench.html). Use **Save JSON** before leaving to keep the original assembly and wiring. Click **Open Articulation Workspace** once to transfer the current assembly through the same tab’s session. You can also open [Articulation Workspace](dist/articulation.html) directly and import a Workbench JSON file or a versioned articulation JSON design.
2. Review the imported draft. Mechanical links become rigid welds. The draft omits electrical and signal connections because they define no physics constraints and the workspace simulates no electronic circuits or servo electronics.
3. Edit component geometry, mass and position. Use **Add revolute** to connect a fixed base directly to a moving part, or select an imported weld and choose **Make revolute**. Convert any weld attached to the intended base before setting its mass to **0 kg**. Set the joint anchor and rotation axis in world coordinates.
4. Choose each joint’s drive mode independently, then run the physics simulation. Compare the drive commands with live joint telemetry to see how the mechanism responds.
5. Save the design as versioned articulation JSON. Reloading restores the configured design and initial conditions. It does not resume a live simulation snapshot.

Component geometry and masses are illustrative. The engine supports grounded serial chains of up to three revolute joints. Complex topologies, hard joint stops, CAD meshes and continuous collision detection (CCD) are unsupported. See [Articulated Mechanics](#articulated-mechanics) for mass, inertia and anchor restrictions.

### Virtual instruments

- **Range sensor** casts a ray against oriented cuboids and the floor, excluding the sensor’s own welded body. The reading distinguishes part hits, ground hits and no hit within range.
- **IMU** reports gyro angular velocity and proper acceleration in the attached part’s axes. It estimates proper acceleration by dividing the change in velocity at the sensor point by the elapsed time between samples, then subtracting gravity. The first acceleration reading is `null` because there is no previous sample.
- **Joint encoder** reports measured joint angle and angular speed.

The sample rate follows the simulation snapshots actually sampled. There is no fixed hardware sampling rate. When noise is configured, independent, centered uniform noise is scaled to the selected standard deviation and a seed makes it reproducible. Changes to the design or simulation reset sensor state. At this stage, saving a design omits sensor configuration.

The geometry and discrete finite differences are approximations. The panel provides no camera images, photorealistic rendering, electronics simulation or device-specific calibration. Readings are uncalibrated estimates.

## Power and Actuator Lab

Open [Power Lab](dist/power.html) for one-quadrant averaged PWM brushed DC motor and battery experiments. Configure pack voltage, capacity, resistance, motor constants, load and inertia, vary duty, observe electrical and mechanical power, speed, charge and energy. This educational model excludes switching detail, regeneration, inductance and thermal behavior. Positive initial SOC below 1e-12 is outside the supported numerical range.

## 3D World and Contact Lab

Open [World Lab](dist/world3d.html) to edit static axis-aligned boxes, dynamic spheres, material friction and restitution, run fixed-step gravity and contact experiments, inspect impulses and energy, and import/export scene JSON. The lab uses a standalone deterministic solver, not yet connected to drone or rover dynamics. Sphere–box and sphere–sphere contacts are discrete; there is no spin, arbitrary mesh collision, guaranteed stable stacking or general continuous collision detection. Tests cover analytic free fall, platform seams, 100-second elastic bounce, friction, repeatability, projection and UI contracts.

## Aircraft assembly bench

Choose **Aircraft Builder** to start from empty mounting slots or load a trainer template. Select a frame, the four rotor models, a battery, flight controller and optional centered payload, and inspect component masses, total mass, thrust-to-weight and hover feasibility. Launch a complete assembly into the 3D flight lab with its derived physical parameters, or save and open a versioned build JSON file locally. The catalog contains illustrative component models rather than verified commercial parts. Mixed rotor models cannot launch because the current dynamics engine assumes four identical rotors. Battery voltage/capacity metadata is not an electrical simulation; frame-based drag and approximate symmetric inertia remain modeling assumptions.

The assembly module is `dist/hardware.mjs`. Tests cover incomplete and invalid assemblies, mass aggregation, schema round trips, mounting-plan rendering, and compatibility with the quadrotor core across the catalog.

## 3D Quadrotor Lab

Open the **3D Quadrotor Lab** from the rover toolbar. Configure mass, arm length, maximum thrust, yaw reaction coefficient, drag and ground clearance; adjust four rotor speed fractions individually or collectively; run, pause and step at 120 Hz; orbit and zoom the scene; inspect live state and export a JSON snapshot. The hover, free-fall, motor-failure and underpowered presets demonstrate consequences of the model without a flight controller.

The quadrotor core (`dist/quad.mjs`) integrates 3D translation and orientation in SI units. Gravity is 9.80665 m/s²; ideal rotor thrust is proportional to squared normalized speed. Force telemetry excludes contact impulses. The world frame is east/north/up and the body frame forward/left/up; quaternions are body-to-world [w,x,y,z]. A flat, inelastic floor and tangential friction approximate ground contact. Rotor airflow, mesh collision, tipping contacts, motors, batteries, electrical circuits, sensors and feedback stabilization are not yet modeled. Hover from a perfectly level initial state is open-loop, not autonomous stabilization.

Tests verify no-drag free fall, ideal hover, thrust and torque signs, angular dynamics, contact and deterministic replay, plus camera projection, timing and markup.

## Modeling assumptions and limitations

The rover lab uses a planar kinematic robot and simplified collision/range sensor models. The navigation planner has access to the ground-truth obstacle geometry. The occupancy grid is a sensor-based visualization, not a complete unknown-map SLAM implementation; no neural network, ROS 2 runtime, camera images, motor electrical model or physical drivetrain is simulated. It is intentionally a starting point before integrating a higher-fidelity physics or robotics middleware stack.

The simulator has no external APIs, accounts, or paid runtime dependencies; benchmark data is computed locally. Use this platform as a learning and algorithm-development tool, not as proof that code is safe to deploy on a physical robot.

### 3D Mechanical Lab

Open [3D Mechanical Lab](dist/mechanism3d.html). Import a Hardware Workbench JSON project, adjust initial XYZ positions and Euler angles, run deterministic fixed-timestep compound rigid-body experiments, apply an off-centre impulse, inspect energies and contacts, and save the 3D design. Mechanical links weld components into rigid groups; electrical and signal links do not. Component envelopes are cuboids with mass, rotated inertia and parallel-axis contributions. Gravity and approximate floor contact include friction and restitution. This stage does not simulate collisions between groups, articulated joints, actuators, electronics, or sensor output; overlapping envelopes are only approximate fixtures.

### Articulated Mechanics

Open the [Hinge & Collision Lab](dist/hinge.html) to drive a single velocity-controlled hinge on a fixed base. Adjust the motor’s target speed and maximum torque, then watch how the arm pushes a movable collision cube.

The hinge scene is a demo only and cannot be saved or imported. The existing 3D Mechanical Lab still supports saving and importing rigid designs.

Open [Arm Lab](dist/arm.html) to command joint angles on a two-joint arm and compare the targets with live telemetry from the physics simulation. The engine provides `setServo` for position control. This experiment models a specific arm and does not predict the behavior of physical hardware or arbitrary Workbench assemblies.

The engine supports independent single hinges and small serial chains of up to three revolute joints with one fixed base at an end. It rejects branches, cycles and chains with multiple fixed supports. For multi-joint chains, the engine validates these inclusive bounds on moving compounds.

- Each mass must be between 0.01 and 100 kg. The heaviest moving compound may weigh at most 100 times the lightest.
- The Frobenius norm of each inertia tensor must be ≤ 500 kg·m² and the Frobenius norm of its inverse must be ≤ 1e6 (kg·m²)⁻¹. The product of the maximum inertia norm and maximum inverse-inertia norm across moving compounds must be ≤ 1e5.
- Each moving compound’s center-of-mass-to-anchor distance must be ≤ min(3 m, 6 times its RMS radius).

Contacts are approximate and checked at discrete time steps, so fast objects can pass through one another between checks. The model does not support hard joint stops, continuous collision detection, arbitrary CAD meshes or actual electronic servos.

Serial-chain velocity and servo speed commands are bounded by 240π rad/s (approximately 754 rad/s) to leave sampling headroom. Strong impacts may still exceed the winding-measurement sampling limit; high-rate dynamic accuracy is not guaranteed. See [the engine source](dist/mechanism3d.mjs) for the exact input restrictions.

## Controller Lab

In Articulation Workspace, configure the joints and sensors, then click **Program this robot** once. The same tab transfers the current validated design and sensor configuration through `sessionStorage` only. Simulation time, live motion and other runtime state stay behind. Plain articulation JSON still excludes sensors.

You can also open [Controller Lab](dist/controller.html) at http://localhost:8080/controller.html and import an articulation design or a saved mission. Edit the sensor and program JSON, then apply the changes. Use **Run** to start, **Pause** to inspect motion, **Step** to advance manually and **Reset** to return to initial conditions. Save mission JSON to keep the applied design, sensors and program. Reopening a mission starts fresh without a runtime snapshot.

### First program

Use a free vertical-axis hinge with a fixed base and a light horizontal arm initially at rest. For a joint with ID `j1`, use these instructions in the program JSON, substituting your joint ID as needed.

```json
{
  "schema": "aura-controller-v1",
  "steps": [
    {"op":"velocity","joint":"j1","target":1,"maxTorque":2},
    {"op":"wait","cycles":60},
    {"op":"off","joint":"j1"},
    {"op":"end"}
  ]
}
```

Watch the joint angle while the drive requests 1 rad/s for a one-second wait. The torque cap limits how quickly the arm can respond.

### Program reference

The `aura-controller-v1` schema allows up to 128 instructions, 16 sensors and 512 KiB of JSON. Programs run in sequence with no loops or arbitrary code.

| Instruction | Effect |
| --- | --- |
| `position(joint,target,maxTorque,maxSpeed)` | Drive toward an angle from −π to +π radians with a speed limit in rad/s. |
| `velocity(joint,target,maxTorque)` | Request a signed angular rate from −240π to +240π rad/s. |
| `off(joint)` | Disable the specified joint motor. |
| `wait(cycles)` | Wait for the specified number of control cycles. |
| `until(sensor,field,comparison,threshold,timeoutCycles)` | Wait for a sample to satisfy the comparison or time out after the specified control cycles. |
| `end` | Finish the program. |

For both drives, `maxTorque` caps torque magnitude in N·m. Position control also caps `maxSpeed` at 240π rad/s. Use `distance` for range or `angle` and `speed` for an encoder. Comparisons are `<`, `<=`, `>` and `>=`. Missing, `null` or nonfinite readings never satisfy a comparison. A timeout or `end` disables all motors and freezes simulation advancement in the UI.

Physics runs at 240 Hz. The controller and sensors run at 60 Hz, sampling at tick zero and every four physics ticks thereafter. A fixed seed makes sensor noise deterministic.

### Validate a mission

1. Save the demo with a joint encoder and configured noise. The simulator uses a fixed seed. Record the initial sample, then trace physics ticks, joint angle, angular speed, moving body orientation and encoder samples directly from the simulation.
2. Check that the arm rotates during the wait. Repeat with the velocity command replaced by `off` and verify the initially stationary arm stays still. Command text and UI indicators alone cannot establish motion.
3. Reset and replay, then reimport the saved mission and repeat. Compare state and samples at matching ticks, including tick zero. Check motor disablement and a frozen tick counter at completion and again with an unreachable `until` threshold and a short timeout.

The full suite above includes `node test-controller-mission-integration.mjs`, the independent test of the real mission workflow.

Controller Lab uses bounded, approximate mechanics for education. Ideal mode runs no actual firmware and models neither electrical motor coupling nor device calibration. Simulation results cannot establish real-world equivalence or prove that hardware is safe.

### Optional Battery mode

1. In Controller Lab, choose **Battery** and **Load battery demo** for a ready-made experiment. For your own robot, import the design or use **Program this robot**, choose **Battery**, then generate power defaults for the current joint IDs. Regenerate defaults after changing joints, before tuning the drives.
2. Edit the power, sensor and program JSON. Include exactly one drive per existing joint, including idle joints, with 1–8 drives total. Match IDs exactly. Missing, duplicate and extra IDs are invalid. The mechanical chain limits still apply.
3. Choose **Build** to apply the edits. Use **Step** on the built model and inspect measured joint speed, bus voltage and current. A program target requests motion. The motor and load determine the speed the joint reaches.
4. Save the built mission and reopen it in Controller Lab. The powered file has exactly five top-level keys, `{schema,design,sensors,program,power}`, with `schema` equal to `"aura-powered-robot-v1"`. Reopening starts at the initial charge and pose. **Ideal** remains the default and its existing mission format and behavior are unchanged.

#### Power JSON

For the single hinge named `j1` in **First program**, paste this object into the power editor. Use the actual joint ID from the design in both editors.

```json
{
  "battery": {
    "cells": 3,
    "capacityAh": 2,
    "internalResistance": 0.1,
    "initialSOC": 1,
    "cutoffPerCell": 3
  },
  "drives": [
    {
      "id": "j1",
      "resistance": 2,
      "torqueConstant": 0.05,
      "ratio": 10,
      "efficiency": 0.8,
      "currentLimit": 8,
      "positionGain": 5,
      "speedGain": 0.2
    }
  ]
}
```

These values are illustrative. Use finite numbers and check the release build’s validator for tighter limits.

| Field | Units and working bounds |
| --- | --- |
| cells, capacityAh | Positive integer series cell count and positive capacity in Ah |
| internalResistance, resistance | Nonnegative pack resistance and strictly positive winding resistance in Ω |
| initialSOC, cutoffPerCell | Charge fraction from 0 to 1 and positive cutoff in V per cell |
| torqueConstant, ratio | Positive N·m/A and positive motor radians per joint radian |
| efficiency, currentLimit | Efficiency in (0, 1] and positive winding current limit in A |
| positionGain, speedGain | Positive speed request per radian of error (s⁻¹) and duty per rad/s of speed error |

#### From target to joint motion

The controller updates at 60 Hz. Each control interval spans four 240 Hz physics steps. Position error sets a speed request bounded by maxSpeed. Speed error sets the direction and averaged PWM duty magnitude d between 0 and 1. All drives share one bus. Pack open-circuit voltage (OCV) uses a linear approximation in state of charge. Solve the loaded voltage and currents together because every drive contributes to sag.

- Bus current is the sum of d × winding current across drives. Bus voltage is OCV minus bus current times pack internal resistance. A step of duration Δt consumes Ibus × Δt / 3600 Ah.
- For motion in the commanded direction, motor speed is joint speed times ratio. Back EMF is Ke times motor speed, with Kt = Ke numerically in SI (N·m/A and V·s/rad). Available winding current is max(0, (d × bus voltage − EMF) / resistance), capped by currentLimit and the command’s torque limit.
- Joint torque magnitude is Kt × winding current × ratio × efficiency. A rejected trial due to brownout under load or insufficient remaining charge trips and latches the supply off. The joints coast even if unloaded voltage recovers. Reset for a fresh trial. Failure to converge faults before applying motor impulses.

The model omits braking, active holding, regeneration, inductance, thermal effects, firmware and device calibration. Limit conclusions to supported, tested cases. Exact real-world behavior is outside its scope.

#### Check energy and motion

Compare accumulated energies in joules at the same tick. The electrical ledger satisfies `chemical = internal + terminal` and `terminal = copper + regulator + gear + output`. Internal and copper losses come from I²R in the pack and windings respectively. Regulator loss accounts for excess voltage under limiting. Gear loss reduces converted motor power to estimated output at the sampled speed.

Compare that estimate separately with `actualWorkJ`, the signed work of the simultaneous angular impulses. For each joint multiply its signed torque impulse by the mean of its relative angular speeds immediately before and after the whole motor kick, then sum across joints and steps. Shared bodies receive all kicks together. The electrical solve uses the same directional midpoint speed, iterating before the kick is committed; the measured work residual must remain within the numerical audit tolerance. Passive solver drift and contacts can dissipate or inject energy, so the ledger gives no guarantee of total-world energy conservation.

1. In the electrical test, use the example at zero speed, full duty and a 4 N·m torque cap. For an instantaneous stall approximation at OCV 12.6 V (ignoring the small charge change during the step), one winding draws 12.6 / (2 + 0.1) = 6 A, predicting 12 V loaded and 2.4 N·m. With two identical stalled drives on distinct joints, each draws 12.6 / (2 + 2 × 0.1) ≈ 5.727 A and the bus falls to ≈ 11.455 V. Compare to the unrounded formulas using the solver tolerance. These are analytic test inputs and predictions.
2. Step the free hinge from rest. Record tick, angle, speed, SOC, bus voltage, current and both work measures at ticks 0, 4 and 40. Check the charge drop against summed bus ampere-seconds divided by 7200 for this pack. Compute both ledger residuals in joules and compare the impulse sum to actualWorkJ. Repeat after reopening and compare at identical ticks.
3. Repeat with the drive off as a baseline. Then increase pack internal resistance to 1 Ω and set a 3 V per-cell cutoff. The instantaneous single-drive stall prediction is 8.4 V, below the 9 V cutoff. Check for zero accepted drive current and zero motor impulse on the rejected step and subsequent steps. Independent motion may continue.

## Hardware Workbench → Articulation → Controller Lab

1. In **Hardware Workbench**, choose **Load arm starter** for the original chassis base and long-link arm. To make your own design, drag, reposition or add parts and connect the base and arm mount ports. Check the mechanical connection, choose **Save JSON**, then **Open Articulation Workspace**.
2. Select the mechanical weld and choose **Make revolute** before setting the base mass to **0 kg**. Apply the body edits. Set the world axis to `(0,0,1)` for vertical rotation. For the starter, place the anchor at the shared edge (y = 0.13 m), near the arm center height (z ≈ 0.028 m). Align x with the mount and adjust all coordinates to your geometry. Apply the joint edits.
3. Use the world controls to set gravity (m/s²), friction and restitution. For an optional isolated benchmark, shorten the arm to `[0.024,0.2,0.016]` m, set mass to 0.08 kg and center to `[0,0.23,0.04]` m. Set the anchor to `[0,0.13,0.04]` m and gravity to `[0,0,0]` m/s². Apply the updated body, joint and world settings.
4. Attach a **Joint encoder** to the hinge and optionally an **IMU** to the arm. Leave encoder noise at zero for the benchmark. Choose **Program this robot**.
5. In **Controller Lab**, select **Battery** and generate power defaults for the current joints. Workbench wiring has no coupling to the controller or firmware. Configure battery power explicitly. Paste this program, replacing both `j1` entries and `enc1` with the applied joint and encoder IDs. It requests 1 rad/s with a 0.01 N·m torque cap.

```json
{
  "schema": "aura-controller-v1",
  "steps": [
    {"op":"velocity","joint":"j1","target":1,"maxTorque":0.01},
    {"op":"until","sensor":"enc1","field":"angle","comparison":">=","threshold":0.15,"timeoutCycles":240},
    {"op":"off","joint":"j1"},
    {"op":"wait","cycles":10},
    {"op":"end"}
  ]
}
```

6. Choose **Build & reset**, then **Run**. Watch encoder angle and arm pose alongside bus voltage, current and battery charge. The arm can coast with the drive off. Save the mission JSON, reopen it and run again from the initial pose and charge.

### Reproduce the numerical checks

From the release project root, run `node test-robot-journey.mjs`. For the isolated benchmark, expect the encoder to reach ≥ 0.15 rad within 240 control cycles (4 s), a changed arm orientation, positive current under drive and a drop in charge. Expect zero motor torque during the final 10 cycles (40 physics ticks). Compare pose and charge at identical ticks after reopening. Check that actual motor kick work (`actualWorkJ`) agrees with the electrical ledger’s output in joules within numerical tolerance. This comparison excludes total mechanical and world energy.

Battery mode supports 1–8 drive bindings, one per joint. Each grounded serial chain supports at most three revolute joints. Solver nonconvergence faults the run before the motor kick. Cuboid shapes and discrete contact steps approximate motion. These simulations provide no hardware verification.
