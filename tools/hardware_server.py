"""Loopback-only AURA workspace. Run python3 tools/hardware_server.py [--port PORT]."""
import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import resource
import subprocess
import sys
import tempfile
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
BACKEND = ROOT / "tools/spice_backend.py"
BACKEND_PATH = "/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin"
LIMIT = 65536
OUTPUT = (4 << 20) + 1
PUBLIC = {
    "app.mjs", "arm-app.mjs", "arm.css", "arm.html",
    "articulation-app.mjs", "articulation-instrumentation.mjs",
    "articulation-project.mjs", "articulation.css", "articulation.html",
    "assembly.mjs", "avr-firmware.mjs",
    "builder-app.mjs", "builder-render.mjs", "builder.css", "builder.html",
    "controller-app.mjs", "controller-mission.mjs", "controller.css", "controller.html",
    "depth-sensor-panel.mjs", "depth-sensor.mjs", "electrical-drive.mjs",
    "embedded-app.mjs", "embedded.css", "embedded.html", "engine.mjs",
    "firmware-app.mjs", "firmware.css", "firmware.html", "guide.html", "hardware.mjs",
    "hinge-app.mjs", "hinge-render.mjs", "hinge.css", "hinge.html", "index.html",
    "mechanism3d-app.mjs", "mechanism3d-render.mjs", "mechanism3d.css",
    "mechanism3d.html", "mechanism3d.mjs", "motor.mjs", "occupancy.mjs",
    "perception-app.mjs", "perception.css", "perception.html", "perception.mjs",
    "power-app.mjs", "power-render.mjs", "power.css", "power.html", "power.mjs",
    "powered-world.mjs", "quad-app.mjs", "quad-render.mjs", "quad.css",
    "quad.html", "quad.mjs", "robot-controller.mjs", "robot-journey.mjs",
    "robot-sensors.mjs", "spice-app.mjs", "spice.css", "spice.html", "style.css",
    "virtual-mcu.mjs", "workbench-app.mjs", "workbench-render.mjs",
    "workbench.css", "workbench.html", "world3d-app.mjs", "world3d-render.mjs",
    "world3d.css", "world3d.html", "world3d.mjs",
    "vendor/avr8js.mjs", "vendor/AVR8JS-LICENSE.txt",
    "firmware-fixtures/blink.hex", "firmware-fixtures/io.hex",
}
TYPES = {
    ".html": "text/html", ".css": "text/css", ".mjs": "text/javascript",
    ".hex": "text/plain", ".txt": "text/plain",
}


def limit_output():
    resource.setrlimit(resource.RLIMIT_FSIZE, (OUTPUT, OUTPUT))


def simulate(data):
    if not BACKEND.is_file() or BACKEND.is_symlink():
        return 503, {"error": "ngspice backend unavailable"}
    try:
        with tempfile.TemporaryFile() as output:
            proc = subprocess.run(
                [sys.executable, str(BACKEND)], input=data, stdout=output,
                cwd=ROOT, env={"PATH": BACKEND_PATH, "LC_ALL": "C"},
                stderr=subprocess.DEVNULL, timeout=12, preexec_fn=limit_output)
            output.seek(0)
            raw = output.read(OUTPUT)
        if raw.endswith(b"\n") and proc.returncode in (0, 1):
            result = json.loads(raw)
            if result.get("engine") == "ngspice":
                if proc.returncode == 0 and "volts" in result:
                    return 200, result
                if proc.returncode == 1 and isinstance(result.get("error"), str):
                    message = result["error"]
                    status = 503 if "not found" in message else 400
                    return status, {"error": message}
    except subprocess.TimeoutExpired:
        return 504, {"error": "ngspice backend timed out"}
    except (OSError, subprocess.SubprocessError, ValueError, AttributeError, RecursionError):
        pass
    return 502, {"error": "ngspice backend process failed"}


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def log_message(self, *args):
        pass

    def reply(self, status, body, mime="application/json"):
        if isinstance(body, dict):
            body = json.dumps({"engine": "ngspice", **body}, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; object-src 'none'; base-uri 'none'; "
                         "frame-ancestors 'none'; form-action 'none'")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_error(self, code, *args):
        self.reply(code, {"error": self.responses.get(code, ("Request rejected",))[0]})

    def parse_request(self):
        if not super().parse_request():
            return False
        hosts = self.headers.get_all("Host", [])
        origins = self.headers.get_all("Origin", [])
        port = self.server.server_port
        if (hosts not in ([f"localhost:{port}"], [f"127.0.0.1:{port}"])
                or origins and origins != ["http://" + hosts[0]]):
            self.send_error(403)
            return False
        target = self.requestline.split()[1]
        if not target.startswith("/") or target.startswith("//"):
            self.send_error(400)
            return False
        return True

    def do_GET(self):
        name = unquote(self.path.partition("?")[0][1:]) or "spice.html"
        if name in PUBLIC:
            path = DIST / name
            try:
                if path.resolve(strict=True) == path and path.is_file():
                    body = path.read_bytes()
                    return self.reply(200, body, TYPES[path.suffix])
            except (OSError, RuntimeError):
                pass
        self.send_error(404)

    do_HEAD = do_GET

    def do_POST(self):
        if self.path != "/api/spice":
            return self.send_error(404)
        if "Transfer-Encoding" in self.headers or "Content-Encoding" in self.headers:
            return self.send_error(400)
        types = self.headers.get_all("Content-Type", [])
        if len(types) != 1 or types[0].lower().replace(" ", "") not in (
                "application/json", "application/json;charset=utf-8"):
            return self.send_error(415)
        sizes = self.headers.get_all("Content-Length", [])
        if not sizes:
            return self.send_error(411)
        if len(sizes) != 1 or not sizes[0].isascii() or not sizes[0].isdigit():
            return self.send_error(400)
        if len(sizes[0]) > 5 or int(sizes[0]) > LIMIT:
            return self.send_error(413)
        size = int(sizes[0])
        data = self.rfile.read(size)
        try:
            if len(data) != size or not isinstance(json.loads(data.decode()), dict):
                raise ValueError
        except (ValueError, RecursionError):
            return self.reply(400, {"error": "invalid JSON object"})
        # Preserve duplicate keys for the adapter's strict schema checks.
        self.reply(*simulate(data))


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("port must be 1 to 65535")
    with HTTPServer(("127.0.0.1", args.port), Handler) as server:
        print(f"http://127.0.0.1:{args.port}/spice.html", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
