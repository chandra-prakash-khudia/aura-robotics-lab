import json
from pathlib import Path
import subprocess
import sys
import unittest

from tools.spice_backend import compile_circuit, parse_raw

CLI = Path(__file__).parent / "tools" / "spice_backend.py"


def circuit(*parts, **analysis):
    return {"analysis": analysis or {"kind": "op"}, "components": list(parts)}


def supply(volts=5, p="in"):
    return dict(type="V", p=p, n="0", volts=volts)


def resistor(p="in", n="out"):
    return dict(type="R", p=p, n=n, ohms=10000)


def invoke(spec, env=None):
    data = spec if isinstance(spec, str) else json.dumps(spec)
    proc = subprocess.run([sys.executable, str(CLI)], input=data, text=True,
                          capture_output=True, timeout=12, env=env)
    return proc.returncode, json.loads(proc.stdout)


class RealNgspice(unittest.TestCase):
    def run_circuit(self, spec):
        status, result = invoke(spec)
        self.assertEqual(status, 0, result)
        self.assertEqual(result["engine"], "ngspice")
        self.assertEqual(result["analysis"], spec["analysis"]["kind"])
        return result

    def test_single_node_op(self):
        result = self.run_circuit(circuit(supply(), resistor("in", "0")))
        self.assertEqual(set(result["volts"]), {"in"})
        self.assertEqual(len(result["volts"]["in"]), 1)
        self.assertAlmostEqual(result["volts"]["in"][0], 5, places=5)
        self.assertNotIn("seconds", result)

    def test_divider(self):
        result = self.run_circuit(circuit(supply(), resistor(), resistor("out", "0")))
        self.assertAlmostEqual(result["volts"]["out"][0], 2.5, places=5)
        self.assertEqual(set(result["volts"]), {"in", "out"})
        self.assertAlmostEqual(result["volts"]["in"][0], 5, places=5)

    def test_rc(self):
        cap = dict(type="C", p="out", n="0", farads=1e-6)
        result = self.run_circuit(circuit(supply(), resistor(), cap,
                                          kind="tran", step=.00005, stop=.03))
        times = result["seconds"]
        trace = result["volts"]["out"]
        self.assertLess(abs(trace[0]), .05)
        index = min(range(len(times)), key=lambda i: abs(times[i] - .01))
        self.assertAlmostEqual(trace[index] / 5, .63212, delta=.005)

    def test_diode(self):
        diode = {"type": "D", "p": "out", "n": "0", "is": 1e-12,
                 "n_factor": 1, "rs": 1}

        def drop(v):
            result = self.run_circuit(circuit(supply(v), resistor(), diode))
            return result["volts"]["out"][0]

        low, high = drop(1), drop(5)
        self.assertTrue(.40 < low < .51)
        self.assertTrue(.03 < high - low < .09)
        self.assertAlmostEqual(drop(-5), -5, delta=.0001)

    def test_nmos(self):
        mos = {"type": "M", "d": "out", "g": "gate", "s": "0", "b": "0",
               "vto": 1, "kp": .01, "lambda": .01}

        def drain(gate, threshold):
            spec = circuit(supply(), resistor(), supply(gate, "gate"),
                           dict(mos, vto=threshold))
            return self.run_circuit(spec)["volts"]["out"][0]

        self.assertAlmostEqual(drain(0, 1), 5, delta=.001)
        self.assertLess(drain(5, 1), .05)
        self.assertAlmostEqual(drain(5, 6), 5, delta=.001)

    def test_inductor_dc(self):
        coil = dict(type="L", p="out", n="0", henries=.001)
        result = self.run_circuit(circuit(supply(), resistor(), coil))
        self.assertAlmostEqual(result["volts"]["out"][0], 0, places=5)


DIVIDER_RAW = """Title: aura circuit
Command: ngspice-45.2, Build Fri Sep 12 11:58:13 UTC 2025
Plotname: Operating Point
Flags: real
No. Variables: 3
No. Points: 1
Variables:
  0 v(n1) voltage
  1 v(n1) voltage
  2 v(n2) voltage
Values:
 0 5.000000000000000e+00
  5.000000000000000e+00
  2.500000000000000e+00
"""


def op_raw(names, values):
    table = "\n".join(f"{i} {name} voltage" for i, name in enumerate(names))
    return (f"Flags: real\nNo. Variables: {len(names)}\nNo. Points: 1\n"
            f"Variables:\n{table}\nValues:\n{values}")


