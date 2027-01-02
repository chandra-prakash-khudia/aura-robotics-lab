"""Mandatory native acceptance tests plus engine-independent boundary tests."""
import json
import math
import unittest

from tools import mujoco_backend as backend


def sphere(**changes):
    return dict({"shape": "sphere", "size": [0.1], "mass": 1,
                 "position": [0, 0, 2]}, **changes)


def scene(**changes):
    return dict({"steps": 200, "bodies": [sphere()]}, **changes)


def encode(value):
    return json.dumps(value).encode()


class Boundary(unittest.TestCase):
    def test_wire_format(self):
        for raw in [b"", b"\xff", b"[]", b"null", b"{}{}", b"[" * 2000,
                    b'{"steps":1,"steps":2,"bodies":' + encode([sphere()]) + b'}',
                    encode(scene()) + b" " * backend.MAX_BYTES]:
            self.assertEqual(backend.respond(raw), {"error": "invalid_request"})

    def test_schema(self):
        invalid = [scene(steps=x) for x in [True, 0, -1, 3001, "2", 1.0]]
        invalid += [scene(**{key: "<include/>"}) for key in
                    ("xml", "path", "script", "plugin", "import", "include")]
        invalid += [scene(gravity=x) for x in [False, -1, 21, math.nan, math.inf, [0]]]
        invalid += [scene(friction=-1), scene(friction=3), scene(bodies=[]),
                    scene(bodies=None), scene(bodies=[sphere()] * 9),
                    scene(bodies=[sphere(), sphere()]), scene(hinge=None)]
        for key, values in {
            "shape": ["mesh", [], 'box"/><include'],
            "size": [[], [0], [1], [True], [0.1, 0.2]],
            "quat": [[0]*4, [1], [1]*4],
            "position": [[0, 0, 0], [0, 0, 6], [0, "0", 1], None],
            "mass": [0, 11, True, "1", math.nan], "file": ["input"]
        }.items():
            invalid.extend(scene(bodies=[sphere(**{key: x})]) for x in values)
        for patch in [dict(length=0), dict(mass=False), dict(torque=2.01),
                      dict(torque=-3), dict(callback="run")]:
            invalid.append(scene(hinge=dict(dict(length=1, mass=1, torque=0), **patch)))
        for value in invalid:
            with self.subTest(value=value):
                self.assertEqual(backend.respond(encode(value)), {"error": "invalid_request"})

    def test_limits(self):
        xml, steps, torque = backend.build(encode(scene(
            steps=3000, gravity=20, friction=0,
            hinge=dict(length=1, mass=10, torque=-2))))
        self.assertEqual((steps, torque), (3000, -2))
        self.assertIn('forcerange="-2 2"', xml)
        self.assertIn('friction="0.0 ', xml)


class Native(unittest.TestCase):
    def run_scene(self, **changes):
        response = backend.respond(encode(scene(**changes)))
        self.assertIn("result", response)
        json.dumps(response, allow_nan=False)
        result = response["result"]
        self.assertEqual(result["engine"], "3.3.7")
        self.assertAlmostEqual(result["time"], changes.get("steps", 200) * .001)
        return result

    def test_ballistic(self):
        for g in (0, 3.71, 9.81):
            result = self.run_scene(gravity=g, bodies=[sphere(mass=2)])
            obj = result["objects"][0]
            self.assertAlmostEqual(obj["linear"][2], -g * .2, delta=1e-8)
            self.assertAlmostEqual(obj["position"][2], 2 - .02 * g, delta=.0011)
            self.assertAlmostEqual(result["kinetic"], (.2 * g)**2, delta=1e-7)
            self.assertAlmostEqual(result["potential"], 2*g*obj["position"][2], delta=1e-7)
            self.assertEqual(result["peak_contacts"], 0)

    def test_settling(self):
        bodies = [sphere(), sphere(shape="box", size=[.12, .1, .08], position=[1, 0, 1]),
                  sphere(shape="cylinder", size=[.1, .15], position=[-1, 0, 1])]
        result = self.run_scene(steps=3000, bodies=bodies)
        self.assertGreaterEqual(result["peak_contacts"], 3)
        for obj, height in zip(result["objects"], [.1, .08, .15], strict=True):
            self.assertAlmostEqual(obj["position"][2], height, delta=.003)
            self.assertLess(math.hypot(*obj["linear"]), .01)
            self.assertTrue(any(set(c["pair"]) == {"ground", obj["name"]}
                                for c in result["contacts"]))
        for contact in result["contacts"]:
            self.assertGreater(contact["distance"], -.003)

    def test_motor(self):
        def drive(torque):
            result = self.run_scene(bodies=[], hinge=dict(length=.5, mass=1, torque=torque))
            hinge = result["hinge"]
            self.assertAlmostEqual(hinge["torque"], torque)
            self.assertAlmostEqual(result["objects"][0]["position"][0],
                                   -.5 * math.sin(hinge["angle"]), places=7)
            return hinge
        self.assertAlmostEqual(drive(0)["angle"], 0)
        mild, strong, reverse = drive(.5), drive(2), drive(-2)
        self.assertGreater(mild["angle"], .01)
        for key in ("angle", "speed"):
            self.assertGreater(strong[key], mild[key])
            self.assertAlmostEqual(strong[key], -reverse[key])

    def test_repeatable(self):
        params = dict(steps=900, bodies=[sphere(position=[1, 0, 2])],
                      hinge=dict(length=.7, mass=2, torque=1))
        self.assertEqual(self.run_scene(**params), self.run_scene(**params))

    def test_orientation(self):
        q = [math.sqrt(.5), 0, math.sqrt(.5), 0]
        obj = self.run_scene(bodies=[sphere(shape="box", size=[.1]*3, quat=q)])["objects"][0]
        for actual, target in zip(obj["quat"], q, strict=True):
            self.assertAlmostEqual(actual, target)
        self.assertAlmostEqual(math.hypot(*obj["angular"]), 0)


if __name__ == "__main__":
    unittest.main()
