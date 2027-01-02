"""AURA's bounded JSON to ngspice adapter for a single-process POSIX CLI."""

import json
import math
from pathlib import Path
import re
import resource
import shutil
import subprocess
import sys
import tempfile

INPUT_LIMIT = 65536
FILE_LIMIT = 4 * 1024 * 1024
POINT_LIMIT = 10000
# Terminal order, followed by required numeric fields in SI units.
PARTS = {
    "R": ("p n", {"ohms": (1, 1e9)}),
    "C": ("p n", {"farads": (1e-12, .01)}),
    "L": ("p n", {"henries": (1e-9, 10)}),
    "V": ("p n", {"volts": (-12, 12)}),
    "D": ("p n", {"is": (1e-18, 1e-6), "n_factor": (.5, 4), "rs": (0, 1000)}),
    "M": ("d g s b", {"vto": (.1, 10), "kp": (1e-7, 1), "lambda": (0, 1)}),
}


def require(condition, message="invalid circuit schema"):
    if not condition:
        raise ValueError(message)


def unique_object(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "duplicate JSON key")
    return obj


def fields(obj, keys):
    require(type(obj) is dict and obj.keys() == set(keys))


def number(value, low, high):
    require(type(value) in (float, int) and low <= value <= high,
            "numeric parameter outside allowed range")
    return format(value, ".16g")


def compile_circuit(spec):
    fields(spec, ("analysis", "components"))
    analysis = spec["analysis"]
    require(type(analysis) is dict)
    kind = analysis.get("kind")
    if kind == "op":
        fields(analysis, ["kind"])
        directive = ".op"
    else:
        require(kind == "tran")
        fields(analysis, ["kind", "step", "stop"])
        step = number(analysis["step"], 1e-9, 1)
        stop = number(analysis["stop"], 1e-9, 1)
        require(1 <= analysis["stop"] / analysis["step"] <= 4000,
                "invalid transient interval")
        directive = f".tran {step} {stop} 0 {step} uic"

    nodes = {"0": "0"}

    def node(label):
        require(type(label) is str and re.fullmatch(r"[A-Za-z0-9_]{1,32}", label),
                "invalid node label")
        return nodes.setdefault(label, f"n{len(nodes)}")

    parts = spec["components"]
    require(type(parts) is list and 1 <= len(parts) <= 64)
    lines = ["AURA circuit"]
    grounded = False
    for index, part in enumerate(parts, 1):
        require(type(part) is dict)
        device = part.get("type")
        require(type(device) is str and device in PARTS, "unsupported component")
        terminals, params = PARTS[device]
        pins = terminals.split()
        fields(part, ["type", *pins, *params])
        ids = [node(part[key]) for key in pins]
        grounded |= "0" in ids
        require(len(set(ids)) > 1, "shorted component")
        values = [number(part[key], *limits) for key, limits in params.items()]
        model = f"model{index}"
        if device == "D":
            saturation, ideality, resistance = values
            lines.append(f".model {model} D(Is={saturation} N={ideality} Rs={resistance})")
            value = model
        elif device == "M":
            threshold, gain, modulation = values
            lines.append(f".model {model} NMOS(level=1 VTO={threshold} KP={gain} "
                         f"LAMBDA={modulation})")
            value = model + " W=10u L=10u"
        else:
            prefix = "DC " if device == "V" else ""
            value = prefix + values[0]
            if kind == "tran" and device in ("C", "L"):
                value += " IC=0"
        name = {"R": "r", "V": "v", "C": "c", "L": "l", "M": "m", "D": "d"}[device]
        lines.append(f"{name}{index} {' '.join(ids)} {value}")

    require(grounded and 1 < len(nodes) <= 33, "require ground and 1 to 32 nodes")
    del nodes["0"]
    vectors = " ".join(f"v({key})" for key in nodes.values())
    lines.extend([directive, ".control", "set filetype=ascii", "version", "run",
                  "write result.raw " + vectors, "quit", ".endc", ".end"])
    return "\n".join(lines) + "\n", nodes, kind


