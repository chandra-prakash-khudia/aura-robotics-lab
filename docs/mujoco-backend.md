# Native rigid-body worker

Use an isolated Linux CPU Python 3.11 or 3.12 environment. From the repository
root, provision the pinned binding in CI and run the mandatory tests.

```sh
python -m pip install -r requirements-physics.txt
python -B -m unittest -v test_mujoco_backend
```

No renderer or GPU is required. Each invocation reads one UTF-8 JSON object
through EOF (at most 16384 bytes), creates a fresh MuJoCo model and data,
and prints one JSON response. For example, drop a box beside a driven pendulum.

```sh
python -IB tools/mujoco_backend.py <<'JSON'
{
  "steps": 1000,
  "gravity": 9.81,
  "friction": 0.8,
  "bodies": [
    {"shape":"box","size":[0.12,0.1,0.08],"mass":1,"position":[1,0,1]}
  ],
  "hinge": {"mass":1,"length":0.5,"torque":0.6}
}
JSON
```

## Request

All bounds are inclusive. Unknown and duplicate keys are rejected at every
level. Numbers must be finite JSON numbers. Supply at least one body or a hinge.

| Field | Meaning |
| --- | --- |
| steps | Required integer 1–3000 at 1 ms per step, at most 3 simulated seconds |
| gravity | Downward acceleration 0–20 m/s², default 9.81 |
| friction | Sliding coefficient 0–2, default 0.8, shared by ground and all shapes for contact mixing |
| bodies | Optional list of up to eight free bodies initially at rest |
| hinge | Optional single motorized pendulum initially hanging vertically at rest |

Each body requires shape, size, mass (0.1–10 kg) and position (world
[x,y,z] in metres, each −5 to 5). Size entries are 0.05–0.5 m.
Use box [half-x,half-y,half-z], sphere [radius] or cylinder
[radius,half-height] along local Z. Optional quat is a unit quaternion
[w,x,y,z] within 1e-6 of unit length, components in [−1,1], default identity.
Initial bounding spheres must clear or touch the ground at z=0 and each
other, including the bob. The radius is the Euclidean norm of size.
This conservative check excludes some valid placements such as a box
starting flush on the plane.

Hinge requires mass (0.5–10 kg), length (0.3–1 m) and constant torque
(−2 to 2 N·m). A massless link carries a solid 0.08 m radius sphere
about the world Y axis at [0,0,1.5]. Only the bob collides. Joint damping
is 0.1 N·m·s/rad. The unit gear motor also limits control and force in MJCF.

## Response and limits

On success, result contains engine version, time in seconds, potential
and kinetic energy in joules, and objects in input order (body0 onward,
then bob). Each has name, centre position, quat, linear velocity in m/s
and angular velocity in rad/s, all in world coordinates. Final contacts
give name pair and signed distance in metres (negative means penetration).
peak_contacts counts the maximum simultaneous contacts sampled.
When present, hinge gives angle in radians, speed in rad/s and motor
torque in N·m. A final forward evaluation refreshes derived quantities.

Exit status 1 carries an error code of invalid_request, engine_unavailable,
engine_version or simulation_failed. Engine dependency errors include required.
No fallback runs. The worker accepts no files, XML, code or callbacks.
Use a trusted clean runtime with no external plugins, isolated from network
and sensitive files. The simulated duration bound is independent of wall
time. Apply process deadlines and memory limits in the host runner.

These are idealized uniform primitives with compliant numerical contacts.
The tests allow finite integration error and millimetre-scale resting
penetration. Friction, damping and torque limits are modeling inputs.
They do not establish measured material properties, manufactured tolerances,
motor performance or hardware safety.