class OperatingPointRaw(unittest.TestCase):
    def test_divider(self):
        for raw in [
            DIVIDER_RAW,
            op_raw(["v(n1)", "v(n2)"], "0 5 2.5"),
            op_raw(["v(n2)", "v(n1)", "v(n2)"], "0 2.50 5 2.5"),
        ]:
            with self.subTest(raw=raw):
                result = parse_raw(raw, {"in": "n1", "out": "n2"}, "op", None)
                self.assertEqual(result, {"analysis": "op", "volts": {
                    "in": [5], "out": [2.5]}})

    def test_single_node(self):
        for raw in [op_raw(["v(n1)", "v(n1)"], "0 5 5"), op_raw(["v(n1)"], "0 5")]:
            with self.subTest(raw=raw):
                result = parse_raw(raw, {"in": "n1"}, "op", None)
                self.assertEqual(result["volts"], {"in": [5]})


class MalformedRaw(unittest.TestCase):
    def test_invalid_divider(self):
        for raw in [
            op_raw(["v(n9)", "v(n1)", "v(n2)"], "0 5 5 2.5"),
            op_raw(["v(n1)", "v(n2)", "v(n2)"], "0 5 2.5 2.5"),
            op_raw(["v(n1)", "v(n1)", "v(n9)"], "0 5 5 2.5"),
            op_raw(["v(n2)", "v(n1)", "v(n2)"], "0 5 5 2.5"),
            op_raw(["v(n1)", "v(n1)"], "0 5 5"),
            DIVIDER_RAW.replace("Variables: 3", "Variables: 2"),
            DIVIDER_RAW.replace("2 v(n2)", "1 v(n2)"),
            DIVIDER_RAW.replace("voltage", "current", 1),
            DIVIDER_RAW.replace("Points: 1", "Points: 0"),
            DIVIDER_RAW.replace("Points: 1", "Points: 2") + "1 5 5 2.5",
        ]:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                parse_raw(raw, {"in": "n1", "out": "n2"}, "op", None)

    def test_transient_rejects_duplicate(self):
        raw = ("Flags: real\nNo. Variables: 3\nNo. Points: 1\nVariables:\n"
               "0 v(n1) voltage\n1 time time\n2 v(n1) voltage\nValues:\n0 5 1 5")
        with self.assertRaises(ValueError):
            parse_raw(raw, {"in": "n1"}, "tran", 1)

    def test_op_rejects_invalid_columns_and_values(self):
        for names, values in [
            (["v(n9)"], "0 1"),
            (["v(n1)", "i(v99)"], "0 1 2"),
            (["v(n1)", "v(n1)"], "0 1 1.000000000001"),
            (["v(n1)", "v(n1)"], "0 inf inf"),
            (["v(n1)", "v(n1)"], "0 1"),
            (["v(n1)", "v(n1)"], "0 1 1 1"),
            (["v(n1)", "v(n1)", "v(n1)"], "0 1 1 1"),
            (["v(n1)"], "0 1 2"),
            (["v(n1)"], "0 nan"),
            (["v(n1)"], "0 inf"),
            (["v(n1)"], "1 1"),
            (["v(n1)"], "0"),
        ]:
            with self.subTest(names=names, values=values), self.assertRaises(ValueError):
                parse_raw(op_raw(names, values), {"in": "n1"}, "op", None)


class InputBoundary(unittest.TestCase):
    def test_missing_engine(self):
        status, result = invoke(circuit(supply()), {"PATH": ""})
        self.assertEqual(status, 1)
        self.assertIn("ngspice executable not found", result["error"])

    def test_ids(self):
        deck, _, _ = compile_circuit(circuit(supply(p="privateLabel")))
        self.assertNotIn("privateLabel", deck)
        self.assertIn("v1 n1 0 DC 5", deck)

    def test_invalid(self):
        bad = [".include example", '{"analysis":1,"analysis":2}', " " * 65537,
               {"netlist": ".control\nquit"}, circuit(dict(supply(), include="file")),
               circuit(supply(p="a\n.control\nquit")), circuit(supply("5\n.end")),
               circuit(supply(True)), circuit(supply(float("inf"))),
               circuit(supply(float("nan"))), circuit(supply(13)), circuit(resistor()),
               circuit(dict(resistor(), ohms=0)), circuit({"type": ".include"}),
               circuit(supply(), kind="tran", step=1e-9, stop=1),
               circuit(supply(), kind="op", command="quit")]
        for spec in bad:
            with self.subTest(spec=str(spec)[:80]):
                status, result = invoke(spec, {"PATH": ""})
                self.assertEqual(status, 1)
                self.assertEqual(result["engine"], "ngspice")
                self.assertNotIn("executable", result["error"])
