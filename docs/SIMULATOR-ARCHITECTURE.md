# AURA — virtual robotics and hardware laboratory

## Mission

A software-only, extensible workbench for designing, connecting, simulating and debugging robots in virtual environments. The objective is progressively validated physical fidelity, not a claim that a browser is identical to reality. Hardware model parameters, equations, units, approximations, experimental results and model boundaries should be visible and reproducible.

## Architecture

| Layer | Responsibility |
| --- | --- |
| Physics | Fixed-step SI-unit rigid-body dynamics, forces, torques, constraints and contacts. No rendering or UI dependencies. |
| Hardware | Configurable chassis, actuators, power sources, sensors, components and attachment points. Convert commands into forces and measurements. |
| Control | Deterministic sensor sampling, control loops, planning, fault injection and eventually controller programs running against a defined I/O interface. |
| Environment | Geometry, gravity, surfaces, collisions, obstacles, and scenario initial conditions. |
| Workbench | Model assembly, projection/rendering, run/pause/step, inspection, telemetry and repeatable experiments. |

Keep physics time separate from rendering. Use explicit units and coordinate frames, validate all parameter inputs, and export experiment configurations and measurements. Prefer modest scene complexity and lightweight dependencies for an 8 GB Apple Silicon development machine.

## Milestones and exit criteria

These are engineering milestones, not promises of fully implemented capabilities.

1. **Dynamics foundations:** Retain the planar rover lab. Add a self-contained three-dimensional configurable quadrotor, rotor commands, deterministic dynamics, basic ground contact, instrumentation and tests against analytic free-fall/hover solutions. Document the limits of the model.
2. **Hardware assembly:** Introduce a serializable component graph, attachment frames, mass/inertia aggregation, common actuator interfaces and reusable robot templates. Assemble a rover and drone from configurable components, save/load the model, and reject invalid configurations.
3. **World and contact:** Spatial scene editing, multiple rigid bodies, shapes, collision detection, stable contact and friction; benchmarks against analytic motion, restitution and inclined-plane cases. Evaluate an appropriate open-source physics backend when needed rather than reinventing general-purpose constraints.
4. **Electrical and actuator fidelity:** Model motor voltage/current, torque-speed relationships, ESCs, batteries and power limits; later add configurable circuit simulation using appropriate numerical methods. Validate energy/power behavior and compare to data sheets or measurements.
5. **Sensors and controls:** IMU, encoders, range sensors, camera and noise/bias/latency; controller programming, closed-loop experiments and failures. Verify sampling, frames, repeatability and controller stability. 
6. **Advanced robots and interoperability:** Articulated arms with joints, constraints and controllers; multi-robot experiments; standardized model, sensor and control interfaces; consider URDF/SDF and ROS 2 adapters when the core is ready.
7. **Validation against reality:** Compare simulated motion, actuator response, battery discharge and sensors to real measured datasets as they become available. Track error bounds per model and test case. Simulation never proves physical deployment safety on its own.

## Development discipline

Each milestone is independently usable, tested and documented. Changes preserve the previous labs until a replacement has equivalent or better verified behavior. Numerical accuracy, repeatability, responsiveness and accessible controls take priority over speculative feature count. Only approved project source, tests and documentation belong in the public repository.
