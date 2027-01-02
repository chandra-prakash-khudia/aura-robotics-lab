"""One bounded JSON request on stdin, one JSON response on stdout."""
import json
import math
import sys
from xml.etree import ElementTree as ET

VERSION = "3.3.7"
MAX_BYTES = 16384
DT = 0.001


class Invalid(ValueError):
    pass


def require(condition):
    if not condition:
        raise Invalid()


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result)
        result[key] = value
    return result


def fields(obj, required, optional=()):
    require(type(obj) is dict and set(required) <= obj.keys() <= set(required) | set(optional))


def number(value, low, high):
    require(type(value) in (int, float) and low <= value <= high)
    return float(value)


def vector(value, length, low, high):
    require(type(value) is list and len(value) == length)
    return [number(x, low, high) for x in value]


def fmt(values):
    return " ".join(map(str, values))


def build(raw):
    require(type(raw) is bytes and len(raw) <= MAX_BYTES)
    scene = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    fields(scene, ["steps"], ["gravity", "friction", "bodies", "hinge"])
    steps = scene["steps"]
    require(type(steps) is int and 1 <= steps <= 3000)
    gravity = number(scene.get("gravity", 9.81), 0, 20)
    friction = number(scene.get("friction", 0.8), 0, 2)
    bodies = scene.get("bodies", [])
    require(type(bodies) is list and len(bodies) <= 8 and (bodies or "hinge" in scene))

    root = ET.Element("mujoco")
    add = ET.SubElement
    option = add(root, "option", timestep=str(DT), gravity=f"0 0 {-gravity}")
    add(option, "flag", energy="enable")
    # Identical sliding coefficients avoid max-mixing with MuJoCo's default.
    add(add(root, "default"), "geom", friction=f"{friction} 0.005 0.0001")
    world = add(root, "worldbody")
    add(world, "geom", name="ground", type="plane", size="0 0 0.1")
    bounds = []
    lengths = {"box": 3, "sphere": 1, "cylinder": 2}
    for i, spec in enumerate(bodies):
        fields(spec, ["shape", "size", "mass", "position"], ["quat"])
        shape = spec["shape"]
        require(type(shape) is str and shape in lengths)
        size = vector(spec["size"], lengths[shape], 0.05, 0.5)
        mass = number(spec["mass"], 0.1, 10)
        pos = vector(spec["position"], 3, -5, 5)
        quat = vector(spec.get("quat", [1, 0, 0, 0]), 4, -1, 1)
        require(abs(math.hypot(*quat) - 1) <= 1e-6)
        radius = math.hypot(*size)
        require(pos[2] >= radius)
        require(all(math.dist(pos, p) >= radius + r for p, r in bounds))
        bounds.append((pos, radius))
        body = add(world, "body", pos=fmt(pos), quat=fmt(quat))
        add(body, "freejoint")
        add(body, "geom", name=f"body{i}", type=shape, size=fmt(size), mass=str(mass))

    if "hinge" in scene:
        hinge = scene["hinge"]
        fields(hinge, ["mass", "length", "torque"])
        mass = number(hinge["mass"], 0.5, 10)
        length = number(hinge["length"], 0.3, 1)
        torque = number(hinge["torque"], -2, 2)
        require(all(math.dist(p, [0, 0, 1.5 - length]) >= r + 0.08 for p, r in bounds))
        body = add(world, "body", pos="0 0 1.5")
        add(body, "joint", name="pivot", type="hinge", axis="0 1 0", damping="0.1")
        add(body, "geom", name="bob", type="sphere", size="0.08",
            pos=f"0 0 {-length}", mass=str(mass))
        add(add(root, "actuator"), "motor", joint="pivot", ctrllimited="true",
            ctrlrange="-2 2", forcelimited="true", forcerange="-2 2")
    else:
        torque = None
    return ET.tostring(root, encoding="unicode"), steps, torque


def simulate(mj, xml, steps, torque):
    model = mj.MjModel.from_xml_string(xml)
    data = mj.MjData(model)
    if torque is not None:
        data.ctrl[0] = torque
    peak_contacts = 0
    for _ in range(steps):
        mj.mj_step(model, data)
        peak_contacts = max(peak_contacts, data.ncon)
    # Refresh derived quantities after the last integration.
    mj.mj_forward(model, data)
    if any(w.number for w in data.warning) or not math.isclose(data.time, steps * DT):
        raise ArithmeticError()
    objects = []
    import numpy as np
    velocity = np.empty(6)
    for i in range(1, model.ngeom):
        mj.mj_objectVelocity(model, data, mj.mjtObj.mjOBJ_GEOM, i, velocity, 0)
        objects.append(dict(name=model.geom(i).name, position=data.geom_xpos[i].tolist(),
                            quat=data.xquat[model.geom_bodyid[i]].tolist(),
                            linear=velocity[3:].tolist(), angular=velocity[:3].tolist()))
    contacts = [dict(pair=[model.geom(c.geom1).name, model.geom(c.geom2).name],
                     distance=float(c.dist)) for c in data.contact]
    result = dict(engine=mj.__version__, time=float(data.time), objects=objects,
                  contacts=contacts, peak_contacts=max(peak_contacts, data.ncon),
                  potential=float(data.energy[0]), kinetic=float(data.energy[1]))
    if torque is not None:
        result["hinge"] = dict(angle=float(data.joint("pivot").qpos[0]),
                               speed=float(data.joint("pivot").qvel[0]),
                               torque=float(data.actuator_force[0]))
    return result


def respond(raw):
    try:
        request = build(raw)
    except (ValueError, RecursionError, OverflowError):
        return {"error": "invalid_request"}
    try:
        import mujoco as mj
        if mj.__version__ != VERSION:
            return {"error": "engine_version", "required": VERSION}
    except Exception:
        return {"error": "engine_unavailable", "required": VERSION}
    try:
        result = simulate(mj, *request)
        json.dumps(result, allow_nan=False)
        return {"result": result}
    except Exception:
        return {"error": "simulation_failed"}


if __name__ == "__main__":
    response = respond(sys.stdin.buffer.read(MAX_BYTES + 1))
    print(json.dumps(response, allow_nan=False))
    sys.exit(int("error" in response))