def parse_raw(raw, nodes, kind, stop):
    header, marker, data = raw.partition("Values:")
    meta, variables, table = header.rpartition("Variables:")
    require(marker and variables, "missing ASCII raw data")
    info = dict(line.split(":", 1) for line in meta.splitlines() if ":" in line)
    require(info["Flags"].strip() == "real")
    count = int(info["No. Points"])
    require(0 < count <= POINT_LIMIT and (kind == "tran" or count == 1),
            "invalid or excessive point count")
    names = []
    for line in table.strip().splitlines():
        index, name, *attributes = line.split()
        require(int(index) == len(names))
        if kind == "op":
            require(attributes == ["voltage"], "invalid OP variable type")
        names.append(name.lower())
    expected = {f"v({key})" for key in nodes.values()}
    if kind == "tran":
        expected.add("time")
    # ngspice 45.2 may prepend an OP scale even when we requested that voltage.
    has_scale = kind == "op" and len(names) == len(expected) + 1
    requested = names[1:] if has_scale else names
    require(len(names) == int(info["No. Variables"])
            and len(requested) == len(expected) and set(requested) == expected
            and (not has_scale or names[0] in expected), "unexpected ngspice variables")
    values = [[] for _ in names]
    tokens = data.split()
    require(len(tokens) == count * (1 + len(names)), "invalid raw token count")
    tokens = iter(tokens)
    for point in range(count):
        require(int(next(tokens)) == point)
        for column in values:
            value = float(next(tokens))
            require(math.isfinite(value), "nonfinite simulation result")
            column.append(value)
    if has_scale:
        require(values[0] == values[names.index(names[0], 1)], "OP scale mismatch")
    columns = dict(zip(requested, values[1:] if has_scale else values))
    result = {"analysis": kind, "volts": {
        label: columns[f"v({key})"] for label, key in nodes.items()}}
    if kind == "tran":
        times = columns["time"]
        require(math.isclose(times[-1], stop, rel_tol=1e-7)
                and all(a < b for a, b in zip(times, times[1:])),
                "incomplete transient")
        result["seconds"] = times
    return result


def limit_child():
    resource.setrlimit(resource.RLIMIT_FSIZE, (FILE_LIMIT, FILE_LIMIT))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_AS, (512 << 20, 512 << 20))


def simulate(spec):
    deck, nodes, kind = compile_circuit(spec)
    executable = shutil.which("ngspice")
    if not executable:
        raise ValueError("ngspice executable not found on PATH")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        (root / "circuit.cir").write_text(deck, encoding="ascii")
        with (root / "log").open("wb") as log:
            process = subprocess.run(
                [str(Path(executable).absolute()), "-n", "-b", "circuit.cir"],
                cwd=root, env={"HOME": tmp, "TMPDIR": tmp, "LC_ALL": "C",
                               "OPENBLAS_NUM_THREADS": "1"},
                stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
                timeout=8, preexec_fn=limit_child, shell=False)
        output = root / "result.raw"
        log_text = (root / "log").read_text(errors="replace")
        require(process.returncode == 0 and output.is_file()
                and output.stat().st_size < FILE_LIMIT and len(log_text) < FILE_LIMIT
                and not re.search(r"(?im)^\s*(error|fatal)\b|simulation.*aborted", log_text),
                "ngspice failed or exceeded output limits")
        try:
            result = parse_raw(output.read_text(encoding="ascii"), nodes, kind,
                               spec["analysis"].get("stop"))
        except (KeyError, StopIteration, ValueError) as exc:
            raise ValueError("invalid, incomplete or excessive ngspice output") from exc
        version = re.search(r"ngspice[- ](\d+(?:\.\d+)*)", log_text, re.I)
        result["version"] = version[1] if version else None
        return result


def main():
    response = {"engine": "ngspice"}
    try:
        data = sys.stdin.buffer.read(INPUT_LIMIT + 1)
        require(len(data) <= INPUT_LIMIT, "input too large")
        require(len(sys.argv) == 1, "only JSON on stdin is accepted")
        spec = json.loads(data.decode("utf8"), object_pairs_hook=unique_object)
        response.update(simulate(spec))
        encoded = json.dumps(response, allow_nan=False, separators=(",", ":"))
        require(len(encoded) <= FILE_LIMIT, "response too large")
    except (json.JSONDecodeError, RecursionError, UnicodeError):
        response = {"engine": "ngspice", "error": "invalid JSON"}
    except ValueError as exc:
        response = {"engine": "ngspice", "error": str(exc)}
    except subprocess.TimeoutExpired:
        response["error"] = "ngspice timed out"
    except (OSError, subprocess.SubprocessError):
        response["error"] = "ngspice I/O or process failure"
    else:
        print(encoded)
        return 0
    print(json.dumps(response))
    return 1


if __name__ == "__main__":
    sys.exit(main())
